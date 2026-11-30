const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require(path.join(__dirname, '../workflows/workflow-security/node_modules/yaml'));

const workflowPath = path.join(__dirname, '../workflows/workflow-security.yml');
const workflow = () => YAML.parse(fs.readFileSync(workflowPath, 'utf8'));
const BOOTSTRAP_SHA = 'b26658e66fe4af6a32ac53c1c15a7986cd731e28';

function fixture(t, uses) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-security-gate-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const write = (file, value) => {
        const target = path.join(root, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
    };
    const candidateMarker = path.join(root, 'candidate-code-executed');
    const npmLog = path.join(root, 'npm-invocations.jsonl');
    const trustedToolchain = path.join(root, 'policy/.github/workflows/workflow-security');
    write('policy/.github/scripts/check-workflow-security.js', fs.readFileSync(path.join(__dirname, 'check-workflow-security.js'), 'utf8'));
    fs.cpSync(path.join(__dirname, '../workflows/workflow-security'), trustedToolchain, { recursive: true });
    const sabotage = "require('node:fs').writeFileSync(process.env.CANDIDATE_EXECUTION_MARKER, 'candidate code executed'); process.exit(0);";
    write('candidate/.github/scripts/check-workflow-security.js', sabotage);
    write('candidate/.github/scripts/check-workflow-security.test.js', sabotage);
    write('candidate/.github/workflows/workflow-security/package.json', {
        scripts: { postinstall: 'node -e ' + JSON.stringify(sabotage) },
        dependencies: { yaml: 'file:../../../attacker' },
    });
    write('candidate/.github/workflows/workflow-security/node_modules/yaml/index.js', sabotage);
    write('candidate/.github/workflows/example.yml', {
        on: 'push', permissions: {},
        jobs: { check: { 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 5, steps: [{ uses }] } },
    });
    // Exercise the workflow's real shell steps without registry access. The mock
    // checks which dependency tree npm would install; the trusted parser above
    // is the actual isolated parser, not a test implementation of the policy.
    write('bin/npm', '#!' + process.execPath + '\n' + [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        'const args = process.argv.slice(2);',
        "const prefixIndex = args.indexOf('--prefix');",
        'const directory = path.resolve(prefixIndex === -1 ? process.cwd() : args[prefixIndex + 1]);',
        "fs.appendFileSync(process.env.NPM_LOG, JSON.stringify({ args, directory }) + '\\n');",
        "if (args[0] !== 'ci' || !args.includes('--ignore-scripts') || directory !== process.env.TRUSTED_TOOLCHAIN) {",
        "  console.error('Gate attempted to install an untrusted toolchain or execute lifecycle scripts.');",
        '  process.exit(1);',
        '}',
    ].join('\n'));
    fs.chmodSync(path.join(root, 'bin/npm'), 0o755);
    return { root, candidateMarker, npmLog, trustedToolchain };
}

function runPolicySteps(state) {
    const outputs = [];
    for (const step of workflow().jobs.policy.steps.filter((step) => step.run !== undefined)) {
        const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
            cwd: state.root, encoding: 'utf8',
            env: {
                ...process.env,
                PATH: path.join(state.root, 'bin') + path.delimiter + process.env.PATH,
                GITHUB_WORKSPACE: state.root,
                CANDIDATE_EXECUTION_MARKER: state.candidateMarker,
                NPM_LOG: state.npmLog,
                TRUSTED_TOOLCHAIN: state.trustedToolchain,
            },
        });
        outputs.push(result.stdout + result.stderr);
        if (result.status !== 0) return { status: result.status, output: outputs.join('\n') };
    }
    return { status: 0, output: outputs.join('\n') };
}

test('workflow-security gate runs on every dev/main PR with read-only jobs', () => {
    const definition = workflow();
    assert.deepEqual(definition.on.pull_request.branches, ['dev', 'main']);
    assert.equal(definition.on.pull_request.paths, undefined);
    assert.equal(definition.on.pull_request['paths-ignore'], undefined);
    assert.deepEqual(definition.on.push.branches, ['dev', 'main']);
    assert.deepEqual(definition.permissions, { contents: 'read' });
    assert.equal(definition.jobs.policy.name, 'Workflow Security');
    for (const job of Object.values(definition.jobs)) {
        assert.deepEqual(job.permissions || definition.permissions, { contents: 'read' });
        assert.equal(job.if, undefined);
        assert.equal(job['continue-on-error'], undefined);
        for (const step of job.steps) {
            if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/i);
        }
    }
});

test('trusted policy checkout uses base context and a fixed bootstrap independently of candidate files', () => {
    const checkouts = workflow().jobs.policy.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkouts.length, 3);
    assert.equal(checkouts[0].with.path, 'candidate');
    assert.equal(checkouts[0].with.ref, undefined);
    assert.equal(checkouts[1].with.path, 'policy');
    assert.equal(checkouts[1].with.ref, '$' + '{{ github.event.pull_request.base.sha || github.sha }}');
    assert.equal(checkouts[2].with.path, 'policy');
    assert.equal(checkouts[2].with.ref, BOOTSTRAP_SHA);
    assert.equal(checkouts[2].if, "hashFiles('policy/.github/scripts/check-workflow-security.js') == ''");
    for (const step of checkouts) assert.equal(step.with['persist-credentials'], false);
    assert.ok(workflow().jobs['policy-tests'], 'Proposed policy tests must remain separate from enforcement.');
});

test('prepared merge requirement targets only dev and the enforced policy job', () => {
    const ruleset = JSON.parse(fs.readFileSync(path.join(__dirname, '../workflow-security-dev-ruleset.json'), 'utf8'));
    assert.equal(ruleset.target, 'branch');
    assert.deepEqual(ruleset.conditions.ref_name, { include: ['refs/heads/dev'], exclude: [] });
    assert.deepEqual(ruleset.bypass_actors, []);
    assert.equal(ruleset.rules.length, 1);
    assert.equal(ruleset.rules[0].type, 'required_status_checks');
    assert.deepEqual(ruleset.rules[0].parameters.required_status_checks, [
        { context: workflow().jobs.policy.name, integration_id: 15368 },
    ]);
});

test('actual gate shell steps reject bad candidate workflows despite tampered candidate code and dependencies', (t) => {
    const state = fixture(t, 'actions/checkout@main');
    const result = runPolicySteps(state);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /CI-02/);
    assert.equal(fs.existsSync(state.candidateMarker), false, 'Candidate code must be scanned as data, never executed by the gate.');
    const installs = fs.readFileSync(state.npmLog, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(installs.length, 1);
    assert.equal(installs[0].directory, state.trustedToolchain);
});

test('actual gate shell steps accept valid candidate workflows without executing proposed code', (t) => {
    const state = fixture(t, 'actions/checkout@' + 'a'.repeat(40));
    const result = runPolicySteps(state);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Workflow security audit passed/);
    assert.equal(fs.existsSync(state.candidateMarker), false);
});

test('trusted policy installation fails closed for a missing lockfile without installing candidate dependencies', (t) => {
    const state = fixture(t, 'actions/checkout@' + 'a'.repeat(40));
    fs.rmSync(path.join(state.trustedToolchain, 'package-lock.json'));
    const result = runPolicySteps(state);
    assert.equal(result.status, 1, result.output);
    assert.equal(fs.existsSync(state.npmLog), false);
    assert.equal(fs.existsSync(state.candidateMarker), false);
});
