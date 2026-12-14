const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const fc = require('fast-check');
const { fuzzParameters } = require('./config');
const { sanitizeId, parseDocumentId, parseDocumentFrontMatter, resolveDocumentId, ID_MAX_LENGTH } = require('../../src/_scripts/_drawio-asset-id');
const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');

// Independent oracle: any value the parser accepts as a document id becomes a
// publicly served download/thumbnail filename, so it must be a single,
// filename-safe path segment on both POSIX and Windows. We assert that output
// invariant; we never re-implement the allowlist the code under test applies.
function assertSafeId(id) {
    assert.equal(typeof id, 'string');
    assert.ok(id.length >= 1 && id.length <= ID_MAX_LENGTH, 'id length must be 1..64');
    assert.notEqual(id, '.');
    assert.notEqual(id, '..');
    assert.match(id, /^[A-Za-z0-9._-]+$/, 'id must stay within the filename-safe allowlist');
    for (const [impl, root] of [[path.posix, '/ref-arch'], [path.win32, path.win32.resolve('C:/ref-arch')]]) {
        assert.equal(impl.basename(id), id, 'id must be a single path segment');
        assert.equal(impl.dirname(impl.resolve(root, id)), root, 'id must resolve within one directory');
    }
}

const hostileIds = [
    '../../etc/passwd', '..\\..\\windows\\system32', '/absolute/path', 'C:\\windows\\file',
    '\\\\server\\share', '..', '.', 'a/b', 'a\\b', 'id\u0000.png', 'a'.repeat(ID_MAX_LENGTH + 1),
    'name with spaces', 'café', 'RA0001/../../secret', 'id;rm -rf', 'id\nid: other',
];

test('sanitized document ids are always single filename-safe path segments', () => {
    fc.assert(fc.property(fc.string({ maxLength: 80 }), (candidate) => {
        let id;
        // Rejection (throw) and the explicit empty/null result are both safe
        // outcomes. The property only constrains any id that is RETURNED.
        try { id = sanitizeId(candidate); } catch { return; }
        if (id === null) return;
        assertSafeId(id);
    }), fuzzParameters({ examples: hostileIds.map((value) => [value]) }));
});

// Front-matter id values in plain, single-quoted ('' escape) and double-quoted
// (JSON/YAML backslash escape) forms. The double-quoted path runs JSON.parse,
// the highest-risk route for smuggling separators past the allowlist.
const idValue = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.string({ maxLength: 40 }).map((raw) => "'" + raw.replace(/'/g, "''") + "'"),
    fc.string({ maxLength: 40 }).map((raw) => JSON.stringify(raw)),
    fc.constantFrom('0o755', '0x2f', '1e3', '00123', 'true', 'False', 'null', '~', '# only a comment'),
);
const endings = fc.constantFrom('\n', '\r\n');
const headers = fc.constantFrom('', 'yaml', ' yaml ', 'yml', '\tyml\t', '\u00a0yaml\u2003');
const validId = fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-'), { maxLength: 61 })
    .map((characters) => 'RA-' + characters.join(''));

test('valid document ids retain lexical identity in plain, quoted and escaped metadata', () => {
    fc.assert(fc.property(validId, endings, fc.boolean(), headers, (id, ending, bom, header) => {
        assert.equal(sanitizeId(id), id, 'safe ids must not be rejected or normalized');
        const escaped = String.fromCharCode(34) + [...id]
            .map((character) => String.fromCharCode(92) + 'u' + character.charCodeAt(0).toString(16).padStart(4, '0'))
            .join('') + String.fromCharCode(34);
        for (const field of ['id: ' + id, "'id': '" + id + "'", '"id": ' + JSON.stringify(id), 'id: ' + escaped]) {
            const document = (bom ? String.fromCharCode(0xfeff) : '') + ['---' + header, field + ' # author metadata', '---', 'body'].join(ending);
            assert.equal(parseDocumentId(document), id, 'safe quoted/escaped ids must preserve their exact spelling');
        }
    }), fuzzParameters({ examples: [['00123', '\r\n', true, 'yml'], ['RA0001.architecture', '\n', false, 'yaml']] }));
});

test('parseDocumentId never yields an id outside the filename allowlist', () => {
    fc.assert(fc.property(idValue, endings, (value, ending) => {
        const document = ['---', 'id: ' + value, '---', 'body'].join(ending);
        let id;
        try { id = parseDocumentId(document); } catch { return; }
        if (id === null) return;
        assertSafeId(id);
    }), fuzzParameters({ examples: [
        ['"\\u002e\\u002e\\u002fsecret"', '\n'],   // double-quoted unicode escapes -> ../secret
        ['"a\\u002fb"', '\r\n'],                    // -> a/b
        ["'../../etc/passwd'", '\n'],
        ['0o755', '\r\n'],
        ['00123', '\n'],
    ] }));
});

function fileParameters(extra = {}) {
    const budget = fuzzParameters();
    return fuzzParameters({ numRuns: Math.max(1, Math.ceil(budget.numRuns / 10)), ...extra });
}

const safeSlug = fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'), { minLength: 1, maxLength: 8 })
    .map((characters) => characters.join(''));

test('resolveDocumentId reads ids only from real readmes inside ref-arch', () => {
    fc.assert(fc.property(safeSlug, safeSlug, fc.integer({ min: 0, max: 4 }), (archive, documentId, ancestorDepth) => {
        const root = mkdtempSync(join(tmpdir(), 'architecture-drawio-id-fuzz-'));
        try {
            const page = join(root, 'docs', 'ref-arch', 'RA' + archive, 'page');
            const drawioDirectory = join(page, 'drawio');
            mkdirSync(drawioDirectory, { recursive: true });
            const drawioPath = join(drawioDirectory, 'diagram.drawio');
            writeFileSync(drawioPath, '<mxfile/>');
            const readme = join(page, 'readme.md');
            writeFileSync(readme, '---\nid: ' + JSON.stringify(documentId) + '\n---\nbody\n');
            // Valid tree: the id comes from the page readme inside ref-arch.
            assert.equal(resolveDocumentId(drawioPath, { repositoryRoot: root }), documentId);
            // A diagram outside ref-arch yields no id.
            assert.equal(resolveDocumentId(join(root, 'elsewhere', 'x.drawio'), { repositoryRoot: root }), null);
            // A symlinked readme must be refused, never followed off-tree to
            // copy an external file's id into a served download filename.
            const outside = join(root, 'outside.md');
            writeFileSync(outside, '---\nid: leaked\n---\n');
            rmSync(readme);
            symlinkSync(outside, readme);
            assert.throws(() => resolveDocumentId(drawioPath, { repositoryRoot: root }), /regular, non-symlink file/);
            const components = ['docs', 'ref-arch', 'RA' + archive, 'page', 'drawio'];
            const ancestor = join(root, ...components.slice(0, ancestorDepth + 1));
            const moved = join(root, 'outside-directory');
            renameSync(ancestor, moved);
            symlinkSync(moved, ancestor, 'dir');
            assert.throws(() => resolveDocumentId(drawioPath, { repositoryRoot: root }), /ancestor must be a regular, non-symlink directory/);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }), fileParameters());
});

test('Docusaurus and filesystem asset resolution agree for supported YAML headers', async () => {
    const budget = fuzzParameters();
    await fc.assert(fc.asyncProperty(validId, headers, endings, fc.boolean(), async (id, header, ending, bom) => {
        const root = mkdtempSync(join(tmpdir(), 'architecture-document-id-e2e-'));
        try {
            const directory = join(root, 'docs/ref-arch/RA0001');
            const drawioDirectory = join(directory, 'drawio');
            mkdirSync(drawioDirectory, { recursive: true });
            const drawioPath = join(drawioDirectory, 'diagram.drawio');
            const filePath = join(directory, 'readme.md');
            const fileContent = (bom ? String.fromCharCode(0xfeff) : '') + ['---' + header, 'id: ' + id, '---', '# Body'].join(ending);
            writeFileSync(drawioPath, '<mxfile/>');
            writeFileSync(filePath, fileContent);
            const parsed = await parseDocumentFrontMatter({ filePath, fileContent, defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER });
            assert.equal(parsed.frontMatter.id, id, 'Docusaurus must retain the lexical document id');
            assert.equal(parsed.content, '# Body');
            assert.equal(resolveDocumentId(drawioPath, { repositoryRoot: root }), parsed.frontMatter.id, 'served assets and metadata must use the same id');
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }), fuzzParameters({
        numRuns: Math.max(1, Math.ceil(budget.numRuns / 50)),
        examples: [['001234', 'yaml', '\n', false], ['001234', 'yml', '\r\n', true]],
    }));
});
