const DEFAULT_SEED = 20261202;
const DEFAULT_RUNS = 300;

function integerSetting(env, name, fallback, min, max) {
    const raw = env[name];
    if (raw === undefined) return fallback;
    if (!/^-?[0-9]+$/.test(raw)) throw new Error(`${name} must be an integer.`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) {
        throw new Error(`${name} must be between ${min} and ${max}.`);
    }
    return value;
}

function getFuzzConfig(env = process.env) {
    return {
        seed: integerSetting(env, 'FUZZ_SEED', DEFAULT_SEED, -2147483648, 2147483647),
        numRuns: integerSetting(env, 'FUZZ_NUM_RUNS', DEFAULT_RUNS, 1, 10000),
    };
}

function fuzzParameters(extra = {}) {
    return { ...getFuzzConfig(), verbose: 1, includeErrorInReport: true, ...extra };
}

module.exports = { DEFAULT_RUNS, DEFAULT_SEED, getFuzzConfig, fuzzParameters };
