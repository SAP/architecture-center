const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const fc = require('fast-check');
const { fuzzParameters } = require('./config');
const { parseYamlFrontMatter } = require('../../src/_scripts/_yaml-frontmatter');

const repository = resolve(__dirname, '../..');
const text = fc.string({ maxLength: 128 });
const endings = fc.constantFrom('\n', '\r\n');
const yamlHeader = fc.constantFrom('', 'yaml', 'yml', ' yaml ', '\tyml\t');
const unsupportedHeader = fc.oneof(
    fc.constantFrom('js', 'javascript', 'json', 'toml', 'coffee', 'python', 'YAML'),
    fc.array(fc.constantFrom('a', 'b', 'c', 'x', 'y', 'z'), { minLength: 1, maxLength: 12 })
        .map((letters) => 'custom-' + letters.join('')),
);
const metadata = fc.record({
    title: text,
    count: fc.integer({ min: -10000, max: 10000 }),
    published: fc.boolean(),
    nested: fc.record({ value: text, tags: fc.array(text, { maxLength: 4 }) }),
});
const executionMarker = '__architectureCenterFrontMatterFuzzExecution';
// Fixed test code, never constructed from generated input. A regression that
// selects an executable engine must fail the assertion as well as leave a marker.
const executablePayload = '(() => { globalThis.__architectureCenterFrontMatterFuzzExecution = true; return { title: "unsafe" }; })()';

function document(header, yaml, body, ending, bom = false) {
    return (bom ? '\uFEFF' : '') + ['---' + header, yaml, '---', body].join(ending);
}

function encodeMetadata(data, ending) {
    // Independent JSON quoting makes every generated scalar literal YAML data;
    // generated newlines can never introduce metadata keys or fence lines.
    return [
        'title: ' + JSON.stringify(data.title),
        'count: ' + data.count,
        'published: ' + data.published,
        'nested:',
        '  value: ' + JSON.stringify(data.nested.value),
        '  tags: ' + JSON.stringify(data.nested.tags),
    ].join(ending);
}

test('YAML fuzz: literal metadata round-trips and the Markdown body is preserved', () => {
    fc.assert(fc.property(metadata, text, yamlHeader, endings, fc.boolean(), fc.boolean(),
        (data, body, header, ending, bom, buffer) => {
            const raw = document(header, encodeMetadata(data, ending), body, ending, bom);
            const actual = parseYamlFrontMatter(buffer ? Buffer.from(raw) : raw);
            // Record arbitraries may have null prototypes. YAML mappings are
            // ordinary objects; compare the authored JSON-compatible values.
            assert.deepEqual(actual.data, JSON.parse(JSON.stringify(data)));
            assert.equal(actual.content, body);
        }), fuzzParameters({ examples: [[
            { title: '<script>&"', count: 0, published: false, nested: { value: '---\nnext', tags: ['onload=', ''] } },
            '\r\n# Body\n---js\nplain body', ' yaml ', '\r\n', true, true,
        ]] }));
});

test('YAML fuzz: documents without metadata remain body text', () => {
    fc.assert(fc.property(text, fc.boolean(), (body, bom) => {
        const content = '# Markdown body\n' + body;
        assert.deepEqual(parseYamlFrontMatter((bom ? '\uFEFF' : '') + content), { data: {}, content });
    }), fuzzParameters());
});

test('YAML fuzz: executable or unsupported headers are rejected without running code', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, executionMarker);
    delete globalThis[executionMarker];
    try {
        fc.assert(fc.property(unsupportedHeader, endings, fc.boolean(), fc.boolean(),
            (header, ending, bom, buffer) => {
                const raw = document(header, executablePayload, 'body', ending, bom);
                assert.throws(() => parseYamlFrontMatter(buffer ? Buffer.from(raw) : raw), /only YAML is allowed/);
                assert.equal(Object.hasOwn(globalThis, executionMarker), false, 'an executable engine ran the payload');
            }), fuzzParameters({ examples: [
                ['js', '\n', false, false], ['javascript', '\r\n', true, true],
            ] }));
    } finally {
        delete globalThis[executionMarker];
        if (previous) Object.defineProperty(globalThis, executionMarker, previous);
    }
});

test('YAML fuzz: executable and custom tags are rejected even inside nested mappings', () => {
    const unsafeTag = fc.constantFrom('!!js/function', '!!js/regexp', '!!js/undefined', '!custom', '!<tag:yaml.org,2002:js/function>');
    fc.assert(fc.property(unsafeTag, text, endings, fc.integer({ min: 0, max: 6 }),
        (tag, value, ending, depth) => {
            const keys = Array.from({ length: depth }, (_, i) => '  '.repeat(i) + 'nested:');
            keys.push('  '.repeat(depth) + 'value: ' + tag + ' ' + JSON.stringify(value));
            assert.throws(() => parseYamlFrontMatter(document('yaml', keys.join(ending), 'body', ending)), /unknown tag/);
        }), fuzzParameters({ examples: [
            ['!!js/function', 'function () { return true; }', '\n', 0],
            ['!<tag:yaml.org,2002:js/function>', 'function () { return true; }', '\r\n', 4],
        ] }));
});

test('YAML fuzz: scalar and sequence metadata cannot bypass the mapping requirement', () => {
    const nonMapping = fc.oneof(
        fc.integer({ min: -10000, max: 10000 }).map(String),
        fc.boolean().map(String),
        fc.array(text, { maxLength: 4 }).map(JSON.stringify),
        fc.constant('2026-12-02'),
    );
    fc.assert(fc.property(nonMapping, endings, (source, ending) => {
        assert.throws(() => parseYamlFrontMatter(document('', source, 'body', ending)), /must be a mapping/);
    }), fuzzParameters());
});

test('YAML fuzz: malformed structures are rejected rather than returned as metadata', () => {
    const invalid = fc.constantFrom('value: [unterminated', 'value: "unterminated', 'value: one\nvalue: two', 'nested:\n  value: true\n bad_indent: true');
    fc.assert(fc.property(invalid, endings, (source, ending) => {
        assert.throws(() => parseYamlFrontMatter(document('', source.replaceAll('\n', ending), 'body', ending)));
    }), fuzzParameters());
});

test('YAML fuzz E2E: the real front matter CLI accepts data and rejects executable metadata', () => {
    const budget = fuzzParameters();
    fc.assert(fc.property(text, endings, fc.boolean(), (title, ending, bom) => {
        const root = mkdtempSync(join(tmpdir(), 'architecture-yaml-fuzz-'));
        try {
            symlinkSync(join(repository, 'node_modules'), join(root, 'node_modules'), 'dir');
            for (const file of ['_check-frontmatter-properties.js', '_yaml-frontmatter.js', '_yaml-frontmatter-language.js', '_drawio-asset-id.js']) {
                const target = join(root, 'src/_scripts', file);
                mkdirSync(dirname(target), { recursive: true });
                copyFileSync(join(repository, 'src/_scripts', file), target);
            }
            const relative = 'docs/ref-arch/RA0001/readme.md';
            const filename = join(root, relative);
            mkdirSync(dirname(filename), { recursive: true });
            const run = () => {
                const result = spawnSync(process.execPath, ['--max-old-space-size=128', join(root, 'src/_scripts/_check-frontmatter-properties.js'), relative], {
                    cwd: root, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
                    // Do not inherit credentials, NODE_OPTIONS, or GitHub output paths.
                    env: {
                        GITHUB_ACTIONS: 'true', TZ: 'UTC',
                        ...(process.env.RUNNER_TRACKING_ID ? { RUNNER_TRACKING_ID: process.env.RUNNER_TRACKING_ID } : {}),
                    },
                });
                if (result.error) throw result.error;
                assert.equal(result.signal, null, 'the CLI exceeded its process budget');
                return result;
            };
            writeFileSync(filename, document('', 'title: ' + JSON.stringify(title), 'body', ending, bom));
            const safe = run();
            assert.equal(safe.status, 0, safe.stdout + safe.stderr);
            assert.match(safe.stdout, /Checked \*\*1\*\*/);
            writeFileSync(filename, document('javascript', executablePayload, 'body', ending, bom));
            const unsafe = run();
            assert.equal(unsafe.status, 1, unsafe.stdout + unsafe.stderr);
            assert.match(unsafe.stdout, /Could not parse front matter/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }), fuzzParameters({ numRuns: Math.max(1, Math.ceil(budget.numRuns / 50)) }));
});
