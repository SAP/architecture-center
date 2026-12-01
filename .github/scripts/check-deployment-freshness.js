const { execFileSync } = require('node:child_process');
const { parse } = require('node:path');

const MAIN_REF = 'refs/heads/main';
const SHA_PATTERN = /^[0-9a-f]{40}$/i;
const REPOSITORY_PATTERN = /^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/i;

function normalizeSha(value, source) {
    if (typeof value !== 'string' || !SHA_PATTERN.test(value) || /^0+$/.test(value)) {
        throw new Error(source + ' must be a complete, nonzero 40-character hexadecimal commit SHA.');
    }
    return value.toLowerCase();
}

/**
 * Reject stale production runs, including reruns of an older main commit.
 * Query the public repository without checkout credentials or Git configuration.
 */
function checkDeploymentFreshness({ env = process.env, runGit = execFileSync } = {}) {
    const runSha = normalizeSha(env.GITHUB_SHA, 'GITHUB_SHA');
    const repository = env.GITHUB_REPOSITORY;
    if (
        typeof repository !== 'string' ||
        !REPOSITORY_PATTERN.test(repository) ||
        ['.', '..'].includes(repository.split('/')[1])
    ) {
        throw new Error('GITHUB_REPOSITORY must be a GitHub owner/repository name, without a URL or unsafe characters.');
    }

    let output;
    try {
        output = runGit('git', [
            '-c', 'credential.helper=',
            '-c', 'core.askPass=',
            '-c', 'http.followRedirects=false',
            'ls-remote', '--exit-code', '--refs',
            'https://github.com/' + repository + '.git',
            MAIN_REF,
        ], {
            encoding: 'utf8',
            timeout: 30000,
            killSignal: 'SIGKILL',
            maxBuffer: 4096,
            stdio: ['ignore', 'pipe', 'pipe'],
            // Work outside the checkout and omit inherited tokens, Git config
            // overrides, credential helpers, proxies, and authentication headers.
            cwd: parse(__dirname).root,
            env: {
                PATH: env.PATH ?? process.env.PATH,
                GIT_CONFIG_NOSYSTEM: '1',
                GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
                GIT_TERMINAL_PROMPT: '0',
            },
        });
    } catch {
        // Do not print subprocess output: lookup failures may include local
        // configuration details. Every lookup failure blocks deployment.
        throw new Error('Could not verify the current main commit from GitHub; production deployment is blocked.');
    }

    const match = typeof output === 'string'
        ? /^([0-9a-fA-F]{40})\trefs\/heads\/main(?:\r?\n)?$/.exec(output)
        : null;
    if (!match) {
        throw new Error('GitHub did not return exactly one valid refs/heads/main commit; production deployment is blocked.');
    }
    const mainSha = normalizeSha(match[1], 'The current main commit');
    if (runSha !== mainSha) {
        throw new Error(
            'Refusing stale production deployment: workflow commit ' + runSha + ' differs from current main ' + mainSha + '. '
            + 'For an intentional rollback, merge a reviewed revert PR to main and deploy that new commit.',
        );
    }

    return mainSha;
}

if (require.main === module) {
    try {
        const sha = checkDeploymentFreshness();
        console.log('Production deployment commit matches current main: ' + sha);
    } catch (error) {
        console.error('Deployment freshness check failed: ' + error.message);
        process.exitCode = 1;
    }
}

module.exports = { checkDeploymentFreshness };
