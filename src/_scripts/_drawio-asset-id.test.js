const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const {
    resolveDocumentId,
    parseDocumentId,
    normalizeDocumentFrontMatter,
    parseDocumentFrontMatter,
    sanitizeId,
    ID_MAX_LENGTH,
} = require('./_drawio-asset-id');

function fixture(t) {
    const temporaryRoot = realpathSync(mkdtempSync(join(tmpdir(), 'drawio-asset-id-test-')));
    const root = join(temporaryRoot, 'repository');
    mkdirSync(root);
    t.after(() => rmSync(temporaryRoot, { recursive: true, force: true }));
    const write = (path, content) => {
        const absolutePath = join(root, path);
        mkdirSync(dirname(absolutePath), { recursive: true });
        writeFileSync(absolutePath, content);
        return absolutePath;
    };
    const diagram = (page = 'RA0001') => write('docs/ref-arch/' + page + '/drawio/architecture.drawio', '<mxfile/>');
    const readme = (content, page = 'RA0001') => write('docs/ref-arch/' + page + '/readme.md', content);
    return { temporaryRoot, root, write, diagram, readme };
}

test('keeps valid ID spelling, numeric leading zeroes, and the template ID', () => {
    for (const id of ['137800', '001234', 'id-ra0000', 'RA.one_two-3', 'x'.repeat(ID_MAX_LENGTH)]) {
        assert.equal(sanitizeId(id), id);
    }
    for (const id of [null, undefined, '']) assert.equal(sanitizeId(id), null);
});

test('rejects unsafe and overlength IDs instead of creating filename collisions', () => {
    for (const id of ['RA/one', 'RA\\one', '[hash]', 'evil?query', 'evil#fragment', 'a b', 'x\n', 'é', 'x'.repeat(ID_MAX_LENGTH + 1), 123, true, {}, []]) {
        assert.throws(() => sanitizeId(id), /filename-safe/);
    }
});

test('rejects "." and ".." which pass the allowlist but are not usable filename segments', () => {
    for (const id of ['.', '..']) assert.throws(() => sanitizeId(id), /must not be/);
});

for (const [value, expected] of [
    ['137800', '137800'],
    ['001234', '001234'],
    ['RA_one-3 # contribution note', 'RA_one-3'],
    ["'137800' # contribution note", '137800'],
    ['"RA0001" # contribution note', 'RA0001'],
    ['"RA\\u0031"', 'RA1'],
]) {
    test('resolves single-line YAML ID scalar ' + value, (t) => {
        const { diagram, readme } = fixture(t);
        const source = diagram();
        readme('---\nid: ' + value + '\ntitle: Architecture\n---\n');
        assert.equal(resolveDocumentId(source), expected);
    });
}

test('handles BOM, CRLF, quoted keys, and whitespace around YAML syntax', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram();
    readme('\uFEFF--- \r\n"id"\t: "137800"\t# note\r\n---\r\nid: outside-block\r\n');
    assert.equal(resolveDocumentId(source), '137800');
});

test('explicit YAML declarations preserve lexical ids in metadata and download filenames', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram();
    for (const language of ['yaml', ' yaml ', 'yml', '\tyml\t', '\u00a0yaml\u2003']) {
        for (const ending of ['\n', '\r\n']) {
            const raw = '\uFEFF' + ['---' + language, '"id": 001234', '---', 'Body'].join(ending);
            readme(raw);
            assert.equal(parseDocumentId(raw), '001234');
            assert.equal(resolveDocumentId(source), '001234');
            assert.deepEqual(normalizeDocumentFrontMatter({ id: 668, title: 'Document' }, raw), { id: '001234', title: 'Document' });
        }
    }
});

test('document ids reject executable and unsupported language headers', () => {
    for (const language of ['js', 'javascript', 'json', 'toml']) {
        assert.throws(() => parseDocumentId(['---' + language, 'id: safe', '---'].join(String.fromCharCode(10))), /only YAML is allowed/);
    }
});

for (const line of ['id:', 'id: # no ID', 'id: null', 'id: ~', 'id: ""', 'title: Architecture']) {
    test('an absent ID does not consume the following field: ' + line, (t) => {
        const { diagram, readme } = fixture(t);
        const source = diagram();
        readme('---\n' + line + '\nslug: /ref-arch/abcdef\n---\n');
        assert.equal(resolveDocumentId(source), null);
    });
}

for (const value of ['../../outside', '[hash]', 'true', '{name: RA0001}', '&alias RA0001', '*alias', '|', '"unterminated', "'unterminated", '"RA 1"', '"RA0001" trailing-text']) {
    test('rejects ambiguous or unsafe YAML ID value ' + value, (t) => {
        const { diagram, readme } = fixture(t);
        const source = diagram();
        readme('---\nid: ' + value + '\n---\n');
        assert.throws(() => resolveDocumentId(source), /Invalid Draw.io document id/);
    });
}

test('rejects duplicate ID fields and unterminated front matter with the readme path', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram();
    const readmePath = readme('---\nid: one\n"id": two\n---\n');
    assert.throws(() => resolveDocumentId(source), (error) => error.message.includes(readmePath) && /duplicate/.test(error.message));
    readme('---\nid: one\n');
    assert.throws(() => resolveDocumentId(source), /unterminated front matter/);
});

for (const value of ['abcdef\n  ghi', 'abcdef\n\n  ghi', 'abcdef # note\n# comment\n  ghi', '\n  abcdef']) {
    test('rejects multiline ID scalars instead of truncating their value: ' + JSON.stringify(value), (t) => {
        const { diagram, readme } = fixture(t);
        const source = diagram();
        const path = readme('---\nid: ' + value + '\nslug: /ref-arch/abcdef\n---\n');
        assert.throws(() => resolveDocumentId(source), (error) => error.message.includes(path) && /single-line scalar/.test(error.message));
    });
}

test('comments and blank lines after a single-line ID do not change its value', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram();
    readme('---\nid: abcdef\n\n  # comment\n# another comment\nslug: /ref-arch/abcdef\n---\n');
    assert.equal(resolveDocumentId(source), 'abcdef');
});

test('normalizes numeric IDs using their exact spelling without mutating other metadata', () => {
    for (const parsedId of [668, 1234]) {
        const original = { id: parsedId, slug: '/ref-arch/001234', title: 'Document', custom: { keep: true } };
        const normalized = normalizeDocumentFrontMatter(original, '---\nid: 001234\n---\n');
        assert.deepEqual(normalized, { ...original, id: '001234' });
        assert.equal(original.id, parsedId);
        assert.equal(normalized.custom, original.custom);
    }
    const withoutId = { title: 'Document' };
    assert.equal(normalizeDocumentFrontMatter(withoutId, '---\ntitle: Document\n---\n'), withoutId);
});

for (const filePath of ['/checkout/docs/ref-arch/RA0001/readme.md', 'C:\\checkout\\docs\\ref-arch\\RA0001\\readme.md']) {
    test('Docusaurus parsing preserves a document ID and the parsed body: ' + filePath, async () => {
        const fileContent = '---\nid: 001234\n---\nBody';
        const parsed = { frontMatter: { id: 1234, title: 'Document' }, content: 'Body' };
        const result = await parseDocumentFrontMatter({
            filePath,
            fileContent,
            defaultParseFrontMatter: async (params) => {
                assert.deepEqual(params, { filePath, fileContent });
                return parsed;
            },
        });
        assert.deepEqual(result, { frontMatter: { id: '001234', title: 'Document' }, content: 'Body' });
        assert.equal(parsed.frontMatter.id, 1234);
    });
}

test('Docusaurus parsing rejects multiline document IDs', async () => {
    await assert.rejects(parseDocumentFrontMatter({
        filePath: '/checkout/docs/ref-arch/RA0001/readme.md',
        fileContent: '---\nid: abcdef\n  ghi\n---\n',
        defaultParseFrontMatter: async () => ({ frontMatter: { id: 'abcdef ghi' }, content: '' }),
    }), /single-line scalar/);
});

test('Docusaurus parsing preserves metadata outside reference architecture documents', async () => {
    const parsed = { frontMatter: { id: 'Community ID with spaces' }, content: 'Body' };
    const result = await parseDocumentFrontMatter({
        filePath: '/checkout/docs/community/readme.md',
        fileContent: '---\nid: Community ID with spaces\n---\nBody',
        defaultParseFrontMatter: async () => parsed,
    });
    assert.equal(result, parsed);
});

test('Docusaurus rejects executable front matter before invoking the default parser', async () => {
    for (const filePath of ['/checkout/docs/ref-arch/RA0001/readme.md', '/checkout/docs/community/readme.md', '/checkout/news/post.md', '/checkout/src/pages/page.mdx']) {
        for (const language of ['js', 'javascript', 'json', 'toml']) {
            let parserCalled = false;
            await assert.rejects(parseDocumentFrontMatter({
                filePath,
                fileContent: ['---' + language, 'title: untrusted', '---', 'Body'].join('\n'),
                defaultParseFrontMatter: async () => { parserCalled = true; return { frontMatter: {}, content: '' }; },
            }), /only YAML is allowed/);
            assert.equal(parserCalled, false);
        }
    }
});

test('the closest child readme governs, with a parent fallback only when the child readme is missing', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram('RA0001/child');
    readme('---\nid: parent\n---\n');
    assert.equal(resolveDocumentId(source), 'parent');
    readme('---\nid: child\n---\n', 'RA0001/child');
    assert.equal(resolveDocumentId(source), 'child');
    readme('---\ntitle: Child without id\n---\n', 'RA0001/child');
    assert.equal(resolveDocumentId(source), null);
});

test('resolves deep page ancestry without an arbitrary depth limit', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram('RA0001/' + Array(10).fill('nested').join('/'));
    readme('---\nid: parent\n---\n');
    assert.equal(resolveDocumentId(source), 'parent');
});

test('never inherits IDs from the primer or a readme outside docs/ref-arch', (t) => {
    const { root, write, diagram } = fixture(t);
    write('readme.md', '---\nid: repository\n---\n');
    write('docs/readme.md', '---\nid: docs\n---\n');
    write('docs/ref-arch/readme.md', '---\nid: primer\n---\n');
    assert.equal(resolveDocumentId(diagram()), null);
    assert.equal(resolveDocumentId(write('docs/ref-arch/drawio/primer.drawio', '<mxfile/>')), null);
    assert.equal(resolveDocumentId(write('other/drawio/a.drawio', '<mxfile/>')), null);
    const neighboring = write('docs/ref-arch-other/drawio/a.drawio', '<mxfile/>');
    assert.equal(resolveDocumentId(neighboring, { repositoryRoot: root }), null);
});

test('metadata edits, removals, and newly added child readmes are visible immediately', (t) => {
    const { diagram, readme } = fixture(t);
    const source = diagram('RA0001/child');
    const parent = readme('---\nid: first\n---\n');
    assert.equal(resolveDocumentId(source), 'first');
    readme('---\nid: second\n---\n');
    assert.equal(resolveDocumentId(source), 'second');
    const child = readme('---\nid: child\n---\n', 'RA0001/child');
    assert.equal(resolveDocumentId(source), 'child');
    rmSync(child);
    assert.equal(resolveDocumentId(source), 'second');
    rmSync(parent);
    assert.equal(resolveDocumentId(source), null);
});

test('reports existing and missing readmes as webpack dependencies', (t) => {
    const { root, diagram, readme } = fixture(t);
    const source = diagram('RA0001/child');
    const parent = readme('---\nid: parent\n---\n');
    const dependencies = [];
    assert.equal(resolveDocumentId(source, { repositoryRoot: root, onReadme: (...args) => dependencies.push(args) }), 'parent');
    assert.deepEqual(dependencies, [[join(root, 'docs/ref-arch/RA0001/child/readme.md'), false], [parent, true]]);
});

for (const kind of ['live', 'dangling', 'directory']) {
    test('rejects a ' + kind + ' readme symlink without reading its target', (t) => {
        const { temporaryRoot, root, diagram } = fixture(t);
        const source = diagram();
        const target = join(temporaryRoot, 'outside.md');
        if (kind === 'live') writeFileSync(target, '---\nid: external-secret\n---\n');
        if (kind === 'directory') mkdirSync(target);
        symlinkSync(target, join(root, 'docs/ref-arch/RA0001/readme.md'));
        assert.throws(() => resolveDocumentId(source), /regular, non-symlink file/);
        if (kind === 'live') assert.equal(readFileSync(target, 'utf8'), '---\nid: external-secret\n---\n');
    });
}

for (const ancestor of ['docs', 'docs/ref-arch', 'docs/ref-arch/RA0001', 'docs/ref-arch/RA0001/drawio']) {
    test('rejects a symlinked metadata ancestor: ' + ancestor, (t) => {
        const { root, diagram, readme } = fixture(t);
        const source = diagram();
        readme('---\nid: valid\n---\n');
        const ancestorPath = join(root, ancestor);
        const target = join(root, 'outside-metadata');
        mkdirSync(target);
        rmSync(ancestorPath, { recursive: true });
        symlinkSync(target, ancestorPath, 'dir');
        assert.throws(() => resolveDocumentId(source, { repositoryRoot: root }), /regular, non-symlink directory/);
    });
}
