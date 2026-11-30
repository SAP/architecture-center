const fs = require('node:fs');
const path = require('node:path');

// Resolve from the isolated, lockfile-pinned toolchain, not the site's dependencies.
const YAML = require(path.join(__dirname, '../workflows/workflow-security/node_modules/yaml'));

const FULL_SHA = /^[a-f0-9]{40}$/i;
const PINNED_ACTION = /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[a-z0-9_./-]+)?@[a-f0-9]{40}$/i;
const PINNED_DOCKER = /^docker:\/\/[^\s@]+@sha256:[a-f0-9]{64}$/i;
const PRIVILEGED_EVENTS = new Set(['pull_request_target', 'workflow_run']);
const expression = (name) => '$' + '{{' + name + '}}';
const SAFE_REFS = new Set([
    'github.sha',
    'github.ref',
    'github.event.repository.default_branch',
    'github.event.pull_request.base.sha',
    'github.event.pull_request.base.ref',
].map(expression));

function events(on) {
    if (typeof on === 'string') return [on];
    if (Array.isArray(on)) return on;
    return on && typeof on === 'object' ? Object.keys(on) : [];
}

function safeBaseRef(ref) {
    if (ref === undefined || ref === '') return true;
    if (typeof ref !== 'string') return false;
    const compact = ref.replace(/\s/g, '');
    if (SAFE_REFS.has(compact)) return true;
    // Static base-repository branches/tags/commits are maintainer-selected.
    // Pull request pseudo-refs still select untrusted content even when literal.
    return /^[a-z0-9][a-z0-9._/-]*$/i.test(ref) && !/^(?:refs\/)?pull\//.test(ref);
}

function safeRepository(repository, ref, baseRepository) {
    if (repository === undefined || repository === '') return true;
    if (typeof repository !== 'string') return false;
    if (repository.replace(/\s/g, '') === expression('github.repository')) return true;
    if (repository.toLowerCase() === baseRepository.toLowerCase()) return true;
    // A fixed external repository is allowed only at an immutable, explicit commit.
    return /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) && typeof ref === 'string' && FULL_SHA.test(ref);
}

function auditWorkflow(source, baseRepository = 'SAP/architecture-center', options = {}) {
    const document = YAML.parseDocument(source, { merge: true, uniqueKeys: true });
    if (document.errors.length) throw new Error(document.errors.map((error) => error.message).join('\n'));
    const workflow = document.toJS({ maxAliasCount: 100 });
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
        throw new Error('Expected a workflow or composite-action mapping.');
    }
    const findings = [];
    const privileged = Boolean(options.privileged) || events(workflow.on).some((event) => PRIVILEGED_EVENTS.has(event));

    function checkUses(uses, location, reusableJob = false) {
        if (uses === undefined) return;
        if (typeof uses !== 'string' || (!uses.startsWith('./') && !PINNED_ACTION.test(uses) && !PINNED_DOCKER.test(uses))) {
            findings.push({ rule: 'CI-02', location, message: 'External actions/reusable workflows must use a full commit SHA; Docker actions must use a SHA-256 digest.' });
        }
        if (typeof uses === 'string' && uses.startsWith('./')) {
            options.onLocalUse?.(uses, privileged, reusableJob);
        }
    }

    function checkSteps(steps, location) {
        if (steps === undefined) return;
        if (!Array.isArray(steps)) throw new Error(location + ' must be a sequence.');
        steps.forEach((step, index) => {
            if (!step || typeof step !== 'object') throw new Error(location + '[' + index + '] must be a mapping.');
            const stepLocation = location + '[' + index + ']';
            checkUses(step.uses, stepLocation + '.uses');
            if (!privileged || typeof step.uses !== 'string' || step.uses.split('@')[0].toLowerCase() !== 'actions/checkout') return;
            const inputs = step.with || {};
            if (typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error(stepLocation + '.with must be a mapping.');
            if (!safeBaseRef(inputs.ref) || !safeRepository(inputs.repository, inputs.ref, baseRepository)) {
                findings.push({ rule: 'CI-04', location: stepLocation + '.with', message: 'Privileged events must check out trusted base context, not PR/run heads, dynamic repositories, or indirect head references.' });
            }
        });
    }

    if (workflow.jobs) {
        if (typeof workflow.jobs !== 'object' || Array.isArray(workflow.jobs)) throw new Error('jobs must be a mapping.');
        for (const [id, job] of Object.entries(workflow.jobs)) {
            if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error('Job must be a mapping: ' + id);
            checkUses(job.uses, 'jobs.' + id + '.uses', true);
            checkSteps(job.steps, 'jobs.' + id + '.steps');
        }
    } else if (workflow.runs?.using === 'composite') {
        checkSteps(workflow.runs.steps, 'runs.steps');
    } else if (['node12', 'node16', 'node20', 'node24', 'docker'].includes(workflow.runs?.using)) {
        const image = workflow.runs.image;
        if (workflow.runs.using === 'docker' && typeof image === 'string' && image.startsWith('docker://') && !PINNED_DOCKER.test(image)) {
            findings.push({ rule: 'CI-02', location: 'runs.image', message: 'External Docker action images must use a SHA-256 digest.' });
        }
        // JavaScript actions and local Dockerfiles have no workflow steps to inspect.
    } else {
        throw new Error('Expected jobs or a supported action runs.using.');
    }
    return findings;
}

function workflowFiles(root) {
    const files = [];
    const directory = path.join(root, '.github/workflows');
    if (!fs.existsSync(directory)) throw new Error('Workflow directory not found: ' + directory);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const file = path.join(directory, entry.name);
        if (/\.ya?ml$/.test(entry.name)) {
            if (entry.isSymbolicLink()) throw new Error('Workflow files must not be symbolic links: ' + file);
            if (entry.isFile()) files.push(file);
        }
    }
    const actions = path.join(root, '.github/actions');
    function visit(directory) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const file = path.join(directory, entry.name);
            if (entry.isDirectory()) visit(file);
            else if (/^action\.ya?ml$/.test(entry.name)) {
                if (entry.isSymbolicLink()) throw new Error('Action files must not be symbolic links: ' + file);
                if (entry.isFile()) files.push(file);
            }
        }
    }
    if (fs.existsSync(actions)) visit(actions);
    if (!files.length) throw new Error('No workflows found.');
    return files;
}

function localTarget(root, uses, reusableJob) {
    const target = path.resolve(root, uses);
    const relative = path.relative(root, target);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('Local action/workflow path must stay within the repository: ' + uses);
    }
    let component = root;
    for (const part of relative.split(path.sep).filter(Boolean)) {
        component = path.join(component, part);
        if (fs.lstatSync(component).isSymbolicLink()) {
            throw new Error('Local action/workflow paths must not contain symbolic links: ' + uses);
        }
    }
    if (reusableJob) {
        if (!fs.statSync(target).isFile()) throw new Error('Local reusable workflow must be a file: ' + uses);
        return target;
    }
    for (const filename of ['action.yml', 'action.yaml']) {
        const file = path.join(target, filename);
        if (!fs.existsSync(file)) continue;
        if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Action files must not be symbolic links: ' + file);
        if (fs.statSync(file).isFile()) return file;
    }
    throw new Error('Local action metadata not found: ' + uses);
}

function main(root = process.cwd()) {
    root = path.resolve(root);
    let failures = 0;
    const files = workflowFiles(root);
    // Recheck a local callee when a privileged caller reaches it, even if it
    // was already audited in an unprivileged context. Mark before recursion.
    const visited = new Set();
    const reported = new Set();
    const baseRepository = process.env.GITHUB_REPOSITORY || 'SAP/architecture-center';
    function auditFile(file, privileged = false) {
        const context = file + ':' + privileged;
        if (visited.has(context)) return;
        visited.add(context);
        const name = JSON.stringify(path.relative(root, file));
        try {
            const findings = auditWorkflow(fs.readFileSync(file, 'utf8'), baseRepository, {
                privileged,
                onLocalUse: (uses, inheritedPrivilege, reusableJob) => {
                    auditFile(localTarget(root, uses, reusableJob), inheritedPrivilege);
                },
            });
            for (const finding of findings) {
                const key = file + ':' + finding.rule + ':' + finding.location;
                if (reported.has(key)) continue;
                reported.add(key);
                console.error(name + ': ' + finding.rule + ' ' + finding.location + ': ' + finding.message);
                failures++;
            }
        } catch (error) {
            const key = file + ':' + error.message;
            if (reported.has(key)) return;
            reported.add(key);
            console.error(name + ': YAML/security validation failed: ' + error.message);
            failures++;
        }
    }
    for (const file of files) auditFile(file);
    if (failures) {
        console.error('Workflow security audit failed: ' + failures + ' finding(s).');
        return 1;
    }
    const auditedFiles = new Set([...visited].map((context) => context.slice(0, context.lastIndexOf(':'))));
    console.log('Workflow security audit passed (CI-02, CI-04): ' + auditedFiles.size + ' workflow/action files.');
    return 0;
}

if (require.main === module) {
    try { process.exitCode = main(process.argv[2]); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { auditWorkflow, main };
