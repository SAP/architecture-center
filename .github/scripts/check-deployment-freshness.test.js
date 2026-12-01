const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join } = require('node:path');
const { checkDeploymentFreshness } = require('./check-deployment-freshness');

const currentSha = 'abcdef0123456789abcdef0123456789abcdef01';
const oldSha = '1234567890abcdef1234567890abcdef12345678';
const validEnv = { GITHUB_SHA: currentSha, GITHUB_REPOSITORY: 'SAP/architecture-center' };
const currentRef = currentSha + '\trefs/heads/main\n';

test('current main commit succeeds and lookup cannot use inherited credentials or checkout config', () => {
    let calls = 0;
    const sha = checkDeploymentFreshness({
        env: {
            ...validEnv,
            GITHUB_TOKEN: 'test-only-token',
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'http.extraHeader',
            GIT_CONFIG_VALUE_0: 'test-only-auth-header',
            HTTPS_PROXY: 'https://untrusted.example',
        },
        runGit(command, args, options) {
            calls += 1;
            assert.equal(command, 'git');
            assert.deepEqual(args.slice(-5), [
                'ls-remote', '--exit-code', '--refs',
                'https://github.com/SAP/architecture-center.git', 'refs/heads/main',
            ]);
            assert.ok(args.includes('credential.helper='));
            assert.ok(args.includes('http.followRedirects=false'));
            assert.equal(options.shell, undefined);
            assert.equal(options.timeout, 30000);
            assert.equal(options.killSignal, 'SIGKILL');
            assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
            assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1');
            assert.equal(options.env.GITHUB_TOKEN, undefined);
            assert.equal(options.env.GIT_CONFIG_COUNT, undefined);
            assert.equal(options.env.GIT_CONFIG_VALUE_0, undefined);
            assert.equal(options.env.HTTPS_PROXY, undefined);
            assert.notEqual(options.cwd, __dirname);
            return currentRef;
        },
    });
    assert.equal(sha, currentSha);
    assert.equal(calls, 1);
});

test('normalizes uppercase hexadecimal SHA values before comparison', () => {
    assert.equal(checkDeploymentFreshness({
        env: { ...validEnv, GITHUB_SHA: currentSha.toUpperCase() },
        runGit: () => currentRef.toUpperCase().replace('REFS/HEADS/MAIN', 'refs/heads/main'),
    }), currentSha);
});

test('stale runs fail with reviewed-revert guidance and no bypass', () => {
    assert.throws(() => checkDeploymentFreshness({
        env: { ...validEnv, GITHUB_SHA: oldSha, ALLOW_STALE: '1' },
        runGit: () => currentRef,
    }), /Refusing stale production deployment:.*reviewed revert PR to main/);
});

for (const sha of [undefined, '', 'main', 'a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40), currentSha + '\n', '0'.repeat(40)]) {
    test('invalid workflow SHA is rejected before remote lookup: ' + JSON.stringify(sha), () => {
        assert.throws(() => checkDeploymentFreshness({
            env: { ...validEnv, GITHUB_SHA: sha },
            runGit: () => assert.fail('Invalid inputs must not trigger remote lookup.'),
        }), /GITHUB_SHA must be/);
    });
}

for (const repository of [
    undefined, '', 'SAP', 'SAP/architecture-center/extra', 'https://github.com/SAP/architecture-center',
    'SAP/..', 'SAP/.', '-owner/repo', 'SAP/repo?token=value', 'SAP/repo#fragment',
    'SAP/repo; touch marker', 'SAP/$(touch marker)', 'SAP/repo\nrefs/heads/main',
]) {
    test('unsafe repository is rejected before remote lookup: ' + JSON.stringify(repository), () => {
        assert.throws(() => checkDeploymentFreshness({
            env: { ...validEnv, GITHUB_REPOSITORY: repository },
            runGit: () => assert.fail('Unsafe repository must not trigger a command.'),
        }), /GITHUB_REPOSITORY must be/);
    });
}

for (const output of [
    '', currentSha + '\trefs/heads/dev\n', currentSha + '\trefs/heads/MAIN\n', currentRef + currentRef,
    currentSha + ' refs/heads/main\n', 'g'.repeat(40) + '\trefs/heads/main\n',
    currentSha + '\trefs/heads/main\nextra', '0'.repeat(40) + '\trefs/heads/main\n',
    Buffer.from(currentRef),
]) {
    test('malformed remote response blocks deployment: ' + JSON.stringify(output), () => {
        assert.throws(() => checkDeploymentFreshness({ env: validEnv, runGit: () => output }));
    });
}

for (const code of ['ETIMEDOUT', 'ENOENT', 'REMOTE_FAILURE']) {
    test('remote failure blocks deployment without printing subprocess details: ' + code, () => {
        assert.throws(() => checkDeploymentFreshness({
            env: validEnv,
            runGit() {
                throw Object.assign(new Error('test-only sensitive subprocess detail'), { code });
            },
        }), (error) => {
            assert.match(error.message, /Could not verify the current main commit/);
            assert.ok(!error.message.includes('sensitive subprocess detail'));
            return true;
        });
    });
}

test('CLI succeeds for current main and exits nonzero for a stale commit using offline Git', {
    skip: process.platform === 'win32',
}, (t) => {
    const bin = mkdtempSync(join(tmpdir(), 'deployment-freshness-offline-'));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    writeFileSync(join(bin, 'git'), '#!' + process.execPath + '\nprocess.stdout.write(' + JSON.stringify(currentRef) + ');\n', { mode: 0o755 });
    const cli = join(__dirname, 'check-deployment-freshness.js');
    for (const [sha, status] of [[currentSha, 0], [oldSha, 1]]) {
        const result = spawnSync(process.execPath, [cli], {
            encoding: 'utf8',
            timeout: 10000,
            env: { ...process.env, ...validEnv, GITHUB_SHA: sha, PATH: bin + delimiter + process.env.PATH },
        });
        assert.equal(result.status, status, result.stderr);
        if (status === 0) assert.match(result.stdout, /matches current main/);
        else assert.match(result.stderr, /reviewed revert PR to main/);
    }
});
