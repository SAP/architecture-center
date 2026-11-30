const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const YAML = require(path.join(__dirname, '../workflows/workflow-security/node_modules/yaml'));
const { MAX_ARTIFACT_BYTES, MAX_JOB_LOG_BYTES, readBoundedReport, boundedResponseText, fetchJobLog, resolveGrammarJob, grammarFindings } = require('./pr-check-reporting');

const readWorkflow = (name) => YAML.parse(fs.readFileSync(path.join(__dirname, '../workflows/' + name), 'utf8'));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const advisory = 'GHSA-aaaa-bbbb-cccc';
const audit = (severity = 'high') => ({ auditReportVersion: 2, vulnerabilities: {
    package: { severity, via: [{ severity, url: 'https://github.com/advisories/' + advisory }] },
} });

function directory(t) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trusted-reporting-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const write = (name, content) => {
        const target = path.join(root, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
        return target;
    };
    return { root, write };
}

test('audit execution and candidate tests are read-only while publishing stays separate', () => {
    const definition = readWorkflow('security-audit.yml');
    for (const name of ['audit-scripts', 'audit-isolated-toolchains', 'audit-policy-tests']) {
        assert.deepEqual(definition.jobs[name].permissions, { contents: 'read' });
        assert.ok(!definition.jobs[name].steps.some((step) => step.uses?.startsWith('github/codeql-action/upload-sarif')));
    }
    const publish = definition.jobs['publish-npm-audit'];
    assert.equal(publish.permissions['security-events'], 'write');
    assert.deepEqual(publish.needs, ['audit-scripts', 'audit-isolated-toolchains']);
    const checkout = publish.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with.path, 'policy');
    assert.equal(checkout.with.ref, '$' + '{{ github.event.pull_request.base.sha || github.sha }}');
    assert.equal(checkout.with['persist-credentials'], false);
    assert.ok(!publish.steps.some((step) => step.run?.includes('npm ci') || step.run?.includes('candidate/')));
    const download = publish.steps.find((step) => step.uses?.startsWith('actions/download-artifact@'));
    assert.equal(download.with.name, undefined);
    assert.equal(download.with['artifact-ids'], '$' + '{{ steps.resolve.outputs.artifact_id }}');
});

test('publisher preserves baseline audit categories and keeps toolchains distinct', () => {
    const publish = readWorkflow('security-audit.yml').jobs['publish-npm-audit'];
    const upload = publish.steps.find((step) => step.uses?.startsWith('github/codeql-action/upload-sarif@'));
    const expression = upload.with.category;
    assert.ok(expression.startsWith('$' + '{{') && expression.endsWith('}}'));
    const resolveCategory = new Function('matrix', 'format', 'return (' + expression.slice(3, -2) + ');');
    const categories = publish.strategy.matrix.toolchain.map((toolchain) => resolveCategory(
        { toolchain }, (template, value) => template.replace('{0}', value),
    ));
    assert.deepEqual(categories, ['npm-audit', 'npm-audit-wrangler', 'npm-audit-cspell', 'npm-audit-workflow-security']);
    assert.equal(new Set(categories).size, categories.length, 'Each audited lockfile must retain its own report category.');
});

test('publisher refuses fork PRs and unreviewed manual branches', () => {
    const expression = readWorkflow('security-audit.yml').jobs['publish-npm-audit'].if.slice(3, -2);
    const allowed = new Function('github', 'always', 'return (' + expression + ');');
    const context = (event, headRepo = 'SAP/architecture-center', ref = 'refs/heads/dev') => ({
        event_name: event, ref, repository: 'SAP/architecture-center',
        event: { pull_request: { head: { repo: { full_name: headRepo } } } },
    });
    assert.equal(allowed(context('pull_request'), () => true), true);
    assert.equal(allowed(context('pull_request', 'contributor/fork'), () => true), false);
    assert.equal(allowed(context('workflow_dispatch', undefined, 'refs/heads/feature'), () => true), false);
    assert.equal(allowed(context('workflow_dispatch'), () => true), true);
    assert.equal(allowed(context('schedule'), () => true), true);
});

test('publisher attributes SARIF to the run merge commit while retaining the trusted base checkout', (t) => {
    const definition = readWorkflow('security-audit.yml').jobs['publish-npm-audit'];
    const upload = definition.steps.find((step) => step.uses?.startsWith('github/codeql-action/upload-sarif@'));
    assert.equal(upload.with.sha, '$' + '{{ github.sha }}');
    assert.equal(upload.with.ref, '$' + '{{ github.ref }}');
    // The only checkout is trusted base policy under policy/, leaving the
    // uploader's root without candidate source or its Git metadata.
    const checkouts = definition.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkouts.length, 1);
    assert.equal(checkouts[0].with.path, 'policy');

    const data = directory(t);
    const policy = path.join(data.root, 'policy');
    data.write('policy/trusted-policy.txt', 'Trusted base policy bytes.');
    const gitEnv = {
        ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    };
    const git = (args, cwd = policy) => spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8', timeout: 10000 });
    const checkedGit = (args) => {
        const result = git(args);
        assert.equal(result.status, 0, result.stderr);
        return result.stdout.trim();
    };
    checkedGit(['init', '--quiet', '--template=']);
    checkedGit(['add', 'trusted-policy.txt']);
    checkedGit(['-c', 'commit.gpgsign=false', 'commit', '--quiet', '--no-verify', '-m', 'Trusted base']);
    const baseSha = checkedGit(['rev-parse', 'HEAD']);
    const tree = checkedGit(['rev-parse', 'HEAD^{tree}']);
    const headSha = checkedGit(['commit-tree', tree, '-p', baseSha, '-m', 'PR head']);
    const runSha = checkedGit(['commit-tree', tree, '-p', baseSha, '-p', headSha, '-m', 'PR merge']);
    assert.equal(checkedGit(['show', '-s', '--format=%P', runSha]).split(' ').length, 2);

    // Contract of codeql-action@5595ccaf... src/git-utils.ts getCommitOid:
    // git rev-parse HEAD wins; sha is used only when Git lookup fails. Real
    // Git repositories reproduce the rejected base-SHA/PR-merge-ref pairing.
    const uploadCommitOid = (checkoutPath) => {
        const result = git(['rev-parse', 'HEAD'], checkoutPath);
        return result.status === 0 ? result.stdout.trim() : runSha;
    };
    assert.equal(uploadCommitOid(policy), baseSha, 'The trusted checkout would override the explicit run SHA.');
    const analysisRoot = upload.with.checkout_path.replace('$' + '{{ github.workspace }}', data.root);
    assert.equal(uploadCommitOid(analysisRoot), runSha, 'A PR merge ref must be paired with its merge SHA.');
    assert.equal(checkedGit(['rev-parse', 'HEAD']), baseSha, 'Reporting must not change or check out the candidate revision.');
    assert.equal(fs.readFileSync(path.join(policy, 'trusted-policy.txt'), 'utf8'), 'Trusted base policy bytes.');
});

test('actual audit command rejects a new advisory despite tampered candidate policy and allowlist', (t) => {
    const data = directory(t);
    const marker = path.join(data.root, 'candidate-executed');
    data.write('candidate/.github/scripts/check-npm-audit.js', 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "executed");');
    data.write('candidate/.github/npm-audit-allowlist.json', { advisories: { [advisory]: { expires: '2099-01-01', reason: 'Candidate waiver' } } });
    const manifest = { name: 'fixture-root', version: '1.0.0', private: true, dependencies: {} };
    const lockfile = { name: manifest.name, version: manifest.version, lockfileVersion: 3, packages: { '': manifest } };
    data.write('candidate/package.json', manifest);
    data.write('candidate/package-lock.json', lockfile);
    data.write('candidate/.npmrc', 'registry=https://attacker.invalid\naudit=false\n');
    data.write('policy/.github/scripts/check-npm-audit.js', fs.readFileSync(path.join(__dirname, 'check-npm-audit.js'), 'utf8'));
    data.write('policy/.github/npm-audit-allowlist.json', { advisories: {} });
    const calls = path.join(data.root, 'npm-calls.json');
    const runnerTemp = path.join(data.root, 'runner-temp');
    fs.mkdirSync(runnerTemp);
    const npm = data.write('bin/npm', '#!' + process.execPath + '\n'
        + 'const fs = require("node:fs"), path = require("node:path");\n'
        + 'const args = process.argv.slice(2), prefix = path.resolve(args[args.indexOf("--prefix") + 1]);\n'
        + 'fs.writeFileSync(process.env.AUDIT_CALLS, JSON.stringify({ args, prefix, files: fs.readdirSync(prefix).sort(), manifest: JSON.parse(fs.readFileSync(path.join(prefix, "package.json"), "utf8")), lockfile: JSON.parse(fs.readFileSync(path.join(prefix, "package-lock.json"), "utf8")), hasNpmrc: fs.existsSync(path.join(prefix, ".npmrc")) }));\n'
        + 'process.stdout.write(' + JSON.stringify(JSON.stringify(audit())) + ');process.exit(1);');
    fs.chmodSync(npm, 0o755);
    const command = readWorkflow('security-audit.yml').jobs['audit-scripts'].steps.find((step) => step.name === 'Run and enforce npm audit').run;
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', command], {
        cwd: path.join(data.root, 'candidate'), encoding: 'utf8', timeout: 10000,
        env: { ...process.env, GITHUB_WORKSPACE: data.root, RUNNER_TEMP: runnerTemp, AUDIT_CALLS: calls, PATH: path.join(data.root, 'bin') + path.delimiter + process.env.PATH },
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes(advisory));
    assert.equal(fs.existsSync(marker), false);
    assert.ok(fs.existsSync(path.join(data.root, 'candidate/npm-audit.sarif')));
    const observed = JSON.parse(fs.readFileSync(calls, 'utf8'));
    assert.deepEqual(observed.args, ['audit', '--prefix', observed.prefix, '--userconfig=/dev/null', '--registry=https://registry.npmjs.org', '--json']);
    assert.ok(path.relative(path.join(data.root, 'candidate'), observed.prefix).startsWith('..'));
    assert.ok(observed.prefix.startsWith(path.join(runnerTemp, 'npm-audit-root.')));
    assert.deepEqual(observed.files, ['package-lock.json', 'package.json']);
    assert.deepEqual(observed.manifest, manifest);
    assert.deepEqual(observed.lockfile, lockfile);
    assert.equal(observed.hasNpmrc, false);
    assert.equal(fs.existsSync(observed.prefix), false);
});

async function publisher(t, input, toolchain = 'root', extraFiles = false) {
    const data = directory(t);
    data.write('audit-report/npm-audit.json', input);
    if (extraFiles) data.write('audit-report/extra.js', 'throw new Error("must not execute");');
    const marker = path.join(data.root, 'candidate-executed');
    data.write('candidate/.github/scripts/check-npm-audit.js', 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "executed");');
    data.write('policy/.github/scripts/check-npm-audit.js', fs.readFileSync(path.join(__dirname, 'check-npm-audit.js'), 'utf8'));
    const script = readWorkflow('security-audit.yml').jobs['publish-npm-audit'].steps.find((step) => step.name === 'Validate data and generate SARIF with trusted code').with.script;
    const execute = new AsyncFunction('github', 'context', 'core', 'require', 'process', script);
    return { data, marker, run: () => execute({}, {}, {}, require, { env: { GITHUB_WORKSPACE: data.root, TOOLCHAIN: toolchain } }) };
}

test('publisher generates SARIF from raw JSON using trusted code and a controlled lockfile path', async (t) => {
    const state = await publisher(t, audit(), 'cspell');
    await state.run();
    const sarif = JSON.parse(fs.readFileSync(path.join(state.data.root, 'npm-audit.sarif'), 'utf8'));
    assert.equal(sarif.runs[0].results[0].level, 'error');
    assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, '.github/workflows/cspell/package-lock.json');
    assert.equal(fs.existsSync(state.marker), false);
});

test('publisher rejects malformed JSON, report errors, unexpected files, and arbitrary toolchains', async (t) => {
    for (const [input, toolchain, extra] of [['{', 'root', false], [{ error: { detail: 'registry failed' } }, 'root', false], [audit(), 'root', true], [audit(), '../escape', false]]) {
        const state = await publisher(t, input, toolchain, extra);
        await assert.rejects(state.run);
        assert.equal(fs.existsSync(path.join(state.data.root, 'npm-audit.sarif')), false);
        assert.equal(fs.existsSync(state.marker), false);
    }
});

test('publisher rejects oversized reports and linked files or directories before parsing', async (t) => {
    const oversized = await publisher(t, '{}');
    fs.truncateSync(path.join(oversized.data.root, 'audit-report/npm-audit.json'), 8 * 1024 * 1024 + 1);
    await assert.rejects(oversized.run, /oversized/);
    const linked = await publisher(t, '{}');
    const target = linked.data.write('outside.json', audit());
    fs.rmSync(path.join(linked.data.root, 'audit-report/npm-audit.json'));
    fs.symlinkSync(target, path.join(linked.data.root, 'audit-report/npm-audit.json'));
    await assert.rejects(linked.run, /Invalid/);
    const hardlinked = await publisher(t, audit());
    fs.linkSync(path.join(hardlinked.data.root, 'audit-report/npm-audit.json'), path.join(hardlinked.data.root, 'other.json'));
    await assert.rejects(hardlinked.run, /Invalid/);
    const directoryLinked = await publisher(t, audit());
    const outside = directoryLinked.data.write('other-directory/npm-audit.json', audit());
    fs.rmSync(path.join(directoryLinked.data.root, 'audit-report'), { recursive: true });
    fs.symlinkSync(path.dirname(outside), path.join(directoryLinked.data.root, 'audit-report'));
    await assert.rejects(directoryLinked.run, /directory/);
});

test('artifact resolution selects only this run and attempt and rejects ambiguous/oversized data', async () => {
    const script = readWorkflow('security-audit.yml').jobs['publish-npm-audit'].steps.find((step) => step.id === 'resolve').with.script;
    const execute = new AsyncFunction('github', 'context', 'core', 'process', script);
    const outputs = {};
    const context = { repo: { owner: 'SAP', repo: 'architecture-center' } };
    const env = { TOOLCHAIN: 'root', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' };
    const selected = { id: 456, name: 'npm-audit-root-123-2', size_in_bytes: 100, expired: false };
    const core = { setOutput: (name, value) => { outputs[name] = value; }, warning: () => {} };
    const api = (artifacts) => ({ rest: { actions: { listWorkflowRunArtifacts: () => {} } }, paginate: async (_, args) => { assert.equal(args.run_id, 123); return artifacts; } });
    await execute(api([{ ...selected, id: 111, name: 'npm-audit-root-123-1' }, selected]), context, core, { env });
    assert.equal(outputs.artifact_id, '456');
    await assert.rejects(() => execute(api([selected, { ...selected, id: 789 }]), context, core, { env }), /ambiguous/);
    await assert.rejects(() => execute(api([{ ...selected, size_in_bytes: 8 * 1024 * 1024 + 1 }]), context, core, { env }), /size/);
});

test('grammar execution stays read-only and leaves infrastructure failures visible', () => {
    const definition = readWorkflow('check-grammar.yml');
    assert.deepEqual(definition.jobs['check-grammar'].permissions, { contents: 'read' });
    assert.ok(!definition.jobs['check-grammar'].steps.some((step) => step.uses?.startsWith('./')));
    const tool = definition.jobs['check-grammar'].steps.find((step) => step.uses?.startsWith('reviewdog/action-languagetool@'));
    assert.equal(tool.with.reporter, 'local');
    assert.equal(tool.with.github_token, '');
    assert.notEqual(tool['continue-on-error'], true);
    assert.notEqual(definition.jobs['check-grammar']['continue-on-error'], true);
    assert.equal(tool.with.fail_on_error, undefined, 'Proofreading findings remain advisory.');
    assert.equal(tool.with.fail_level, undefined, 'Infrastructure failure visibility must not turn findings into a merge gate.');
    const reporting = readWorkflow('check-pr-comment.yml');
    assert.ok(reporting.on.workflow_run.workflows.includes('Check Grammar'));
    const trusted = reporting.jobs.comment.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(trusted.with.ref, '$' + '{{ github.event.repository.default_branch }}');
    assert.equal(trusted.with['persist-credentials'], false);
});

test('grammar diagnostics retain only changed lines, bound the output, and preserve messages as data', () => {
    const files = [{ filename: 'docs/example.md', status: 'modified', patch: '@@ -1,2 +1,2 @@\n unchanged\n-old\n+new' }];
    const log = '2026-11-30T08:00:00.123Z docs/example.md:1:1: unchanged diagnostic\n'
        + '2026-11-30T08:00:00.123Z docs/example.md:2:3: <img src=x onerror=evil()> (RULE)\n'
        + 'docs/other.md:2:1: not changed\n';
    const result = grammarFindings(log, files);
    assert.equal(result.total, 1);
    assert.deepEqual(result.findings[0], { path: 'docs/example.md', line: 2, column: 3, message: '<img src=x onerror=evil()> (RULE)' });
    const withoutPatch = grammarFindings('docs/example.md:99:1: useful advice', [{ filename: 'docs/example.md', status: 'modified' }]);
    assert.equal(withoutPatch.total, 1, 'Large omitted API patches retain page-level advice.');
    assert.throws(() => grammarFindings('x'.repeat(MAX_JOB_LOG_BYTES + 1), files), /oversized/);
});

test('grammar diagnostics retain added plus-prefixed lines and ignore headers outside hunks', () => {
    const patch = [
        'diff --git a/docs/example.md b/docs/example.md',
        '--- a/docs/example.md', '+++ b/docs/example.md',
        '@@ -0,0 +1,3 @@', '+++New prose', '+Normal prose', '+++ b/content.md',
        '+++ b/header-after-hunk.md',
    ].join('\n');
    const log = [1, 2, 3, 4].map((line) => 'docs/example.md:' + line + ':1: Advice ' + line).join('\n');
    const report = grammarFindings(log, [{ filename: 'docs/example.md', status: 'added', patch }]);
    assert.deepEqual(report.findings.map((finding) => finding.line), [1, 2, 3]);
});

test('grammar changed lines preserve plus text across context, deletions, and later hunks', () => {
    const patch = [
        '@@ -5,3 +5,3 @@', ' Context', '---Old prose', '+++New prose', ' Context',
        '@@ -20 +20,0 @@', '---Removed prose', '+++ b/header.md',
        '@@ -30 +30 @@', '-Old prose', '+++Last prose',
    ].join('\n');
    const log = [5, 6, 7, 20, 30].map((line) => 'docs/example.md:' + line + ':1: Advice ' + line).join('\n');
    const report = grammarFindings(log, [{ filename: 'docs/example.md', status: 'modified', patch }]);
    assert.deepEqual(report.findings.map((finding) => finding.line), [6, 30]);
});

test('bounded artifact previews reject links, path escapes, and oversized files', (t) => {
    const data = directory(t);
    const file = data.write('reports/out.md', 'abcdef');
    assert.equal(readBoundedReport(file, 3, data.root), 'abc');
    fs.truncateSync(file, MAX_ARTIFACT_BYTES + 1);
    assert.throws(() => readBoundedReport(file, 3, data.root), /size limit/);
    const linked = path.join(data.root, 'reports/link.md');
    fs.symlinkSync(file, linked);
    assert.throws(() => readBoundedReport(linked, 3, data.root), /symbolic/);
    assert.throws(() => readBoundedReport(path.join(data.root, '../outside.md'), 3, data.root), /workspace/);
    const small = data.write('reports/small.md', 'safe');
    fs.linkSync(small, path.join(data.root, 'reports/hardlink.md'));
    assert.throws(() => readBoundedReport(small, 3, data.root), /regular file/);
});

test('grammar log downloads are bounded and never forward the GitHub token to signed storage', async () => {
    const calls = [];
    const fetcher = async (url, options) => {
        calls.push({ url: String(url), options });
        return calls.length === 1 ? new Response(null, { status: 302, headers: { location: 'https://logs.example.test/signed' } }) : new Response('docs/example.md:2:1: advice');
    };
    const log = await fetchJobLog({ owner: 'SAP', repo: 'architecture-center', jobId: 42, token: 'test-token', fetcher });
    assert.ok(log.includes('advice'));
    assert.equal(calls[0].options.headers.authorization, 'Bearer test-token');
    assert.equal(calls[1].options.headers, undefined);
    assert.equal(calls[1].options.redirect, 'error');
    await assert.rejects(() => boundedResponseText(new Response('text', { headers: { 'content-length': String(MAX_JOB_LOG_BYTES + 1) } })), /size limit/);
    await assert.rejects(() => fetchJobLog({ owner: 'SAP', repo: 'architecture-center', jobId: 42, token: 'test-token', fetcher: async () => new Response(null, { status: 302, headers: { location: 'http://untrusted.example' } }) }), /location/);
});

function grammarExecution({ runId = 10, jobId = 42, attempt = 1, startedAt = '2026-11-30T08:00:00Z', createdAt = startedAt, headRepo = 'SAP/architecture-center' } = {}) {
    const headSha = 'a'.repeat(40);
    const htmlUrl = 'https://github.com/SAP/architecture-center/actions/runs/' + runId + '/job/' + jobId;
    return {
        check: {
            id: jobId, name: 'Check Grammar', head_sha: headSha, status: 'completed', conclusion: 'success',
            details_url: htmlUrl, html_url: 'https://github.com/SAP/architecture-center/runs/' + jobId,
            check_suite: { id: 123 }, started_at: startedAt,
        },
        job: {
            id: jobId, name: 'Check Grammar', run_id: runId, run_attempt: attempt, head_sha: headSha,
            status: 'completed', conclusion: 'success', html_url: htmlUrl,
            check_run_url: 'https://api.github.com/repos/SAP/architecture-center/check-runs/' + jobId,
        },
        run: {
            id: runId, run_attempt: attempt, name: 'Check Grammar', event: 'pull_request', status: 'completed',
            head_sha: headSha, head_branch: 'feature', head_repository: { full_name: headRepo },
            check_suite_id: 123, created_at: createdAt,
        },
    };
}

async function runCommentPublisher(t, {
    stale = false, checkConclusion = 'success', jobConclusion = 'success',
    log = 'docs/example.md:1:1: <img src=x onerror=evil()> <!-- forged -->', logFailure = false,
    execution = grammarExecution(), otherChecks = [], checkMetadata = {}, jobMetadata = {}, runMetadata = {},
    jobFailure = false, runFailure = false, logCalls = [],
} = {}) {
    const data = directory(t);
    const sha = 'a'.repeat(40);
    const comments = [];
    const check = { ...execution.check, conclusion: checkConclusion, ...checkMetadata };
    const job = { ...execution.job, conclusion: jobConclusion, ...jobMetadata };
    const run = { ...execution.run, ...runMetadata };
    const expected = { head_branch: execution.run.head_branch, head_repository: execution.run.head_repository };
    const github = { rest: {
        pulls: { get: async () => ({ data: { head: { sha: stale ? 'b'.repeat(40) : sha, ref: 'feature', repo: { full_name: expected.head_repository.full_name } } } }), listFiles: () => {} },
        checks: { listForRef: () => {}, listAnnotations: () => {} },
        actions: {
            getJobForWorkflowRun: async (args) => {
                assert.deepEqual(args, { owner: 'SAP', repo: 'architecture-center', job_id: execution.job.id });
                if (jobFailure) throw new Error('Selected grammar job unavailable.');
                return { data: job };
            },
            getWorkflowRunAttempt: async (args) => {
                assert.deepEqual(args, { owner: 'SAP', repo: 'architecture-center', run_id: execution.run.id, attempt_number: execution.job.run_attempt });
                if (runFailure) throw new Error('Selected grammar run attempt unavailable.');
                return { data: run };
            },
        },
        issues: { listComments: () => {}, createComment: async (comment) => comments.push(comment), updateComment: async (comment) => comments.push(comment) },
    } };
    github.paginate = async (method) => {
        if (method === github.rest.checks.listForRef) return [...otherChecks, check];
        if (method === github.rest.pulls.listFiles) return [{ filename: 'docs/example.md', status: 'modified', patch: '@@ -1 +1 @@\n-old\n+new' }];
        if (method === github.rest.issues.listComments) return [];
        throw new Error('Unexpected API method.');
    };
    const safeRequire = (name) => {
        if (name === 'fs' || name === 'node:path') return require(name);
        assert.equal(name, path.join(data.root, 'trusted-reporting/.github/scripts/pr-check-reporting.js'));
        return { readBoundedReport, grammarFindings, resolveGrammarJob, fetchJobLog: async ({ jobId }) => {
            assert.equal(jobId, execution.job.id, 'Only the selected check job may supply grammar logs.');
            logCalls.push(jobId);
            if (logFailure) throw new Error('Grammar log unavailable.');
            return log;
        } };
    };
    const script = readWorkflow('check-pr-comment.yml').jobs.comment.steps.find((step) => step.name === 'Build and upsert comment').with.script;
    const execute = new AsyncFunction('github', 'context', 'core', 'require', 'process', script);
    await execute(github, { repo: { owner: 'SAP', repo: 'architecture-center' }, payload: { workflow_run: expected } },
        { getInput: () => 'test-token', warning: () => {}, info: () => {} }, safeRequire,
        { env: { GITHUB_WORKSPACE: data.root, PR: '1556', HEAD_SHA: sha } });
    return comments;
}

test('actual trusted comment script publishes escaped advisory grammar findings', async (t) => {
    const comments = await runCommentPublisher(t);
    assert.equal(comments.length, 1);
    assert.equal(comments[0].issue_number, 1556);
    assert.ok(comments[0].body.includes('Grammar findings are advisory.'));
    assert.ok(comments[0].body.includes('&lt;img'));
    assert.ok(!comments[0].body.includes('<img'));
    assert.ok(!comments[0].body.includes('<!-- forged -->'));
    assert.ok(comments[0].body.includes(String.fromCharCode(10) + '### Check Grammar' + String.fromCharCode(10)));
    assert.ok(Buffer.byteLength(comments[0].body) < 60000);
});

test('actual trusted comment script skips stale PR revisions before publishing', async (t) => {
    assert.deepEqual(await runCommentPublisher(t, { stale: true }), []);
});

test('actual trusted reporter states no suggestions only after successful grammar execution', async (t) => {
    const [comment] = await runCommentPublisher(t, { log: '' });
    assert.ok(comment.body.includes('No grammar suggestions were reported for the changed lines.'));
    assert.ok(comment.body.includes('All content checks that ran are clean.'));
});

for (const [checkConclusion, jobConclusion] of [
    ['failure', 'failure'], ['cancelled', 'cancelled'], ['timed_out', 'timed_out'],
]) {
    test('actual trusted reporter does not mark grammar ' + checkConclusion + '/' + jobConclusion + ' clean', async (t) => {
        const [comment] = await runCommentPublisher(t, {
            checkConclusion, jobConclusion, log: 'Error: LanguageTool server did not start.',
        });
        assert.ok(comment.body.includes('The grammar scan did not complete successfully; results are unavailable or partial.'));
        assert.ok(!comment.body.includes('No grammar suggestions were reported'));
        assert.ok(!comment.body.includes('All content checks that ran are clean'));
        assert.ok(comment.body.includes('Grammar findings are advisory.'));
        assert.ok(comment.body.includes('[Full grammar log]'));
    });
}

test('failed grammar execution keeps escaped partial suggestions without a clean summary', async (t) => {
    const [comment] = await runCommentPublisher(t, { checkConclusion: 'failure', jobConclusion: 'failure' });
    assert.ok(comment.body.includes('Partial grammar suggestions:'));
    assert.ok(comment.body.includes('&lt;img'));
    assert.ok(!comment.body.includes('<img'));
    assert.ok(!comment.body.includes('All content checks that ran are clean'));
});

test('unavailable grammar logs are reported as unavailable instead of clean', async (t) => {
    const [comment] = await runCommentPublisher(t, { logFailure: true });
    assert.ok(comment.body.includes('Grammar output is unavailable in the summary.'));
    assert.ok(comment.body.includes('Grammar output is incomplete or unavailable'));
    assert.ok(!comment.body.includes('No grammar suggestions were reported'));
    assert.ok(!comment.body.includes('All content checks that ran are clean'));
});

test('grammar reporting no longer selects workflow runs by creation time', () => {
    const workflow = readWorkflow('check-pr-comment.yml');
    const resolver = workflow.jobs.comment.steps.find((step) => step.id === 'resolve').with.script;
    assert.ok(!resolver.includes('grammar_run_id'));
    const publisher = workflow.jobs.comment.steps.find((step) => step.name === 'Build and upsert comment');
    assert.equal(publisher.env.GRAMMAR_RUN_ID, undefined);
    assert.ok(publisher.with.script.includes('resolveGrammarJob'));
    assert.ok(!publisher.with.script.includes('listJobsForWorkflowRun'));
});

test('actual reporter uses an older run rerun after a newer-created run', async (t) => {
    const selected = grammarExecution({ runId: 100, jobId: 1002, attempt: 2, createdAt: '2026-11-30T08:00:00Z', startedAt: '2026-11-30T10:00:00Z' });
    const laterCreated = grammarExecution({ runId: 200, jobId: 2001, createdAt: '2026-11-30T09:00:00Z', startedAt: '2026-11-30T09:00:00Z' });
    const logCalls = [];
    const [comment] = await runCommentPublisher(t, {
        execution: selected, otherChecks: [laterCreated.check], logCalls,
        log: 'docs/example.md:1:1: Advice from the selected retry',
    });
    assert.deepEqual(logCalls, [1002]);
    assert.ok(comment.body.includes('Advice from the selected retry'));
    assert.ok(comment.body.includes('/actions/runs/100/job/1002'));
    assert.ok(!comment.body.includes('/actions/runs/200/'));
});

test('actual reporter verifies the exact second attempt within the same run', async (t) => {
    const first = grammarExecution({ runId: 100, jobId: 1001 });
    const second = grammarExecution({ runId: 100, jobId: 1002, attempt: 2, startedAt: '2026-11-30T10:00:00Z' });
    const logCalls = [];
    const [comment] = await runCommentPublisher(t, { execution: second, otherChecks: [first.check], logCalls, log: '' });
    assert.deepEqual(logCalls, [1002]);
    assert.ok(comment.body.includes('No grammar suggestions were reported for the changed lines.'));
});

test('actual reporter keeps a selected failed retry partial instead of using an earlier success', async (t) => {
    const first = grammarExecution({ runId: 100, jobId: 1001 });
    const second = grammarExecution({ runId: 100, jobId: 1002, attempt: 2, startedAt: '2026-11-30T10:00:00Z' });
    const logCalls = [];
    const [comment] = await runCommentPublisher(t, {
        execution: second, otherChecks: [first.check], checkConclusion: 'failure', jobConclusion: 'failure', logCalls,
    });
    assert.deepEqual(logCalls, [1002]);
    assert.ok(comment.body.includes('Partial grammar suggestions:'));
    assert.ok(!comment.body.includes('All content checks that ran are clean'));
});

test('actual reporter accepts an exact fork run without changing the base-repository log endpoint', async (t) => {
    const logCalls = [];
    const [comment] = await runCommentPublisher(t, { execution: grammarExecution({ headRepo: 'contributor/fork' }), logCalls });
    assert.deepEqual(logCalls, [42]);
    assert.ok(comment.body.includes('Grammar findings are advisory.'));
    assert.ok(!comment.body.includes('output is unavailable'));
});

test('job/check correlation uses check_run_url rather than assuming their numeric IDs are identical', async (t) => {
    const logCalls = [];
    const [comment] = await runCommentPublisher(t, {
        checkMetadata: { id: 99 },
        jobMetadata: { check_run_url: 'https://api.github.com/repos/SAP/architecture-center/check-runs/99' }, logCalls,
    });
    assert.deepEqual(logCalls, [42]);
    assert.ok(!comment.body.includes('output is unavailable'));
});

for (const [name, options] of [
    ['foreign repository URL', { checkMetadata: { details_url: 'https://github.com/other/repository/actions/runs/10/job/42' } }],
    ['non-GitHub URL', { checkMetadata: { details_url: 'https://attacker.invalid/SAP/architecture-center/actions/runs/10/job/42' } }],
    ['missing exact job URL', { checkMetadata: { details_url: undefined } }],
    ['foreign check head', { checkMetadata: { head_sha: 'b'.repeat(40) } }],
    ['foreign job head', { jobMetadata: { head_sha: 'b'.repeat(40) } }],
    ['different job/check identity', { jobMetadata: { check_run_url: 'https://api.github.com/repos/SAP/architecture-center/check-runs/999' } }],
    ['different job run', { jobMetadata: { run_id: 999 } }],
    ['invalid job attempt', { jobMetadata: { run_attempt: 0 } }],
    ['incomplete job', { jobMetadata: { status: 'in_progress' } }],
    ['different run attempt', { runMetadata: { run_attempt: 2 } }],
    ['different check suite', { runMetadata: { check_suite_id: 999 } }],
    ['foreign run head', { runMetadata: { head_sha: 'b'.repeat(40) } }],
    ['foreign head branch', { runMetadata: { head_branch: 'other-branch' } }],
    ['foreign head repository', { runMetadata: { head_repository: { full_name: 'attacker/fork' } } }],
    ['non-PR execution', { runMetadata: { event: 'push' } }],
    ['incomplete run attempt', { runMetadata: { status: 'in_progress' } }],
    ['check/job conclusion mismatch', { checkConclusion: 'success', jobConclusion: 'failure' }],
    ['job/check conclusion mismatch', { checkConclusion: 'failure', jobConclusion: 'success' }],
    ['missing job conclusion', { jobConclusion: null }],
    ['unavailable exact job', { jobFailure: true }],
    ['unavailable exact run attempt', { runFailure: true }],
]) {
    test('actual reporter refuses ' + name + ' without fetching substitute logs', async (t) => {
        const logCalls = [];
        const [comment] = await runCommentPublisher(t, { ...options, logCalls });
        assert.deepEqual(logCalls, []);
        assert.ok(comment.body.includes('Grammar output is unavailable in the summary.'));
        assert.ok(comment.body.includes('Grammar output is incomplete or unavailable'));
        assert.ok(comment.body.includes('[check run]'));
        assert.ok(!comment.body.includes('No grammar suggestions were reported'));
        assert.ok(!comment.body.includes('All content checks that ran are clean'));
    });
}
