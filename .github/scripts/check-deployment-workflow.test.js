const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const YAML = require('../workflows/workflow-security/node_modules/yaml');
const { createManifest, MANIFEST_NAME } = require('./check-deployment-artifact');

const source = readFileSync(resolve(__dirname, '../workflows/deploy-to-cloudflare.yml'), 'utf8');
const workflow = YAML.parse(source);
const expression = (value) => '$' + '{{ ' + value + ' }}';
const step = (name) => workflow.jobs.deploy.steps.find((candidate) => candidate.name === name);

test('only deployment is eligible for the production environment, and public backend variables stay unchanged', () => {
    assert.equal(workflow.jobs.build.environment, undefined);
    assert.equal(workflow.jobs.deploy.environment, 'cloudflare');
    assert.deepEqual(workflow.jobs.build.env, {
        BACKEND_API_URL: expression('vars.SAP_AUTH_BACKEND_BASE_URL'),
        EXPRESS_BACKEND_URL: expression('vars.QUICKSTART_CAP_PORT_BACKEND_BASE_URL'),
    });
    assert.equal(workflow.jobs.build.if, "github.ref == 'refs/heads/main'");
    assert.equal(workflow.jobs.deploy.if, "github.ref == 'refs/heads/main'");
    assert.equal(workflow.concurrency['cancel-in-progress'], false);
    assert.doesNotMatch(JSON.stringify(workflow.jobs.build), /secrets\.CLOUDFLARE/);
});

test('uploads manifest and static site together and downloads only the exact build job artifact ID', () => {
    const upload = workflow.jobs.build.steps.find((candidate) => candidate.id === 'build_artifact');
    const manifest = workflow.jobs.build.steps.find((candidate) => candidate.id === 'manifest');
    // Dependency updates may change the reviewed release SHA. Keep the action
    // identity and immutable pin as the contract instead of one release.
    assert.match(upload.uses, /^actions\/upload-artifact@[a-f0-9]{40}$/i);
    assert.equal(upload.uses, upload.uses.trim());
    assert.equal(upload.with['if-no-files-found'], 'error');
    assert.equal(upload.with['include-hidden-files'], true);
    assert.deepEqual(upload.with.path.trim().split('\n'), ['build/', MANIFEST_NAME]);
    assert.match(manifest.run, /check-deployment-artifact.js create build deployment-manifest.json$/);
    assert.deepEqual(workflow.jobs.build.outputs, {
        'artifact-id': expression('steps.build_artifact.outputs.artifact-id'),
        'artifact-digest': expression('steps.build_artifact.outputs.artifact-digest'),
        'manifest-sha256': expression('steps.manifest.outputs.manifest-sha256'),
    });
    const download = step('Download exact Build Artifact');
    assert.match(download.uses, /^actions\/download-artifact@[a-f0-9]{40}$/i);
    assert.equal(download.uses, download.uses.trim());
    assert.equal(download.with['artifact-ids'], expression('needs.build.outputs.artifact-id'));
    assert.equal(download.with.name, undefined);
    assert.equal(download.with['run-id'], undefined);
    assert.equal(download.with['github-token'], undefined);
    assert.equal(download.with.path, expression('runner.temp') + '/deployment-artifact');
    const reference = step('Validate build artifact reference');
    assert.deepEqual(reference.env, {
        BUILD_ARTIFACT_ID: expression('needs.build.outputs.artifact-id'),
        BUILD_ARTIFACT_DIGEST: expression('needs.build.outputs.artifact-digest'),
        BUILD_MANIFEST_DIGEST: expression('needs.build.outputs.manifest-sha256'),
    });
    assert.equal(step('Verify static site artifact').env.BUILD_MANIFEST_DIGEST, expression('needs.build.outputs.manifest-sha256'));
});

test('artifact reference, integrity, static policy, and freshness checks precede the only Cloudflare token step', () => {
    const steps = workflow.jobs.deploy.steps;
    const names = steps.map(({ name }) => name);
    const ordered = ['Validate build artifact reference', 'Download exact Build Artifact', 'Verify static site artifact', 'Check production commit freshness', 'Deploy to Cloudflare (Pages)'];
    for (let index = 1; index < ordered.length; index++) {
        assert.ok(names.indexOf(ordered[index - 1]) < names.indexOf(ordered[index]));
    }
    assert.equal(names.at(-1), 'Deploy to Cloudflare (Pages)');
    assert.equal(names.at(-2), 'Check production commit freshness');
    assert.equal(workflow.env, undefined);
    assert.equal(workflow.jobs.deploy.env, undefined);
    for (const candidate of steps) {
        assert.equal(candidate['continue-on-error'], undefined);
        assert.equal(candidate.if, undefined);
        const credentials = JSON.stringify(candidate).match(/secrets\.CLOUDFLARE/g) || [];
        assert.equal(credentials.length, candidate.name === names.at(-1) ? 2 : 0);
    }
    assert.match(step('Check production commit freshness').run, /^node .github\/scripts\/check-deployment-freshness.js$/);
    assert.match(source, /reviewed revert PR to main/);
    assert.doesNotMatch(source, /allow[-_]stale/i);
});

test('sparse checkout includes both helpers and keeps the isolated, locked Wrangler install', () => {
    const checkout = workflow.jobs.deploy.steps[0];
    assert.deepEqual(checkout.with['sparse-checkout'].trim().split('\n'), [
        '.github/workflows/wrangler',
        '.github/scripts/check-deployment-artifact.js',
        '.github/scripts/check-deployment-freshness.js',
    ]);
    assert.equal(checkout.with['persist-credentials'], false);
    assert.match(step('Install Wrangler (isolated, hash-pinned)').run, /npm ci --ignore-scripts --prefix .github\/workflows\/wrangler/);
    assert.match(step('Deploy to Cloudflare (Pages)').run, /wrangler pages deploy .\/build --project-name sap-architecture-center --branch "\$CLOUDFLARE_PRODUCTION_ENVIRONMENT_LABEL"/);
});

for (const mutation of ['valid', 'tampered', 'existing-build-symlink']) {
    test('verification step ' + mutation + ' executes fail closed before staging or deploying', (t) => {
        const root = mkdtempSync(join(tmpdir(), 'deployment-workflow-'));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const helper = join(root, '.github/scripts/check-deployment-artifact.js');
        const artifact = join(root, 'downloaded-artifact');
        const build = join(artifact, 'build');
        mkdirSync(dirname(helper), { recursive: true });
        mkdirSync(build, { recursive: true });
        copyFileSync(join(__dirname, 'check-deployment-artifact.js'), helper);
        writeFileSync(join(build, 'index.html'), '<html>valid</html>');
        writeFileSync(join(build, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n');
        const digest = createManifest(build, join(artifact, MANIFEST_NAME));
        const decoy = join(root, 'outside-decoy');
        if (mutation === 'tampered') writeFileSync(join(build, 'index.html'), '<html>alter</html>');
        if (mutation === 'existing-build-symlink') {
            // Point the pre-existing build entry at a directory OUTSIDE the verified
            // artifact. If the fail-closed guard were removed, mv would follow the
            // symlink and stage this unverified content, so the test must catch that.
            mkdirSync(decoy, { recursive: true });
            writeFileSync(join(decoy, 'index.html'), '<html>unverified</html>');
            symlinkSync(decoy, join(root, 'build'));
        }
        const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step('Verify static site artifact').run], {
            cwd: root, encoding: 'utf8', timeout: 10000,
            env: { PATH: process.env.PATH, DEPLOYMENT_ARTIFACT_DIR: artifact, BUILD_MANIFEST_DIGEST: digest },
        });
        assert.ifError(result.error);
        if (mutation === 'valid') {
            assert.equal(result.status, 0, result.stdout + result.stderr);
            assert.equal(existsSync(join(root, 'build/index.html')), true);
            assert.equal(existsSync(build), false);
        } else {
            assert.notEqual(result.status, 0);
            assert.equal(existsSync(build), true);
            if (mutation === 'tampered') assert.equal(existsSync(join(root, 'build')), false);
            if (mutation === 'existing-build-symlink') {
                // Guard aborted before the mv: the verified artifact was not staged
                // into the decoy, and the untrusted target is left untouched.
                assert.equal(existsSync(join(decoy, 'build')), false);
                assert.equal(readFileSync(join(decoy, 'index.html'), 'utf8'), '<html>unverified</html>');
            }
        }
    });
}
