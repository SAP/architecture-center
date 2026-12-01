const fs = require('node:fs');
const path = require('node:path');

const MAX_ARTIFACT_BYTES = 1024 * 1024;
const MAX_JOB_LOG_BYTES = 2 * 1024 * 1024;

// Artifacts are untrusted data. Check their size and type before reading any
// contents, and do not follow links to other files on the privileged runner.
function readBoundedReport(filename, previewBytes = 3000, root = process.env.GITHUB_WORKSPACE || process.cwd()) {
    if (!Number.isSafeInteger(previewBytes) || previewBytes < 0 || previewBytes > MAX_ARTIFACT_BYTES) throw new Error('Invalid report preview limit.');
    const absolute = path.resolve(filename);
    const relative = path.relative(path.resolve(root), absolute);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('Report path must stay within the workspace.');
    let component = path.resolve(root);
    for (const part of relative.split(path.sep)) {
        component = path.join(component, part);
        if (fs.lstatSync(component).isSymbolicLink()) throw new Error('Report paths must not contain symbolic links.');
    }
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_ARTIFACT_BYTES) {
        throw new Error('Report is not a regular file within the size limit.');
    }
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.nlink !== 1 || opened.size > MAX_ARTIFACT_BYTES || opened.ino !== stat.ino || opened.dev !== stat.dev) {
            throw new Error('Report file changed while being opened.');
        }
        const buffer = Buffer.alloc(Math.min(opened.size, previewBytes));
        const size = fs.readSync(fd, buffer, 0, buffer.length, 0);
        return buffer.subarray(0, size).toString('utf8').trim();
    } finally {
        fs.closeSync(fd);
    }
}

async function boundedResponseText(response, limit = MAX_JOB_LOG_BYTES) {
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > limit) {
        await response.body?.cancel();
        throw new Error('Grammar log exceeds the size limit.');
    }
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > limit) throw new Error('Grammar log exceeds the size limit.');
            chunks.push(Buffer.from(value));
        }
        return Buffer.concat(chunks, total).toString('utf8');
    } finally {
        await reader.cancel().catch(() => {});
    }
}

async function fetchJobLog({ owner, repo, jobId, token, fetcher = fetch }) {
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) ||
        !Number.isSafeInteger(jobId) || jobId <= 0 || typeof token !== 'string' || !token) {
        throw new Error('Invalid grammar log request.');
    }
    const signal = AbortSignal.timeout(30000);
    const url = 'https://api.github.com/repos/' + owner + '/' + repo + '/actions/jobs/' + jobId + '/logs';
    let response = await fetcher(url, {
        headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' },
        redirect: 'manual', signal,
    });
    if (response.status >= 300 && response.status < 400) {
        const destination = new URL(response.headers.get('location'));
        if (destination.protocol !== 'https:' || destination.username || destination.password) {
            throw new Error('Invalid grammar log download location.');
        }
        // The signed storage URL comes from the authenticated GitHub API.
        // Never send the GitHub token to storage or follow further redirects.
        response = await fetcher(destination, { redirect: 'error', signal });
    }
    if (!response.ok) throw new Error('Grammar log download failed (HTTP ' + response.status + ').');
    return boundedResponseText(response);
}

function matchesUrl(value, origin, pathname) {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return url.origin === origin && !url.username && !url.password && !url.search && !url.hash &&
            url.pathname.toLowerCase() === pathname.toLowerCase();
    } catch {
        return false;
    }
}

// A rerun keeps its workflow run's created_at but creates a new job/check.
// Resolve the selected check's exact job, then verify its original run attempt;
// never substitute another execution's logs just because its name/SHA match.
async function resolveGrammarJob({ github, owner, repo, check, headSha, headBranch, headRepo }) {
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) ||
        !/^[a-f0-9]{40}$/i.test(headSha) || typeof headBranch !== 'string' || !headBranch ||
        typeof headRepo !== 'string' || !headRepo || !Number.isSafeInteger(check?.id) || check.id <= 0 ||
        check.name !== 'Check Grammar' || check.status !== 'completed' || check.head_sha !== headSha ||
        !Number.isSafeInteger(check.check_suite?.id) || check.check_suite.id <= 0) {
        throw new Error('Invalid selected grammar check.');
    }
    let reference;
    try {
        reference = new URL(check.details_url);
    } catch {
        throw new Error('Selected grammar check has no exact job URL.');
    }
    const match = reference.pathname.match(/^\/[^/]+\/[^/]+\/actions\/runs\/([0-9]+)\/job\/([0-9]+)$/);
    const runId = Number(match?.[1]);
    const jobId = Number(match?.[2]);
    const jobPath = '/' + owner + '/' + repo + '/actions/runs/' + runId + '/job/' + jobId;
    if (!Number.isSafeInteger(runId) || runId <= 0 || !Number.isSafeInteger(jobId) || jobId <= 0 ||
        !matchesUrl(check.details_url, 'https://github.com', jobPath)) {
        throw new Error('Selected grammar check has no exact repository job URL.');
    }
    const job = (await github.rest.actions.getJobForWorkflowRun({ owner, repo, job_id: jobId })).data;
    if (job?.id !== jobId || job.run_id !== runId || job.head_sha !== headSha ||
        job.name !== 'Check Grammar' || job.status !== 'completed' || job.conclusion !== check.conclusion ||
        !Number.isSafeInteger(job.run_attempt) || job.run_attempt <= 0 ||
        !matchesUrl(job.check_run_url, 'https://api.github.com', '/repos/' + owner + '/' + repo + '/check-runs/' + check.id) ||
        !matchesUrl(job.html_url, 'https://github.com', jobPath)) {
        throw new Error('Grammar job does not match the selected check.');
    }
    const run = (await github.rest.actions.getWorkflowRunAttempt({
        owner, repo, run_id: runId, attempt_number: job.run_attempt,
    })).data;
    if (run?.id !== runId || run.run_attempt !== job.run_attempt || run.check_suite_id !== check.check_suite.id ||
        run.name !== 'Check Grammar' || run.event !== 'pull_request' || run.status !== 'completed' ||
        run.head_sha !== headSha || run.head_branch !== headBranch || run.head_repository?.full_name !== headRepo) {
        throw new Error('Grammar run attempt does not match the PR head and selected check.');
    }
    return job;
}

function changedLines(files) {
    const changed = new Map();
    for (const file of files) {
        if (typeof file.filename !== 'string' || !/^(docs|news)\//.test(file.filename) || !file.filename.endsWith('.md') || file.status === 'removed') continue;
        if (typeof file.patch !== 'string') {
            // GitHub omits very large patches. Retain advisory findings for the
            // changed page rather than silently discarding them.
            changed.set(file.filename, null);
            continue;
        }
        const added = new Set();
        let line = 0;
        let oldRemaining = 0;
        let newRemaining = 0;
        for (const text of file.patch.split('\n')) {
            const hunk = text.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
            if (hunk) {
                line = Number(hunk[2]);
                oldRemaining = Number(hunk[1] ?? 1);
                newRemaining = Number(hunk[3] ?? 1);
            }
            else if (oldRemaining > 0 || newRemaining > 0) {
                // Within a hunk every '+' row is an addition, including a
                // Markdown line beginning with '++'. File headers are outside
                // the hunk counts and must not be interpreted as changed text.
                if (text.startsWith('+') && newRemaining > 0) {
                    added.add(line++);
                    newRemaining--;
                }
                else if (text.startsWith('-') && oldRemaining > 0) oldRemaining--;
                else if (text.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
                    line++;
                    oldRemaining--;
                    newRemaining--;
                }
            }
        }
        changed.set(file.filename, added);
    }
    return changed;
}

function grammarFindings(log, files, maxFindings = 20) {
    if (typeof log !== 'string' || Buffer.byteLength(log) > MAX_JOB_LOG_BYTES) throw new Error('Invalid or oversized grammar log.');
    const changes = changedLines(files);
    const findings = [];
    const seen = new Set();
    let total = 0;
    for (const raw of log.split('\n')) {
        const text = raw.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/, '')
            .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
            .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
        const match = text.match(/^(.*\.md):(\d+):(\d+):\s*(.+)$/);
        if (!match || !changes.has(match[1])) continue;
        const line = Number(match[2]);
        if (line <= 0 || !Number.isSafeInteger(line)) continue;
        const added = changes.get(match[1]);
        if (added && !added.has(line)) continue;
        const message = match[4].slice(0, 2000);
        const identity = match[1] + ':' + line + ':' + match[3] + ':' + message;
        if (seen.has(identity)) continue;
        seen.add(identity);
        total++;
        if (findings.length < maxFindings) findings.push({ path: match[1], line, column: Number(match[3]), message });
    }
    return { findings, total };
}

module.exports = { MAX_ARTIFACT_BYTES, MAX_JOB_LOG_BYTES, readBoundedReport, boundedResponseText, fetchJobLog, resolveGrammarJob, grammarFindings };
