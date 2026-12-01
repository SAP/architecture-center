const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { auditWorkflow } = require('./check-workflow-security');
const YAML = require(path.join(__dirname, '../workflows/workflow-security/node_modules/yaml'));

const SHA = 'a'.repeat(40);
const checkout = 'actions/checkout@' + SHA;
const expr = (name) => '$' + '{{ ' + name + ' }}';

function workflow(event = 'pull_request', ref, repository, uses = checkout) {
    const inputs = {};
    if (ref !== undefined) inputs.ref = ref;
    if (repository !== undefined) inputs.repository = repository;
    return JSON.stringify({
        on: { [event]: {} },
        permissions: {},
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses, with: inputs }] } },
    });
}

const rules = (source) => auditWorkflow(source).map((finding) => finding.rule);
const dockerAction = (image) => ({ runs: { using: 'docker', image } });

test('rejects mutable and short action references, including quoted list entries', () => {
    for (const use of ['actions/checkout@v4', 'actions/checkout@main', 'actions/checkout@abcdef0', 'actions/checkout']) {
        const source = ['on: pull_request', 'jobs:', '  build:', '    runs-on: ubuntu-24.04', '    steps:', '      - uses: "' + use + '"'].join('\n');
        assert.deepEqual(rules(source), ['CI-02']);
    }
});

test('accepts full action SHAs and repository-local actions', () => {
    assert.deepEqual(rules(workflow()), []);
    assert.deepEqual(rules(workflow('pull_request', undefined, undefined, './.github/actions/changed-files')), []);
    assert.deepEqual(rules(workflow('pull_request', undefined, undefined, 'org/action@' + SHA.toUpperCase())), []);
});

test('enforces pins on reusable workflows and Docker actions', () => {
    const reusable = (uses) => JSON.stringify({ on: 'push', jobs: { build: { uses } } });
    assert.deepEqual(rules(reusable('org/repo/.github/workflows/build.yml@main')), ['CI-02']);
    assert.deepEqual(rules(reusable('org/repo/.github/workflows/build.yml@' + SHA)), []);
    assert.deepEqual(rules(workflow('push', undefined, undefined, 'docker://alpine:latest')), ['CI-02']);
    assert.deepEqual(rules(workflow('push', undefined, undefined, 'docker://alpine@sha256:' + 'b'.repeat(64))), []);
});

test('rejects mutable or malformed external images in local Docker action metadata', () => {
    for (const image of [
        'docker://alpine',
        'docker://alpine:latest',
        'docker://alpine:3.21',
        'DOCKER://alpine:latest',
        'Docker://alpine:3.21',
        'docker://alpine@sha256:' + 'b'.repeat(63),
        'DOCKER://alpine@sha256:' + 'b'.repeat(63),
        'Docker://alpine@sha256:' + 'g'.repeat(64),
        'docker://alpine@sha256:' + 'g'.repeat(64),
        'docker://alpine@sha512:' + 'b'.repeat(64),
    ]) {
        const findings = auditWorkflow(JSON.stringify(dockerAction(image)));
        assert.deepEqual(findings.map(({ rule, location }) => ({ rule, location })), [
            { rule: 'CI-02', location: 'runs.image' },
        ], image);
    }
});

test('accepts digest-pinned images and local Dockerfiles in Docker action metadata', () => {
    for (const image of ['docker://alpine@sha256:' + 'b'.repeat(64), 'DOCKER://alpine@sha256:' + 'b'.repeat(64), 'Docker://alpine@sha256:' + 'b'.repeat(64), 'Dockerfile', './Dockerfile']) {
        assert.deepEqual(rules(JSON.stringify(dockerAction(image))), [], image);
    }
});

test('enforces pins inside composite actions', () => {
    const source = JSON.stringify({ runs: { using: 'composite', steps: [{ uses: 'org/action@v1' }] } });
    assert.deepEqual(rules(source), ['CI-02']);
});

test('accepts privileged checkout of default and explicitly trusted base context', () => {
    for (const event of ['pull_request_target', 'workflow_run']) {
        for (const ref of [undefined, '', 'main', SHA, expr('github.sha'), expr('github.ref'), expr('github.event.repository.default_branch'), expr('github.event.pull_request.base.sha'), expr('github.event.pull_request.base.ref')]) {
            assert.deepEqual(rules(workflow(event, ref, expr('github.repository'))), []);
        }
    }
});

test('rejects PR head checkouts in privileged event contexts', () => {
    for (const ref of [expr('github.event.pull_request.head.sha'), expr('github.event.pull_request.head.ref'), expr('github.head_ref'), 'refs/pull/12/head', 'pull/12/merge']) {
        assert.deepEqual(rules(workflow('pull_request_target', ref)), ['CI-04']);
    }
});

test('rejects workflow_run heads and indirect refs instead of trusting their spelling', () => {
    for (const ref of [expr('github.event.workflow_run.head_sha'), expr('steps.resolve.outputs.head_sha'), expr('inputs.ref'), expr('env.PR_REF')]) {
        assert.deepEqual(rules(workflow('workflow_run', ref)), ['CI-04']);
    }
});

test('rejects dynamic head repositories even with a trusted-looking ref', () => {
    for (const repository of [expr('github.event.pull_request.head.repo.full_name'), expr('github.event.workflow_run.head_repository.full_name')]) {
        assert.deepEqual(rules(workflow('workflow_run', SHA, repository)), ['CI-04']);
    }
    assert.deepEqual(rules(workflow('workflow_run', 'main', 'other/repo')), ['CI-04']);
    assert.deepEqual(rules(workflow('workflow_run', SHA, 'other/repo')), []);
});

test('preserves unprivileged PR validation against a contributor head', () => {
    assert.deepEqual(rules(workflow('pull_request', expr('github.event.pull_request.head.sha'))), []);
});

test('classifies equivalent action-path spellings so CI-04 and injection are not bypassed', () => {
    // GitHub resolves these aliases to the root action; the scanner must too.
    for (const alias of ['actions/checkout/.@' + SHA, 'actions/checkout//@' + SHA, 'Actions/Checkout/.@' + SHA]) {
        assert.deepEqual(rules(workflow('pull_request_target', expr('github.event.pull_request.head.sha'), undefined, alias)), ['CI-04'], alias);
    }
    for (const alias of ['actions/github-script/.@' + SHA, 'actions/github-script//@' + SHA]) {
        const source = JSON.stringify({
            on: 'pull_request', permissions: {},
            jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: alias, with: { script: 'console.log("' + expr('github.event.issue.body') + '")' } }] } },
        });
        assert.deepEqual(rules(source), ['WF-SCRIPT-INJECTION'], alias);
    }
    // Genuine subpath actions keep their own identity and must not be misclassified.
    assert.deepEqual(rules(workflow('pull_request_target', expr('github.event.pull_request.head.sha'), undefined, 'github/codeql-action/init@' + SHA)), []);
});

test('does not misclassify local actions whose path resembles an upstream action', () => {
    // ./actions/checkout is an arbitrary local composite action, NOT actions/checkout;
    // it is audited via recursion, so it must not draw a spurious CI-04.
    assert.deepEqual(rules(workflow('pull_request_target', expr('github.event.pull_request.head.sha'), undefined, './actions/checkout')), []);
    // ./actions/github-script is likewise not the upstream github-script; its with.script
    // must not be scanned as injectable JS.
    const localScript = JSON.stringify({
        on: 'pull_request', permissions: {},
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: './actions/github-script', with: { script: 'console.log("' + expr('github.event.issue.body') + '")' } }] } },
    });
    assert.deepEqual(rules(localScript), []);
});

test('rejects parent-directory checkout and github-script aliases despite full commit pins', () => {
    for (const alias of ['actions/checkout/dist/..@' + SHA, 'actions/checkout/dist/../.@' + SHA, 'Actions/Checkout/dist/..@' + SHA]) {
        const findings = auditWorkflow(workflow('pull_request_target', expr('github.event.pull_request.head.sha'), undefined, alias));
        assert.deepEqual(findings.map(({ rule, location }) => ({ rule, location })), [
            { rule: 'CI-02', location: 'jobs.check.steps[0].uses' },
        ], alias);
        assert.match(findings[0].message, /parent-directory components/);
    }
    for (const alias of ['actions/github-script/dist/..@' + SHA, 'actions/github-script/dist/../.@' + SHA]) {
        const source = JSON.stringify({
            on: 'pull_request', permissions: {},
            jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: alias, with: { script: 'console.log("' + expr('github.event.issue.body') + '")' } }] } },
        });
        assert.deepEqual(rules(source), ['CI-02'], alias);
    }
});

test('rejects parent-directory external reusable workflow paths and preserves ordinary subpaths', () => {
    const reusable = (uses) => JSON.stringify({ on: 'push', permissions: {}, jobs: { check: { uses } } });
    assert.deepEqual(rules(reusable('org/repo/.github/workflows/../workflows/check.yml@' + SHA)), ['CI-02']);
    assert.deepEqual(rules(reusable('org/repo/.github/workflows/check.yml@' + SHA)), []);
    for (const uses of [
        'org/action@' + SHA,
        'org/repo/subdir/action@' + SHA,
        'github/codeql-action/init@' + SHA,
        'org/repo/foo..bar/action@' + SHA,
        'org/repo/.../action@' + SHA,
    ]) {
        assert.deepEqual(rules(workflow('pull_request', undefined, undefined, uses)), [], uses);
    }
});

test('treats default-branch comment and discussion events as privileged for CI-04 checkout', () => {
    for (const event of ['issue_comment', 'discussion', 'discussion_comment']) {
        // A pwn-request checkout of untrusted PR head content must be flagged.
        assert.deepEqual(rules(workflow(event, 'refs/pull/12/merge')), ['CI-04'], event);
        assert.deepEqual(rules(workflow(event, expr('github.event.pull_request.head.sha'))), ['CI-04'], event);
        // Trusted base context under the same events stays clean.
        for (const ref of [undefined, '', expr('github.sha'), expr('github.ref'), 'main']) {
            assert.deepEqual(rules(workflow(event, ref, expr('github.repository'))), [], event);
        }
    }
});

test('keeps PR review checkouts consistent with ordinary unprivileged PR validation', () => {
    for (const event of ['pull_request_review', 'pull_request_review_comment']) {
        // All of these select PR-controlled content under the same PR event
        // restrictions; none is falsely classified as trusted base context.
        for (const ref of [undefined, '', expr('github.sha'), expr('github.ref'), 'refs/pull/12/merge', expr('github.event.pull_request.head.sha')]) {
            assert.deepEqual(rules(workflow(event, ref, expr('github.repository'))), [], event + ': ' + ref);
        }
    }
});

test('recognizes scalar, array, and mapping event forms and YAML aliases', () => {
    const source = [
        'on: [workflow_run, workflow_dispatch]',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - &checkout',
        '        uses: ' + checkout,
        '        with:',
        '          ref: ' + expr('github.event.workflow_run.head_sha'),
        '      - *checkout',
    ].join('\n');
    assert.deepEqual(rules(source), ['CI-04', 'CI-04']);
    const mapped = workflow('pull_request_target', expr('github.head_ref'));
    assert.deepEqual(rules(mapped), ['CI-04']);
});

test('does not mistake comments, script text, or PR metadata reads for checkouts', () => {
    const source = [
        'on: workflow_run',
        '# uses: actions/checkout@main',
        'jobs:',
        '  comment:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - uses: actions/github-script@' + SHA,
        '        with:',
        '          script: |',
        '            const head = context.payload.workflow_run.head_sha;',
        '            // uses: actions/checkout@main',
    ].join('\n');
    assert.deepEqual(rules(source), []);
});

test('fails on malformed YAML and duplicate security-relevant keys', () => {
    assert.throws(() => auditWorkflow('jobs: ['));
    assert.throws(() => auditWorkflow('on: push\non: workflow_run\njobs: {}'), /unique/i);
});

test('CLI audits itself and composite actions and returns failure for a bad workflow', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-security-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const workflows = path.join(root, '.github/workflows');
    const action = path.join(root, '.github/actions/local');
    fs.mkdirSync(workflows, { recursive: true });
    fs.mkdirSync(action, { recursive: true });
    fs.writeFileSync(path.join(workflows, 'security-audit.yml'), workflow('workflow_run'));
    fs.writeFileSync(path.join(action, 'action.yml'), JSON.stringify({ runs: { using: 'composite', steps: [{ uses: 'org/action@v1' }] } }));
    const script = path.join(__dirname, 'check-workflow-security.js');
    let result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CI-02/);
    fs.writeFileSync(path.join(action, 'action.yml'), JSON.stringify({ runs: { using: 'composite', steps: [{ uses: 'org/action@' + SHA }] } }));
    result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /2 workflow\/action files/);
    fs.writeFileSync(path.join(workflows, 'security-audit.yml'), workflow('workflow_run', expr('github.event.workflow_run.head_sha')));
    result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CI-04/);
});

function localFixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-security-local-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    const write = (file, value) => {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
    };
    const run = () => spawnSync(process.execPath, [path.join(__dirname, 'check-workflow-security.js'), root], { encoding: 'utf8' });
    return { root, write, run };
}

test('CLI rejects external parent-directory aliases reached through a privileged local callee', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', {
        on: 'workflow_run', jobs: { check: { uses: './.github/workflows/reusable.yml' } },
    });
    fixture.write('.github/workflows/reusable.yml', {
        on: 'workflow_call',
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: './actions/inner' }] } },
    });
    fixture.write('actions/inner/action.yml', {
        runs: { using: 'composite', steps: [{ uses: 'actions/checkout/dist/..@' + SHA, with: { ref: expr('github.event.workflow_run.head_sha') } }] },
    });
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-02.*parent-directory components/);
    assert.ok(result.stderr.includes('actions/inner/action.yml'), result.stderr);
});

test('local parent-directory components retain repository containment checks', (t) => {
    const fixture = localFixture(t);
    fixture.write('actions/inner/action.yml', { runs: { using: 'composite', steps: [] } });
    fixture.write('.github/workflows/caller.yml', workflow('pull_request', undefined, undefined, './actions/unused/../inner'));
    let result = fixture.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);

    fixture.write('.github/workflows/caller.yml', workflow('pull_request', undefined, undefined, './../outside'));
    result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /must stay within the repository/);
});

test('CLI enforces image pins in a referenced local Docker action outside .github/actions', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', workflow('workflow_run', undefined, undefined, './actions/inner'));
    fixture.write('actions/inner/Dockerfile', 'FROM scratch');
    for (const image of ['docker://alpine:latest', 'docker://alpine:3.21', 'DOCKER://alpine:latest', 'Docker://alpine@sha256:' + 'b'.repeat(63)]) {
        fixture.write('actions/inner/action.yml', dockerAction(image));
        const result = fixture.run();
        assert.equal(result.status, 1, image + ': ' + result.stdout + result.stderr);
        assert.match(result.stderr, /CI-02.*runs[.]image/);
        assert.ok(result.stderr.includes('actions/inner/action.yml'), result.stderr);
    }
    for (const image of ['docker://alpine@sha256:' + 'b'.repeat(64), 'DOCKER://alpine@sha256:' + 'b'.repeat(64), 'Dockerfile', './Dockerfile']) {
        fixture.write('actions/inner/action.yml', dockerAction(image));
        const result = fixture.run();
        assert.equal(result.status, 0, image + ': ' + result.stdout + result.stderr);
        assert.ok(result.stdout.includes('2 workflow/action files'), result.stdout);
    }
});

test('security audit PR paths cover local action metadata throughout the repository', () => {
    const source = fs.readFileSync(path.join(__dirname, '../workflows/security-audit.yml'), 'utf8');
    const document = YAML.parseDocument(source, { merge: true, uniqueKeys: true });
    assert.equal(document.errors.length, 0);
    const trigger = document.toJS().on.pull_request;
    assert.deepEqual(trigger.branches, ['dev', 'main']);
    for (const changedPath of [
        'actions/inner/action.yml',
        'tools/actions/nested/action.yaml',
        'action.yml',
        'action.yaml',
        '.github/actions/changed-files/src/index.js',
        '.github/scripts/check-workflow-security.js',
        '.github/scripts/check-workflow-security.test.js',
    ]) {
        assert.ok(trigger.paths.some((pattern) => path.posix.matchesGlob(changedPath, pattern)), changedPath + ' must trigger the PR audit');
    }
});

test('CI-04 follows privileged callers through nested local composite actions', (t) => {
    const fixture = localFixture(t);
    // Local action paths resolve from the repository root, including actions
    // stored outside the conventional .github/actions directory.
    fixture.write('actions/outer/action.yml', {
        runs: { using: 'composite', steps: [{ uses: './actions/inner' }] },
    });
    fixture.write('actions/inner/action.yaml', {
        runs: { using: 'composite', steps: [{ uses: checkout, with: { ref: expr('github.event.pull_request.head.sha') } }] },
    });
    fixture.write('.github/workflows/caller.yml', workflow('pull_request_target', undefined, undefined, './actions/outer'));
    let result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-04/);
    assert.ok(result.stderr.includes('actions/inner/action.yaml'), result.stderr);

    fixture.write('.github/workflows/caller.yml', workflow('pull_request', undefined, undefined, './actions/outer'));
    result = fixture.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('CI-04 follows a privileged caller through a local reusable workflow', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/reusable.yml', {
        on: 'workflow_call',
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: checkout, with: { ref: expr('inputs.ref') } }] } },
    });
    const caller = (event) => ({
        on: event,
        jobs: { check: { uses: './.github/workflows/reusable.yml', with: { ref: expr('github.event.workflow_run.head_sha') } } },
    });
    fixture.write('.github/workflows/caller.yml', caller('workflow_run'));
    let result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-04/);
    assert.ok(result.stderr.includes('reusable.yml'), result.stderr);

    fixture.write('.github/workflows/caller.yml', caller('pull_request'));
    result = fixture.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('CI-04 inheritance reaches composites called from reusable workflows', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', {
        on: 'workflow_run', jobs: { check: { uses: './.github/workflows/reusable.yml' } },
    });
    fixture.write('.github/workflows/reusable.yml', {
        on: 'workflow_call',
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: './.github/actions/nested' }] } },
    });
    fixture.write('.github/actions/nested/action.yml', {
        runs: { using: 'composite', steps: [{ uses: checkout, with: { ref: expr('github.event.workflow_run.head_sha') } }] },
    });
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-04/);
    assert.ok(result.stderr.includes('nested/action.yml'), result.stderr);
});

function pinnedReferenceFixture(t, kind, pinnedSteps) {
    const fixture = localFixture(t);
    const filename = kind === 'workflow' ? '.github/workflows/reusable.yml' : '.github/actions/pinned/action.yml';
    const metadata = (steps) => kind === 'workflow'
        ? { on: 'workflow_call', permissions: {}, jobs: { check: { 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 5, steps } } }
        : { runs: { using: 'composite', steps } };
    fixture.write(filename, metadata(pinnedSteps));
    const env = {
        ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
        GITHUB_REPOSITORY: 'SAP/architecture-center', GITHUB_ACTIONS: 'false',
    };
    const git = (args) => {
        const result = spawnSync('git', args, { cwd: fixture.root, env, encoding: 'utf8', timeout: 10000 });
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    git(['init', '--quiet', '--template=']);
    git(['add', filename]);
    git(['-c', 'commit.gpgsign=false', 'commit', '--quiet', '--no-verify', '-m', 'Pinned action source']);
    const pinnedSha = git(['rev-parse', 'HEAD']);
    const subpath = kind === 'workflow' ? filename : path.posix.dirname(filename);
    const canonical = 'SAP/architecture-center/' + subpath + '@' + pinnedSha;
    const caller = (uses) => ({
        on: 'pull_request_target', permissions: {},
        jobs: { call: kind === 'workflow' ? { uses } : { 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 5, steps: [{ uses }] } },
    });
    fixture.write('.github/workflows/caller.yml', caller(canonical));
    return {
        ...fixture, filename, canonical,
        pinnedSource: () => git(['show', pinnedSha + ':' + filename]),
        currentSteps: (steps) => fixture.write(filename, metadata(steps)),
        localCaller: () => fixture.write('.github/workflows/caller.yml', caller('./' + subpath)),
        scan: () => spawnSync(process.execPath, [path.join(__dirname, 'check-workflow-security.js'), fixture.root],
            { encoding: 'utf8', env, timeout: 10000 }),
    };
}

for (const kind of ['workflow', 'action']) {
    test('canonical pinned ' + kind + ' does not inherit the current file contents', (t) => {
        const fixture = pinnedReferenceFixture(t, kind, []);
        fixture.currentSteps([{ uses: checkout, with: { ref: expr('github.event.pull_request.head.sha') } }]);
        assert.deepEqual(auditWorkflow(fixture.pinnedSource(), undefined, { privileged: true }), []);
        const result = fixture.scan();
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stderr, /WF-PINNED-REFERENCE-REVIEW/);
        assert.doesNotMatch(result.stderr, /CI-04/);
        fixture.localCaller();
        const localResult = fixture.scan();
        assert.equal(localResult.status, 1, localResult.stdout + localResult.stderr);
        assert.match(localResult.stderr, /CI-04/);
    });

    test('canonical pinned ' + kind + ' reports uninspected historical code even when current code is safe', (t) => {
        const fixture = pinnedReferenceFixture(t, kind, [{ uses: checkout, with: { ref: expr('github.event.pull_request.head.sha') } }]);
        fixture.currentSteps([]);
        assert.deepEqual(auditWorkflow(fixture.pinnedSource(), undefined, { privileged: true }).map(({ rule }) => rule), ['CI-04']);
        const result = fixture.scan();
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stderr, /WF-PINNED-REFERENCE-REVIEW/);
        assert.match(result.stderr, /implementation at that commit is not inspected/);
    });

    for (const change of ['removed', 'renamed']) {
        test('canonical pinned ' + kind + ' remains valid when the current file is ' + change, (t) => {
            const fixture = pinnedReferenceFixture(t, kind, []);
            if (change === 'removed') fs.unlinkSync(path.join(fixture.root, fixture.filename));
            else fs.renameSync(path.join(fixture.root, fixture.filename), path.join(fixture.root, fixture.filename + '.renamed'));
            assert.deepEqual(auditWorkflow(fixture.pinnedSource(), undefined, { privileged: true }), []);
            const result = fixture.scan();
            assert.equal(result.status, 0, result.stdout + result.stderr);
            assert.match(result.stderr, /WF-PINNED-REFERENCE-REVIEW/);
            assert.doesNotMatch(result.stderr, /WF-YAML-VALIDATION/);
        });
    }
}

test('canonical references retain external pin validation and never become local paths', () => {
    for (const uses of ['SAP/architecture-center@' + SHA, 'SAP/architecture-center/actions/custom@' + SHA]) {
        const warnings = [];
        const localUses = [];
        const source = JSON.parse(workflow('pull_request_target', undefined, undefined, uses));
        source.jobs.check['timeout-minutes'] = 5;
        assert.deepEqual(auditWorkflow(JSON.stringify(source), undefined, {
            onWarning: (finding) => warnings.push(finding), onLocalUse: (...args) => localUses.push(args),
        }), []);
        assert.deepEqual(localUses, []);
        assert.deepEqual(warnings.map(({ rule }) => rule), ['WF-PINNED-REFERENCE-REVIEW']);
    }
    assert.deepEqual(rules(workflow('pull_request', undefined, undefined, 'SAP/architecture-center/actions/custom@main')), ['CI-02']);
    assert.deepEqual(rules(workflow('pull_request', undefined, undefined, 'SAP/architecture-center/actions/../custom@' + SHA)), ['CI-02']);
});

test('accepts ordinary local JavaScript and Docker action metadata', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', {
        on: 'pull_request_target',
        jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ uses: './.github/actions/js' }, { uses: './.github/actions/docker' }] } },
    });
    fixture.write('.github/actions/js/action.yml', {
        name: 'Local JavaScript action', runs: { using: 'node24', main: 'index.js' },
    });
    fixture.write('.github/actions/js/index.js', 'console.log("local action");');
    fixture.write('.github/actions/docker/action.yml', {
        name: 'Local Docker action', runs: { using: 'docker', image: 'Dockerfile' },
    });
    fixture.write('.github/actions/docker/Dockerfile', 'FROM scratch');
    const result = fixture.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('fails closed on local action paths outside the repository', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', workflow('pull_request_target', undefined, undefined, './../external-action'));
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /must stay within the repository/);
});

test('fails closed on symbolic links in local action paths', (t) => {
    const fixture = localFixture(t);
    fixture.write('actions/real/action.yml', { runs: { using: 'composite', steps: [] } });
    fs.symlinkSync('real', path.join(fixture.root, 'actions/alias'), 'dir');
    fixture.write('.github/workflows/caller.yml', workflow('pull_request_target', undefined, undefined, './actions/alias'));
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /must not contain symbolic links/);
});

test('rechecks a local callee first reached by an unprivileged workflow', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/actions/shared/action.yml', {
        runs: { using: 'composite', steps: [{ uses: checkout, with: { ref: expr('github.event.workflow_run.head_sha') } }] },
    });
    fixture.write('.github/workflows/a-unprivileged.yml', workflow('pull_request', undefined, undefined, './.github/actions/shared'));
    fixture.write('.github/workflows/z-privileged.yml', workflow('workflow_run', undefined, undefined, './.github/actions/shared'));
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-04/);
});

test('terminates recursive local calls while still checking their checkout steps', (t) => {
    const fixture = localFixture(t);
    fixture.write('.github/workflows/caller.yml', workflow('workflow_run', undefined, undefined, './.github/actions/recursive'));
    fixture.write('.github/actions/recursive/action.yml', {
        runs: { using: 'composite', steps: [
            { uses: './.github/actions/recursive' },
            { uses: checkout, with: { ref: expr('github.event.workflow_run.head_sha') } },
        ] },
    });
    const result = fixture.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /CI-04/);
    assert.doesNotMatch(result.stderr, /Maximum call stack/);
});
