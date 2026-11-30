// Dependency-free so filename/exporter tests can run before npm ci.
// Validate the language before any downstream front-matter engine is selected.
function assertYamlFrontMatterLanguage(input) {
    if (Buffer.isBuffer(input)) input = input.toString('utf8');
    if (typeof input !== 'string') throw new TypeError('Front matter input must be a string or buffer.');
    const raw = input.replace(/^\uFEFF/, '');
    if (!raw.startsWith('---') || raw[3] === '-') return raw;
    const source = raw.slice(3);
    const newline = source.search(/\r?\n/);
    const language = source.slice(0, newline === -1 ? source.length : newline).trim();
    if (language && language !== 'yaml' && language !== 'yml') {
        throw new Error('Unsupported front matter language "' + language + '"; only YAML is allowed.');
    }
    return raw;
}

module.exports = { assertYamlFrontMatterLanguage };
