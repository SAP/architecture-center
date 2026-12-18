const { spawn } = require('node:child_process');
const { resolve } = require('node:path');
const { getFuzzConfig } = require('./config');

const ROOT = resolve(__dirname, '../..');
const TARGETS = Object.freeze({
    svg: 'svg.fuzz.test.js',
    yaml: 'yaml.fuzz.test.js',
    artifact: 'artifact.fuzz.test.js',
    'drawio-id': 'drawio-id.fuzz.test.js',
});
const activeChildren = new Set();

function terminateTarget(child) {
    if (!Number.isInteger(child.pid)) return;
    try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
    } catch (error) {
        if (error.code !== 'ESRCH') {
            console.error(`Could not terminate fuzz process group: ${error.message}`);
            child.kill('SIGKILL');
        }
    }
}

function cleanupTargets() {
    for (const child of activeChildren) terminateTarget(child);
}

// Exit cleanup also protects callers that use runTarget programmatically.
process.once('exit', cleanupTargets);

function childEnvironment(env, config) {
    // Fuzz targets and generated CLI fixtures must not write GitHub command
    // files, inherit Node loaders, or consume credentials from a local shell.
    // Runner tracking is cleanup metadata, not a credential. Preserve it so
    // GitHub can still identify descendants if the job is forcibly terminated.
    const allowed = ['PATH', 'SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'RUNNER_TRACKING_ID'];
    const clean = Object.fromEntries(allowed.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));
    return { ...clean, FUZZ_SEED: String(config.seed), FUZZ_NUM_RUNS: String(config.numRuns), TZ: 'UTC' };
}

async function runTarget(file, config, deadline = config.numRuns > 1000 ? 180000 : 60000) {
    if (!Number.isSafeInteger(deadline) || deadline < 1 || deadline > 180000) {
        throw new Error('Fuzz target deadline must be between 1 and 180000 milliseconds.');
    }
    return new Promise((done) => {
        const grouped = process.platform !== 'win32';
        const child = spawn(process.execPath, [
            '--max-old-space-size=256', '--test', '--test-reporter=tap', '--test-concurrency=1', resolve(__dirname, file),
        ], { cwd: ROOT, env: childEnvironment(process.env, config), stdio: 'inherit', shell: false, detached: grouped });
        activeChildren.add(child);
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            terminateTarget(child);
        }, deadline);
        child.once('error', (error) => {
            clearTimeout(timer);
            activeChildren.delete(child);
            console.error(`Fuzz target could not start: ${error.message}`);
            done(1);
        });
        child.once('close', (code, signal) => {
            clearTimeout(timer);
            // Also remove descendants that outlive an exited test process.
            terminateTarget(child);
            activeChildren.delete(child);
            if (timedOut) console.error(`Fuzz target exceeded ${deadline / 1000}s: ${file}`);
            else if (signal) console.error(`Fuzz target terminated by ${signal}: ${file}`);
            done(timedOut || signal || code !== 0 ? 1 : 0);
        });
    });
}

async function main(args = process.argv.slice(2)) {
    if (args.length > 1 || (args.length === 1 && !Object.hasOwn(TARGETS, args[0]))) {
        throw new Error('Usage: npm run test:fuzz -- [svg|yaml|artifact|drawio-id]');
    }
    const config = getFuzzConfig();
    const files = args.length ? [TARGETS[args[0]]] : Object.values(TARGETS);
    process.stdout.write(`Fuzz configuration: seed=${config.seed}, runs=${config.numRuns}` + '\n');
    for (const file of files) {
        if (await runTarget(file, config)) return 1;
    }
    return 0;
}

if (require.main === module) {
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
        process.once(signal, () => {
            cleanupTargets();
            process.exit(code);
        });
    }
    main().then((code) => { process.exitCode = code; }).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { TARGETS, childEnvironment, main, runTarget };
