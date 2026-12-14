const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { auditWorkflow } = require('./check-workflow-security');

const SHA = 'a'.repeat(40);
const expr = (body) => '$' + '{{ ' + body + ' }}';
const workflow = (steps, extra = {}) => JSON.stringify({
    on: 'pull_request', permissions: {},
    jobs: { check: { 'runs-on': 'ubuntu-24.04', 'timeout-minutes': 5, steps } },
    ...extra,
});
const ruleNames = (source) => auditWorkflow(source).map(({ rule }) => rule);

function fixture(t, filename = 'security-audit.yml', candidate = false) {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-patterns-'));
    t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
    const root = candidate ? path.join(workspace, 'candidate') : workspace;
    const directory = path.join(root, '.github/workflows');
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, filename);
    const write = (source) => fs.writeFileSync(file, source);
    const run = (annotations = false, extraEnv = {}) => spawnSync(process.execPath,
        [path.join(__dirname, 'check-workflow-security.js'), root], {
            encoding: 'utf8',
            env: { ...process.env, GITHUB_ACTIONS: String(annotations), GITHUB_WORKSPACE: workspace, WORKFLOW_SECURITY_DISPLAY_ROOT: '', ...extraEnv },
        });
    return { root, workspace, file, write, run };
}

test('rejects named scalar and block run steps with direct untrusted expressions', () => {
    for (const expression of [
        expr('github.event.issue.body'),
        expr('GITHUB.EVENT.ISSUE.BODY'),
        expr("github['event']['pull_request'].title"),
        expr('github.event.workflow_run.head_branch'),
        expr('github.event.pages[0].page_name'),
        expr('github.event.release.body'),
        expr('github.event.release.name'),
        expr('github.head_ref'),
        expr('github.actor'),
        expr('toJSON(github.event)'),
    ]) {
        for (const run of [expression, 'echo "' + expression + '"']) {
            assert.deepEqual(ruleNames(workflow([{ name: 'Named step', run }])), ['WF-SCRIPT-INJECTION']);
        }
    }
});

test('does not scan safe env assignments, comments, or arbitrary action metadata as code', () => {
    const source = workflow([
        { name: 'Safe shell', env: { TITLE: expr('github.event.pull_request.title') }, run: 'printf "%s\\n" "$TITLE"' },
        { uses: 'org/action@' + SHA, with: { script: expr('github.event.issue.body') } },
    ]);
    assert.deepEqual(ruleNames(source), []);
    const commentOnly = [
        '# run: ' + expr('github.event.issue.body'),
        'on: pull_request', 'permissions: {}', 'jobs:', '  check:',
        '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:',
        '      - run: echo safe',
    ].join('\n');
    assert.deepEqual(ruleNames(commentOnly), []);
});

test('quoted closing braces and escaped apostrophes cannot hide untrusted context accesses', () => {
    for (const body of [
        "format('}}{0}', github.event.issue.body)",
        "format('escaped apostrophe '' and }}{0}', github['event']['issue'].body)",
        "format('}}{0}', GITHUB [ 'EVENT' ] [ 'PULL_REQUEST' ].title)",
    ]) {
        const expression = expr(body);
        assert.deepEqual(ruleNames(workflow([{ run: 'echo ' + expression }])), ['WF-SCRIPT-INJECTION'], body);
        assert.deepEqual(ruleNames(workflow([{ uses: 'actions/github-script@' + SHA, with: { script: 'console.log(' + expression + ');' } }])), ['WF-SCRIPT-INJECTION'], body);
    }
});

test('recognizes complete event objects, function arguments, filters, and unknown event fields', () => {
    for (const body of [
        'toJSON(github.event.issue)',
        "format('{0}', github.event.issue)",
        "join(github.event.*.body, '')",
        'github.event.*.title',
        "toJSON(github['event']['pages'])",
        'toJSON(github.event.release)',
        'github.event.future_event.user_text',
        'toJSON(github)',
        "github[format('{0}', 'event')].issue.body",
    ]) {
        assert.deepEqual(ruleNames(workflow([{ run: 'echo ' + expr(body) }])), ['WF-SCRIPT-INJECTION'], body);
    }
});

test('context-looking string literals stay data while static bracket access is inspected', () => {
    for (const body of [
        "format('github.event.issue.body')",
        "format('github[''event''][''issue''].body')",
        "contains('github.event', 'issue.body')",
        "format('}}{0}', github['sha'])",
        "format('secrets[''PRIVATE_VALUE'']')",
    ]) {
        const warnings = [];
        assert.deepEqual(auditWorkflow(workflow([{ run: 'echo ' + expr(body) }]), undefined, { onWarning: (warning) => warnings.push(warning) }), [], body);
        assert.deepEqual(warnings, [], body);
    }
    assert.deepEqual(ruleNames(workflow([{ run: 'echo ' + expr("github['event']['issue']['body']") }])), ['WF-SCRIPT-INJECTION']);
});

test('secret expressions after quoted braces remain advisory without exposing names', () => {
    for (const body of ["format('}}{0}', secrets['PRIVATE_VALUE'])", 'toJSON(secrets)']) {
        const warnings = [];
        assert.deepEqual(auditWorkflow(workflow([{ run: 'echo ' + expr(body) }]), undefined, { onWarning: (warning) => warnings.push(warning) }), []);
        assert.deepEqual(warnings.map(({ rule }) => rule), ['WF-SECRET-INTERPOLATION']);
        assert.ok(warnings.every((warning) => !warning.message.includes('PRIVATE_VALUE')));
    }
});

test('checks github-script executable inputs without flagging context-based metadata access', () => {
    const action = 'actions/github-script@' + SHA;
    assert.deepEqual(ruleNames(workflow([{ uses: action, with: { script: 'const title = "' + expr('github.event.pull_request.title') + '";' } }])), ['WF-SCRIPT-INJECTION']);
    assert.deepEqual(ruleNames(workflow([{ uses: action, with: { script: 'const title = context.payload.pull_request.title;' } }])), []);
});

test('checks executable code in local composites without requiring workflow-only metadata', () => {
    const source = JSON.stringify({ runs: { using: 'composite', steps: [{ shell: 'bash', run: expr('github.event.issue.body') }] } });
    const warnings = [];
    assert.deepEqual(auditWorkflow(source, undefined, { onWarning: (warning) => warnings.push(warning) }).map(({ rule }) => rule), ['WF-SCRIPT-INJECTION']);
    assert.deepEqual(warnings, []);
});

test('rejects top-level and job-level blanket grants while accepting explicit permissions', () => {
    for (const permissions of ['read-all', 'write-all']) {
        assert.deepEqual(ruleNames(workflow([{ run: 'echo safe' }], { permissions })), ['WF-BLANKET-PERMISSIONS']);
        const source = JSON.parse(workflow([{ run: 'echo safe' }]));
        source.jobs.check.permissions = permissions;
        assert.deepEqual(ruleNames(JSON.stringify(source)), ['WF-BLANKET-PERMISSIONS']);
    }
    assert.deepEqual(ruleNames(workflow([{ run: 'echo safe' }], { permissions: { contents: 'read' } })), []);
});

test('reports advisory patterns through onWarning without blocking', () => {
    const source = {
        on: 'pull_request',
        jobs: {
            check: { 'runs-on': 'ubuntu-24.04', permissions: { 'id-token': 'write' },
                'continue-on-error': true,
                steps: [{ 'continue-on-error': true, run: 'echo "' + expr("secrets['PRIVATE_VALUE']") + '"' }] },
            reusable: { uses: 'org/repo/.github/workflows/check.yml@' + SHA, secrets: 'inherit' },
        },
    };
    const warnings = [];
    assert.deepEqual(auditWorkflow(JSON.stringify(source), undefined, { onWarning: (warning) => warnings.push(warning) }), []);
    assert.deepEqual(warnings.map(({ rule }) => rule).sort(), [
        'WF-CONTINUE-ON-ERROR', 'WF-CONTINUE-ON-ERROR', 'WF-MISSING-PERMISSIONS',
        'WF-MISSING-TIMEOUT', 'WF-OIDC-PERMISSION', 'WF-SECRET-INTERPOLATION', 'WF-SECRETS-INHERIT',
    ].sort());
    assert.ok(warnings.every((warning) => warning.severity === 'warning' && warning.line > 0 && warning.column > 0));
    assert.ok(warnings.every((warning) => !warning.message.includes('PRIVATE_VALUE')));
});

test('points to the offending source expression inside a multiline run scalar', () => {
    const lines = [
        'on: pull_request', 'permissions: {}', 'jobs:', '  check:',
        '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:',
        '      - name: Named step', '        run: |', '          echo safe',
        '          echo "' + expr('github.event.issue.body') + '"',
    ];
    const finding = auditWorkflow(lines.join('\n'))[0];
    assert.equal(finding.rule, 'WF-SCRIPT-INJECTION');
    assert.equal(finding.location, 'jobs.check.steps[0].run');
    assert.equal(finding.line, 11);
    assert.equal(finding.column, lines[10].indexOf('$') + 1);
});

test('locates mutable action references and inherited alias/merge values at their source', () => {
    const lines = [
        'on: pull_request', 'permissions: {}', 'jobs:', '  check:',
        '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:',
        '      - &shared', '        uses: org/action@main',
        '      - <<: *shared',
    ];
    const findings = auditWorkflow(lines.join('\n'));
    assert.equal(findings.length, 2);
    assert.ok(findings.every((finding) => finding.rule === 'CI-02' && finding.line === 9 && finding.column === lines[8].indexOf('org/action') + 1));
    assert.notEqual(findings[0].location, findings[1].location);
});

test('locates an unsafe expression after a safe expression containing quoted braces', () => {
    const lines = [
        'on: pull_request', 'permissions: {}', 'jobs:', '  check:',
        '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:',
        '      - name: Multiple expressions', '        run: |', '          echo safe',
        '          echo ' + expr("format('}}')") + ' ' + expr("format('}}{0}', github['event']['issue'].body)"),
    ];
    const finding = auditWorkflow(lines.join('\n'))[0];
    assert.equal(finding.rule, 'WF-SCRIPT-INJECTION');
    assert.equal(finding.line, 11);
    assert.equal(finding.column, lines[10].lastIndexOf('$') + 1);
});

test('CLI scans its own workflow and keeps advisory output nonblocking', (t) => {
    const data = fixture(t);
    data.write(workflow([{ name: 'Named step', run: expr('github.event.issue.body') }]));
    let result = data.run();
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /security-audit[.]yml.*WF-SCRIPT-INJECTION/);
    assert.doesNotMatch(result.stdout, /::error/);
    data.write(JSON.stringify({ on: 'push', jobs: { check: { 'runs-on': 'ubuntu-24.04', steps: [{ run: 'echo safe' }] } } }));
    result = data.run(true);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /::warning file=/);
    assert.doesNotMatch(result.stdout, /::error/);
});

test('CLI emits escaped GitHub annotations and does not print script contents', (t) => {
    const data = fixture(t, 'security-audit,%\n::error::FORGED.yml');
    data.write(workflow([{ run: 'PRIVATE_SCRIPT_MARKER ' + expr('github.event.issue.body') }]));
    const result = data.run(true);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const annotation = result.stdout.split('\n').find((line) => line.startsWith('::error file='));
    assert.ok(annotation, result.stdout);
    assert.ok(annotation.includes('security-audit%2C%25%0A%3A%3Aerror%3A%3AFORGED.yml'), annotation);
    assert.ok(annotation.includes(',line=1,col='), annotation);
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_SCRIPT_MARKER/);
    assert.doesNotMatch(result.stdout + result.stderr, /\n::error::FORGED/);
});

test('GitHub annotation paths include the candidate checkout relative to the workspace', (t) => {
    const data = fixture(t, 'unsafe.yml', true);
    data.write(workflow([{ uses: 'org/action@main' }]));
    const result = data.run(true);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /::error file=candidate\/\.github\/workflows\/unsafe[.]yml,line=1,col=/);
});

test('annotation display root can be set to the scanned repository for PR-relative paths', (t) => {
    const data = fixture(t, 'unsafe.yml', true);
    data.write(workflow([{ uses: 'org/action@main' }]));
    const result = data.run(true, { WORKFLOW_SECURITY_DISPLAY_ROOT: data.root });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /::error file=\.github\/workflows\/unsafe[.]yml,line=1,col=/);
});

test('malformed YAML diagnostics give a position without reproducing source values', (t) => {
    const data = fixture(t);
    data.write('jobs: [\nPRIVATE_SCRIPT_MARKER\n');
    const result = data.run(true);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /::error file=.*line=\d+,col=\d+,title=WF-YAML-VALIDATION::/);
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_SCRIPT_MARKER/);
    assert.throws(() => auditWorkflow('on: push\non: issues\njobs: {}'), /unique/);
});
