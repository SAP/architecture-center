// Front matter is untrusted content. Never select a parser from its language
// header: gray-matter's JavaScript engine evaluates the supplied text.
// Use the YAML dependency of the existing front-matter package, retaining the
// same YAML scalar/date behavior without loading an executable-language engine.
const yaml = require(require.resolve('js-yaml', { paths: [require.resolve('front-matter')] }));
const { assertYamlFrontMatterLanguage } = require('./_yaml-frontmatter-language');
const safeSchema = yaml.DEFAULT_SAFE_SCHEMA || yaml.DEFAULT_SCHEMA;

/** Parse YAML front matter while preserving the Markdown body byte-for-byte. */
function parseYamlFrontMatter(input) {
    if (Buffer.isBuffer(input)) input = input.toString('utf8');
    if (typeof input !== 'string') throw new TypeError('Front matter input must be a string or buffer.');
    const raw = assertYamlFrontMatterLanguage(input);
    if (!raw.startsWith('---') || raw[3] === '-') return { data: {}, content: raw };

    let source = raw.slice(3);
    const newline = source.search(/\r?\n/);
    const declaredLanguage = source.slice(0, newline === -1 ? source.length : newline);
    const language = declaredLanguage.trim();
    if (language && language !== 'yaml' && language !== 'yml') {
        throw new Error(`Unsupported front matter language "${language}"; only YAML is allowed.`);
    }
    source = source.slice(declaredLanguage.length);

    // Match the previous parser's extraction: consume the closing fence and
    // its single line ending, keeping any additional whitespace in the body.
    const close = source.indexOf('\n---');
    const frontMatter = close === -1 ? source : source.slice(0, close);
    // Explicitly use the safe schema on both js-yaml 3 and 4. This preserves
    // YAML timestamps as Dates and rejects !!js/function, !!js/regexp, etc.
    const data = yaml.load(frontMatter, { schema: safeSchema }) ?? {};
    if (typeof data !== 'object' || Array.isArray(data) || data instanceof Date || Buffer.isBuffer(data)) {
        throw new Error('YAML front matter must be a mapping.');
    }

    let content = close === -1 ? '' : source.slice(close + 4);
    if (content[0] === '\r') content = content.slice(1);
    if (content[0] === '\n') content = content.slice(1);
    return { data, content };
}

module.exports = { parseYamlFrontMatter };
