const fs = require('node:fs');
const path = require('node:path');

// Resolve from the isolated, lockfile-pinned toolchain, not the site's dependencies.
const YAML = require(path.join(__dirname, '../workflows/workflow-security/node_modules/yaml'));

const FULL_SHA = /^[a-f0-9]{40}$/i;
const PINNED_ACTION = /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[a-z0-9_./-]+)?@[a-f0-9]{40}$/i;
const PINNED_DOCKER = /^docker:\/\/[^\s@]+@sha256:[a-f0-9]{64}$/i;
// These events use base/default-branch context and can access repository secrets
// or write-capable tokens. Effective permissions still depend on the job. PR
// review events instead use PR merge refs and follow ordinary PR fork restrictions.
const PRIVILEGED_EVENTS = new Set([
    'pull_request_target',
    'workflow_run',
    'issue_comment',
    'discussion',
    'discussion_comment',
]);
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

// Canonical owner/repo[/subpath] identity of a REMOTE `uses:` reference, independent
// of the ref and of equivalent path spellings. GitHub resolves actions/checkout/.@sha
// and actions/checkout//@sha to the root action, so classification (CI-04 checkout,
// github-script injection) must collapse '.' and empty path segments before comparing,
// or those aliases would slip past the exact-name checks. Local ('./…') actions are
// resolved and audited via onLocalUse recursion, not matched against upstream names;
// returning undefined for them avoids misclassifying e.g. ./actions/checkout as the
// upstream actions/checkout (a spurious CI-04 / WF-SCRIPT-INJECTION).
function actionName(uses) {
    if (typeof uses !== 'string' || uses.startsWith('./')) return undefined;
    return uses.split('@')[0].toLowerCase().split('/').filter((segment) => segment !== '' && segment !== '.').join('/');
}

// A same-repo reusable workflow or composite action can be referenced either as a
// local './…' path or by its full canonical path (owner/repo/subpath@sha). Both run
// the repository's own code, so CI-04/CI-05 privilege propagation must follow both.
// Map a canonical self-reference to its local-path equivalent so onLocalUse recurses
// into it; return undefined for anything that is not a same-repo reference.
function sameRepoLocalPath(uses, baseRepository) {
    if (typeof uses !== 'string') return undefined;
    const prefix = baseRepository.toLowerCase() + '/';
    const target = uses.split('@')[0];
    if (!target.toLowerCase().startsWith(prefix)) return undefined;
    const subpath = target.slice(prefix.length);
    if (!subpath) return undefined;
    return './' + subpath;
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

function quotedExpressionString(source, start) {
    const quote = source[start];
    let value = '';
    let end = start + 1;
    while (end < source.length) {
        if (source[end] === quote) {
            // GitHub expression strings escape an apostrophe by doubling it,
            // rather than with a backslash.
            if (quote === "'" && source[end + 1] === quote) {
                value += quote;
                end += 2;
                continue;
            }
            return { value, end: end + 1 };
        }
        value += source[end++];
    }
    return { value, end };
}

function expressionTokens(source) {
    const tokens = [];
    for (let index = 0; index < source.length;) {
        const character = source[index];
        if (/\s/.test(character)) { index++; continue; }
        if (character === "'" || character === '"') {
            const literal = quotedExpressionString(source, index);
            tokens.push({ type: 'string', value: literal.value });
            index = literal.end;
        } else if (/[a-z_]/i.test(character)) {
            const start = index++;
            while (index < source.length && /[a-z0-9_-]/i.test(source[index])) index++;
            tokens.push({ type: 'identifier', value: source.slice(start, index).toLowerCase() });
        } else {
            tokens.push({ type: 'symbol', value: character });
            index++;
        }
    }
    return tokens;
}

// Find GitHub expression boundaries before tokenizing their context accesses.
// Closing braces inside single-quoted strings are data, not the expression end.
function expressionBodies(value) {
    if (typeof value !== 'string') return [];
    const expressions = [];
    const opening = '$' + '{{';
    let cursor = 0;
    while (cursor < value.length) {
        const start = value.indexOf(opening, cursor);
        if (start === -1) break;
        let end = start + opening.length;
        while (end < value.length) {
            if (value[end] === "'") {
                end = quotedExpressionString(value, end).end;
            } else if (value[end] === '}' && value[end + 1] === '}') {
                break;
            } else end++;
        }
        // An unterminated expression cannot run in GitHub Actions.
        if (end >= value.length) break;
        expressions.push({ index: start, body: expressionTokens(value.slice(start + opening.length, end)) });
        cursor = end + 2;
    }
    return expressions;
}

function contextToken(tokens, index, name) {
    return tokens[index].type === 'identifier' && tokens[index].value === name && tokens[index - 1]?.value !== '.';
}

function contextProperty(tokens, index) {
    if (tokens[index + 1]?.value === '.') {
        const property = tokens[index + 2];
        return property?.type === 'identifier' ? property.value : undefined;
    }
    if (tokens[index + 1]?.value === '[' && tokens[index + 2]?.type === 'string' && tokens[index + 3]?.value === ']') {
        return tokens[index + 2].value.toLowerCase();
    }
    // A whole context, wildcard, or dynamic index cannot prove a trusted value.
    return undefined;
}

function untrustedExpression(tokens) {
    return tokens.some((token, index) => {
        if (!contextToken(tokens, index, 'github')) return false;
        const property = contextProperty(tokens, index);
        // All event accesses are data, including complete objects, object filters,
        // function arguments, and fields added by future event types.
        return property === undefined || ['event', 'head_ref', 'actor'].includes(property);
    });
}

function secretExpression(tokens) {
    return tokens.some((token, index) => contextToken(tokens, index, 'secrets'));
}

function mappingValue(node, key, document, seen = new Set()) {
    if (YAML.isAlias(node)) node = node.resolve(document);
    if (!YAML.isMap(node) || seen.has(node)) return undefined;
    seen.add(node);
    const own = node.items.find((pair) => pair.key?.value === key);
    if (own) return own.value;
    const merge = node.items.find((pair) => pair.key?.value === '<<' ||
        (typeof pair.key?.value === 'symbol' && pair.key.value.description === '<<'));
    if (!merge) return undefined;
    let inherited = merge.value;
    if (YAML.isAlias(inherited)) inherited = inherited.resolve(document);
    const maps = YAML.isSeq(inherited) ? inherited.items : [inherited];
    for (const map of maps) {
        const found = mappingValue(map, key, document, seen);
        if (found !== undefined) return found;
    }
    return undefined;
}

function sourceNode(document, parts) {
    let node = document.contents;
    for (const part of parts) {
        if (YAML.isAlias(node)) node = node.resolve(document);
        node = YAML.isSeq(node) ? node.items[part] : mappingValue(node, part, document);
        if (node === undefined) return undefined;
    }
    return YAML.isAlias(node) ? node.resolve(document) : node;
}

function auditWorkflow(source, baseRepository = 'SAP/architecture-center', options = {}) {
    const lineCounter = new YAML.LineCounter();
    const document = YAML.parseDocument(source, { merge: true, uniqueKeys: true, lineCounter, prettyErrors: false });
    if (document.errors.length) {
        // Parser messages can contain source snippets. Report the error category
        // and position instead of reproducing scripts or secret values.
        const problem = document.errors[0];
        const error = new Error(problem.code === 'DUPLICATE_KEY' ? 'YAML keys must be unique.' : 'Invalid YAML (' + problem.code + ').');
        Object.assign(error, lineCounter.linePos(problem.pos?.[0] || 0), { rule: 'WF-YAML-VALIDATION' });
        error.column = error.col;
        throw error;
    }
    const workflow = document.toJS({ maxAliasCount: 100 });
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
        throw new Error('Expected a workflow or composite-action mapping.');
    }
    const findings = [];
    const privileged = Boolean(options.privileged) || events(workflow.on).some((event) => PRIVILEGED_EVENTS.has(event));

    function diagnostic(rule, location, message, parts, severity = 'error', matcher) {
        const node = sourceNode(document, parts) || document.contents;
        let offset = node?.range?.[0] || 0;
        if (matcher && node?.range) {
            const raw = source.slice(node.range[0], node.range[1]);
            const expression = expressionBodies(raw).find((item) => matcher(item.body));
            if (expression) offset += expression.index;
        }
        const position = lineCounter.linePos(offset);
        const finding = { rule, location, message, line: position.line, column: position.col, severity };
        if (severity === 'warning') options.onWarning?.(finding);
        else findings.push(finding);
    }

    function checkExecutable(script, location, parts) {
        const expressions = expressionBodies(script);
        if (expressions.some((item) => untrustedExpression(item.body))) {
            diagnostic('WF-SCRIPT-INJECTION', location, 'Do not interpolate untrusted event data into executable code; pass it through an env variable and quote it in the script.', parts, 'error', untrustedExpression);
        }
        if (expressions.some((item) => secretExpression(item.body))) {
            diagnostic('WF-SECRET-INTERPOLATION', location, 'Pass secrets through env variables instead of interpolating them directly into executable code.', parts, 'warning', secretExpression);
        }
    }

    function checkPermissions(permissions, location, parts) {
        if (permissions === 'write-all' || permissions === 'read-all') {
            diagnostic('WF-BLANKET-PERMISSIONS', location, 'Use explicit token permissions instead of blanket read-all/write-all grants.', parts);
        } else if (permissions && typeof permissions === 'object' && permissions['id-token'] === 'write') {
            diagnostic('WF-OIDC-PERMISSION', location + '.id-token', 'Review whether this job needs permission to request an OIDC token.', [...parts, 'id-token'], 'warning');
        }
    }

    function checkUses(uses, location, parts, reusableJob = false) {
        if (uses === undefined) return;
        // The runner resolves action subpaths through the filesystem. Reject
        // parent-directory components instead of allowing aliases such as
        // actions/checkout/dist/.. to evade checkout/script classification.
        // Repository-local paths retain their separate containment validation.
        if (typeof uses === 'string' && !uses.startsWith('./') && uses.split('@')[0].split('/').includes('..')) {
            diagnostic('CI-02', location, 'External action/reusable workflow paths must not contain parent-directory components.', parts);
        } else if (typeof uses !== 'string' || (!uses.startsWith('./') && !PINNED_ACTION.test(uses) && !PINNED_DOCKER.test(uses))) {
            diagnostic('CI-02', location, 'External actions/reusable workflows must use a full commit SHA; Docker actions must use a SHA-256 digest.', parts);
        }
        if (typeof uses === 'string' && uses.startsWith('./')) {
            options.onLocalUse?.(uses, privileged, reusableJob);
        } else {
            // A canonical same-repo reference runs this repository's own code just
            // like a './' path; recurse into it so caller privilege propagates and
            // the callee's checkout/injection surface is audited (CI-04/CI-05).
            const localEquivalent = sameRepoLocalPath(uses, baseRepository);
            if (localEquivalent) options.onLocalUse?.(localEquivalent, privileged, reusableJob);
        }
    }

    function checkSteps(steps, location, parts) {
        if (steps === undefined) return;
        if (!Array.isArray(steps)) throw new Error(location + ' must be a sequence.');
        steps.forEach((step, index) => {
            if (!step || typeof step !== 'object') throw new Error(location + '[' + index + '] must be a mapping.');
            const stepLocation = location + '[' + index + ']';
            const stepParts = [...parts, index];
            checkUses(step.uses, stepLocation + '.uses', [...stepParts, 'uses']);
            checkExecutable(step.run, stepLocation + '.run', [...stepParts, 'run']);
            // github-script's script input is executable JavaScript. Other
            // action inputs are data and are not scanned as shell commands.
            if (actionName(step.uses) === 'actions/github-script') {
                checkExecutable(step.with?.script, stepLocation + '.with.script', [...stepParts, 'with', 'script']);
            }
            if (step['continue-on-error'] === true) {
                diagnostic('WF-CONTINUE-ON-ERROR', stepLocation + '.continue-on-error', 'Review whether continuing after this step fails could silence a security check.', [...stepParts, 'continue-on-error'], 'warning');
            }
            if (!privileged || actionName(step.uses) !== 'actions/checkout') return;
            const inputs = step.with || {};
            if (typeof inputs !== 'object' || Array.isArray(inputs)) throw new Error(stepLocation + '.with must be a mapping.');
            if (!safeBaseRef(inputs.ref) || !safeRepository(inputs.repository, inputs.ref, baseRepository)) {
                const input = !safeBaseRef(inputs.ref) ? 'ref' : 'repository';
                diagnostic('CI-04', stepLocation + '.with', 'Privileged events must check out trusted base context, not PR/run heads, dynamic repositories, or indirect head references.', [...stepParts, 'with', input]);
            }
        });
    }

    if (workflow.jobs) {
        if (typeof workflow.jobs !== 'object' || Array.isArray(workflow.jobs)) throw new Error('jobs must be a mapping.');
        if (!Object.hasOwn(workflow, 'permissions')) {
            diagnostic('WF-MISSING-PERMISSIONS', 'permissions', 'Declare top-level permissions explicitly, normally permissions: {}.', [], 'warning');
        }
        checkPermissions(workflow.permissions, 'permissions', ['permissions']);
        for (const [id, job] of Object.entries(workflow.jobs)) {
            if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error('Job must be a mapping: ' + id);
            const jobLocation = 'jobs.' + id;
            const jobParts = ['jobs', id];
            checkUses(job.uses, jobLocation + '.uses', [...jobParts, 'uses'], true);
            checkPermissions(job.permissions, jobLocation + '.permissions', [...jobParts, 'permissions']);
            if (!job.uses && !Object.hasOwn(job, 'timeout-minutes')) {
                diagnostic('WF-MISSING-TIMEOUT', jobLocation + '.timeout-minutes', 'Set a timeout for this job instead of relying on the six-hour default.', jobParts, 'warning');
            }
            if (job['continue-on-error'] === true) {
                diagnostic('WF-CONTINUE-ON-ERROR', jobLocation + '.continue-on-error', 'Review whether continuing after this job fails could silence a security check.', [...jobParts, 'continue-on-error'], 'warning');
            }
            if (job.secrets === 'inherit') {
                diagnostic('WF-SECRETS-INHERIT', jobLocation + '.secrets', 'Pass only the secrets needed by the reusable workflow instead of inheriting all secrets.', [...jobParts, 'secrets'], 'warning');
            }
            checkSteps(job.steps, jobLocation + '.steps', [...jobParts, 'steps']);
        }
    } else if (workflow.runs?.using === 'composite') {
        checkSteps(workflow.runs.steps, 'runs.steps', ['runs', 'steps']);
    } else if (['node12', 'node16', 'node20', 'node24', 'docker'].includes(workflow.runs?.using)) {
        const image = workflow.runs.image;
        if (workflow.runs.using === 'docker' && typeof image === 'string' && /^docker:\/\//i.test(image) && !PINNED_DOCKER.test(image)) {
            diagnostic('CI-02', 'runs.image', 'External Docker action images must use a SHA-256 digest.', ['runs', 'image']);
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

function annotationEscape(value, property = false) {
    let result = String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
    if (property) result = result.replace(/:/g, '%3A').replace(/,/g, '%2C');
    return result;
}

function singleLine(value) {
    return String(value).replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

function main(root = process.cwd(), options = {}) {
    root = path.resolve(root);
    let failures = 0;
    const files = workflowFiles(root);
    // Recheck a local callee when a privileged caller reaches it, even if it
    // was already audited in an unprivileged context. Mark before recursion.
    const visited = new Set();
    const reported = new Set();
    const baseRepository = process.env.GITHUB_REPOSITORY || 'SAP/architecture-center';
    const annotations = process.env.GITHUB_ACTIONS === 'true';
    const displayRoot = path.resolve(options.displayRoot || process.env.WORKFLOW_SECURITY_DISPLAY_ROOT ||
        (annotations && process.env.GITHUB_WORKSPACE ? process.env.GITHUB_WORKSPACE : root));
    function report(file, finding) {
        const key = file + ':' + finding.severity + ':' + finding.rule + ':' + finding.location;
        if (reported.has(key)) return;
        reported.add(key);
        const relative = path.relative(displayRoot, file);
        const displayPath = relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
            ? path.relative(root, file) : relative;
        const line = finding.line || 1;
        const column = finding.column || 1;
        console.error(JSON.stringify(displayPath) + ':' + line + ':' + column + ': ' + finding.rule + ' ' + singleLine(finding.location) + ': ' + singleLine(finding.message));
        if (annotations) {
            console.log('::' + (finding.severity === 'warning' ? 'warning' : 'error') +
                ' file=' + annotationEscape(displayPath.split(path.sep).join('/'), true) +
                ',line=' + line + ',col=' + column + ',title=' + annotationEscape(finding.rule, true) +
                '::' + annotationEscape(finding.message));
        }
        if (finding.severity !== 'warning') failures++;
    }
    function auditFile(file, privileged = false) {
        const context = file + ':' + privileged;
        if (visited.has(context)) return;
        visited.add(context);
        try {
            const findings = auditWorkflow(fs.readFileSync(file, 'utf8'), baseRepository, {
                privileged,
                onWarning: (warning) => report(file, warning),
                onLocalUse: (uses, inheritedPrivilege, reusableJob) => {
                    auditFile(localTarget(root, uses, reusableJob), inheritedPrivilege);
                },
            });
            for (const finding of findings) report(file, finding);
        } catch (error) {
            report(file, { rule: error.rule || 'WF-YAML-VALIDATION', location: 'document',
                message: 'YAML/security validation failed: ' + error.message,
                line: error.line, column: error.column, severity: 'error' });
        }
    }
    for (const file of files) auditFile(file);
    if (failures) {
        console.error('Workflow security audit failed: ' + failures + ' finding(s).');
        return 1;
    }
    const auditedFiles = new Set([...visited].map((context) => context.slice(0, context.lastIndexOf(':'))));
    console.log('Workflow security audit passed (CI-02, CI-04, workflow patterns): ' + auditedFiles.size + ' workflow/action files.');
    return 0;
}

if (require.main === module) {
    try { process.exitCode = main(process.argv[2]); }
    catch (error) { console.error(singleLine(error.message)); process.exitCode = 1; }
}

module.exports = { auditWorkflow, main };
