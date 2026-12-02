const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { getFuzzConfig } = require('./config');
const { childEnvironment, runTarget } = require('./run');

const ROOT = resolve(__dirname, '../..');

function run(root, args = [], env = {}, limits = {}) {
    return new Promise((done, reject) => {
        const child = spawn(process.execPath, [join(root, '.github/fuzzing/run.js'), ...args], {
            cwd: root, env: { ...childEnvironment(process.env, { seed: 20261202, numRuns: 2 }), ...env },
            shell: false, stdio: ['ignore', 'pipe', 'pipe'],
        });
        const stdout = [];
        const stderr = [];
        let bytes = 0;
        let failure;
        let escalation;
        const abort = (error) => {
            if (failure) return;
            failure = error;
            // SIGTERM lets the real runner kill its detached target groups.
            // Escalate only if its cancellation handler fails to finish.
            child.kill('SIGTERM');
            escalation = setTimeout(() => child.kill('SIGKILL'), 1000);
        };
        const collect = (destination) => (chunk) => {
            if (failure) return;
            bytes += chunk.length;
            if (bytes > (limits.maxBuffer ?? 2 * 1024 * 1024)) {
                abort(Object.assign(new Error('Fuzz driver exceeded its output limit.'), { code: 'ENOBUFS' }));
            } else destination.push(chunk);
        };
        child.stdout.on('data', collect(stdout));
        child.stderr.on('data', collect(stderr));
        const timer = setTimeout(() => {
            abort(Object.assign(new Error('Fuzz driver exceeded its time limit.'), { code: 'ETIMEDOUT' }));
        }, limits.timeout ?? 45000);
        child.once('error', (error) => {
            clearTimeout(timer);
            clearTimeout(escalation);
            reject(error);
        });
        child.once('close', (status, signal) => {
            clearTimeout(timer);
            clearTimeout(escalation);
            const output = Buffer.concat(stdout).toString('utf8') + Buffer.concat(stderr).toString('utf8');
            if (failure) reject(Object.assign(failure, { output }));
            else done({ status, signal, output });
        });
        if (limits.onSpawn) Promise.resolve(limits.onSpawn(child)).catch(abort);
    });
}

test('invalid budgets cannot silently disable or expand fuzzing', async () => {
    assert.deepEqual(getFuzzConfig({}), { seed: 20261202, numRuns: 300 });
    for (const value of ['', '0', '-1', '10001', 'Infinity', '1.5', ' 2 ', '2; echo unsafe']) {
        assert.throws(() => getFuzzConfig({ FUZZ_NUM_RUNS: value }), /FUZZ_NUM_RUNS/);
    }
    for (const value of ['', 'NaN', '2147483648', '-2147483649', '1.5']) {
        assert.throws(() => getFuzzConfig({ FUZZ_SEED: value }), /FUZZ_SEED/);
    }
    const result = await run(ROOT, [], { FUZZ_NUM_RUNS: '0' });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /FUZZ_NUM_RUNS/);
    assert.doesNotMatch(result.output, /TAP version/);
});

test('fuzz workers receive neither execution hooks nor credentials or GitHub command files', () => {
    const env = childEnvironment({
        PATH: '/safe/bin', NODE_OPTIONS: '--require=untrusted.js', NODE_PATH: '/untrusted/modules',
        GITHUB_TOKEN: 'dummy-token', CLOUDFLARE_API_TOKEN: 'dummy-token', AWS_SECRET_ACCESS_KEY: 'dummy-token',
        GITHUB_OUTPUT: '/dummy/output', GITHUB_ENV: '/dummy/env', GITHUB_STEP_SUMMARY: '/dummy/summary',
        RUNNER_TRACKING_ID: 'dummy-cleanup-id',
    }, { seed: 42, numRuns: 1 });
    assert.deepEqual(env, { PATH: '/safe/bin', FUZZ_SEED: '42', FUZZ_NUM_RUNS: '1', TZ: 'UTC', RUNNER_TRACKING_ID: 'dummy-cleanup-id' });
});

test('runner rejects arbitrary paths and executes all four real targets end to end', async () => {
    const invalid = await run(ROOT, ['../../package.json']);
    assert.equal(invalid.status, 1, invalid.output);
    assert.match(invalid.output, /Usage:/);
    const result = await run(ROOT);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /seed=20261202, runs=2/);
    assert.equal((result.output.match(/# fail 0/g) || []).length, 4, result.output);
    assert.doesNotMatch(result.output, /# skipped [1-9]/);
});

function copiedFixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'architecture-fuzz-control-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    cpSync(join(ROOT, '.github/fuzzing'), join(root, '.github/fuzzing'), { recursive: true });
    for (const file of [
        'src/_scripts/_export-drawios/sanitize.js', 'src/_scripts/_export-drawios/watermark.js',
        'src/_scripts/_yaml-frontmatter.js', 'src/_scripts/_yaml-frontmatter-language.js',
        'src/_scripts/_check-frontmatter-properties.js', 'src/_scripts/_drawio-asset-id.js',
        '.github/scripts/check-deployment-artifact.js',
    ]) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        cpSync(join(ROOT, file), join(root, file));
    }
    symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'), 'dir');
    return root;
}

const mutations = [
    {
        label: 'unescaped SVG markup', target: 'svg', file: 'src/_scripts/_export-drawios/sanitize.js',
        property: 'XML escaping preserves generated metadata as text and a single attribute',
        cause: /escaped metadata must produce well-formed XML/,
        before: ".replaceAll('<', '&lt;')", after: ".replaceAll('<', '<')",
    },
    {
        label: 'interpreted SVG replacement tokens', target: 'svg', file: 'src/_scripts/_export-drawios/watermark.js',
        property: 'assembled SVG preserves its diagram and layout while hostile metadata stays inert',
        cause: /escaped metadata must produce well-formed XML/,
        before: "() => mark + '</svg>'", after: "mark + '</svg>'",
    },
    {
        label: 'executable YAML schema', target: 'yaml', file: 'src/_scripts/_yaml-frontmatter.js',
        property: 'YAML fuzz: executable and custom tags are rejected even inside nested mappings',
        // The copied control keeps its valid function payload without shrinking.
        // It must fail because an unsafe schema accepted that executable tag.
        cause: /Missing expected exception/,
        before: 'const safeSchema = yaml.DEFAULT_SAFE_SCHEMA || yaml.DEFAULT_SCHEMA;',
        after: 'const safeSchema = yaml.DEFAULT_FULL_SCHEMA || yaml.DEFAULT_SCHEMA;',
    },
    {
        label: 'untrusted manifest digest', target: 'artifact', file: '.github/scripts/check-deployment-artifact.js',
        property: 'Artifact fuzz: only the trusted manifest digest authorizes artifact verification',
        cause: /Missing expected exception/,
        before: 'if (sha256(content) !== expectedManifestDigest)', after: 'if (false)',
    },
    {
        label: 'document-id path-separator allowlist bypass', target: 'drawio-id', file: 'src/_scripts/_drawio-asset-id.js',
        property: 'sanitized document ids are always single filename-safe path segments',
        // Widening the allowlist lets a traversal id through; require a failure
        // from the independent filename/path-containment oracle.
        cause: /filename-safe allowlist|single path segment|resolve within one directory/,
        before: '/^[A-Za-z0-9._-]+$/', after: '/^[A-Za-z0-9._/-]+$/',
    },
    {
        label: 'document-id acceptance replaced with null', target: 'drawio-id', file: 'src/_scripts/_drawio-asset-id.js',
        property: 'valid document ids retain lexical identity in plain, quoted and escaped metadata',
        cause: /safe ids must not be rejected or normalized/,
        before: 'return id;', after: 'return null;',
    },
];

for (const mutation of mutations) {
    test(`real fuzz properties detect the ${mutation.label} regression`, async (t) => {
        const root = copiedFixture(t);
        const file = join(root, mutation.file);
        const source = readFileSync(file, 'utf8');
        assert.ok(source.includes(mutation.before), 'mutation must change the expected production code');
        writeFileSync(file, source.replace(mutation.before, mutation.after));
        const config = join(root, '.github/fuzzing/config.js');
        const parameters = readFileSync(config, 'utf8');
        assert.ok(parameters.includes('includeErrorInReport: true'));
        // Preserve the deliberately valid regression payload and its exact
        // security assertion. Shrinking an executable function to an invalid
        // empty string would change why the YAML control fails.
        writeFileSync(config, parameters.replace(
            'includeErrorInReport: true', 'includeErrorInReport: true, endOnFailure: true'));
        // Enough runs to execute every fixed SVG example, including the
        // replacement-token payload. fast-check counts examples in numRuns.
        const result = await run(root, [mutation.target], { FUZZ_NUM_RUNS: '16' });
        assert.equal(result.status, 1, result.output);
        const lines = result.output.split(String.fromCharCode(10));
        const start = lines.findIndex((line) => line.startsWith('not ok ') && line.includes(mutation.property));
        assert.ok(start >= 0, 'the intended security property must fail: ' + result.output);
        const next = lines.findIndex((line, index) => index > start && line.startsWith('# Subtest:'));
        const failure = lines.slice(start, next === -1 ? lines.length : next).join(String.fromCharCode(10));
        assert.match(failure, /Property failed|Counterexample:/, 'the intended property must fail, not another test or fixture setup');
        assert.match(failure, mutation.cause, 'the failure must come from the intended security assertion');
        assert.doesNotMatch(result.output, /Cannot find module|MODULE_NOT_FOUND/);
    });
}

test('the same seed reproduces a generated security counterexample end to end', async (t) => {
    const root = copiedFixture(t);
    const sanitizer = join(root, 'src/_scripts/_export-drawios/sanitize.js');
    const source = readFileSync(sanitizer, 'utf8');
    writeFileSync(sanitizer, source.replace(".replaceAll('<', '&lt;')", ".replaceAll('<', '<')"));
    const target = join(root, '.github/fuzzing/svg.fuzz.test.js');
    const tests = readFileSync(target, 'utf8');
    const fixedExamples = 'fuzzParameters({ examples: hostileValues.map((value) => [value]) })';
    assert.ok(tests.includes(fixedExamples));
    // Remove fixed examples from the first property in the disposable copy,
    // so this check exercises seeded generation and shrinking.
    writeFileSync(target, tests.replace(fixedExamples, 'fuzzParameters()'));
    const signatures = [];
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = await run(root, ['svg'], { FUZZ_SEED: '20261202', FUZZ_NUM_RUNS: '128' });
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /not ok 1 - XML escaping/);
        const signature = result.output.split(String.fromCharCode(10))
            .filter((line) => line.includes('{ seed:') || line.trim().startsWith('Counterexample:'))
            .map((line) => line.trim());
        assert.ok(signature.length >= 2, result.output);
        signatures.push(signature);
    }
    assert.deepEqual(signatures[0], signatures[1], 'seed, shrink path, and counterexample must replay exactly');
});

test('deadline kills the test worker and its fixture subprocess group', { skip: process.platform === 'win32' }, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'architecture-fuzz-deadline-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const worker = join(root, 'hanging.test.js');
    writeFileSync(join(root, 'heartbeat.js'), [
        "const { writeFileSync } = require('node:fs');",
        "const { join } = require('node:path');",
        "process.on('SIGTERM', () => {});",
        "writeFileSync(join(__dirname, 'pid'), String(process.pid));",
        "setInterval(() => writeFileSync(join(__dirname, 'heartbeat'), String(Date.now())), 20);",
    ].join(String.fromCharCode(10)));
    writeFileSync(worker, [
        "const test = require('node:test');",
        "const { spawn } = require('node:child_process');",
        "const { join } = require('node:path');",
        "process.on('SIGTERM', () => {});",
        "test('deliberately hangs', async () => {",
        "  spawn(process.execPath, [join(__dirname, 'heartbeat.js')], { stdio: 'ignore' });",
        "  await new Promise(() => {});",
        "});",
    ].join(String.fromCharCode(10)));
    const status = await runTarget(worker, { seed: 1, numRuns: 1 }, 1500);
    assert.equal(status, 1);
    assert.ok(existsSync(join(root, 'heartbeat')), 'the fixture subprocess must have started');
    const heartbeat = readFileSync(join(root, 'heartbeat'), 'utf8');
    await delay(150);
    assert.equal(readFileSync(join(root, 'heartbeat'), 'utf8'), heartbeat, 'fixture subprocess must stop writing after timeout');
});

function hangingRunnerFixture(t, { noisy = false, finish = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'architecture-fuzz-cancel-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, '.github/fuzzing');
    mkdirSync(directory, { recursive: true });
    for (const file of ['run.js', 'config.js']) cpSync(join(__dirname, file), join(directory, file));
    writeFileSync(join(directory, 'heartbeat.js'), [
        "const { writeFileSync } = require('node:fs');",
        "const { join } = require('node:path');",
        "process.on('SIGTERM', () => {});",
        "setInterval(() => writeFileSync(join(__dirname, 'heartbeat'), String(Date.now())), 20);",
    ].join(String.fromCharCode(10)));
    writeFileSync(join(directory, 'svg.fuzz.test.js'), [
        "const test = require('node:test');",
        "const { spawn } = require('node:child_process');",
        "const { existsSync } = require('node:fs');",
        "const { join } = require('node:path');",
        "const { setTimeout: delay } = require('node:timers/promises');",
        "test('fixture worker', async () => {",
        "  const child = spawn(process.execPath, [join(__dirname, 'heartbeat.js')], { stdio: 'ignore' });",
        "  while (!existsSync(join(__dirname, 'heartbeat'))) await delay(10);",
        noisy ? "  process.stdout.write('x'.repeat(10000));" : '',
        finish ? "  child.unref();" : "  await new Promise(() => {});",
        "});",
    ].join(String.fromCharCode(10)));
    return root;
}

async function waitForHeartbeat(root) {
    const file = join(root, '.github/fuzzing/heartbeat');
    const deadline = Date.now() + 5000;
    while (!existsSync(file) && Date.now() < deadline) await delay(10);
    assert.ok(existsSync(file), 'the fixture subprocess must have started');
    return file;
}

async function assertHeartbeatStopped(root) {
    const file = await waitForHeartbeat(root);
    await delay(50);
    const heartbeat = readFileSync(file, 'utf8');
    await delay(150);
    assert.equal(readFileSync(file, 'utf8'), heartbeat, 'fixture descendants must stop after runner cleanup');
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    test(`cancelling the actual runner with ${signal} stops detached descendants`, { skip: process.platform === 'win32' }, async (t) => {
        const root = hangingRunnerFixture(t);
        const result = await run(root, ['svg'], {}, { onSpawn: async (child) => {
            await waitForHeartbeat(root);
            child.kill(signal);
        } });
        assert.equal(result.status, code, result.output);
        await assertHeartbeatStopped(root);
    });
}

test('driver output overflow cancels the runner and its detached descendants', { skip: process.platform === 'win32' }, async (t) => {
    const root = hangingRunnerFixture(t, { noisy: true });
    await assert.rejects(run(root, ['svg'], {}, { maxBuffer: 1024 }), { code: 'ENOBUFS' });
    await assertHeartbeatStopped(root);
});

test('driver timeout cancels the runner before its longer target deadline', { skip: process.platform === 'win32' }, async (t) => {
    const root = hangingRunnerFixture(t);
    await assert.rejects(run(root, ['svg'], {}, { timeout: 2000 }), { code: 'ETIMEDOUT' });
    await assertHeartbeatStopped(root);
});

test('an exited test process cannot leave a background fixture running', { skip: process.platform === 'win32' }, async (t) => {
    const root = hangingRunnerFixture(t, { finish: true });
    const result = await run(root, ['svg']);
    assert.equal(result.status, 0, result.output);
    await assertHeartbeatStopped(root);
});
