const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { parseYamlFrontMatter } = require('./_yaml-frontmatter');
const createDocsFeed = require('../plugins/docs-feed-generator');

const repoRoot = resolve(__dirname, '../..');
const validators = ['_check-frontmatter-properties.js', '_check-contributor-ids.js', '_check-seo-frontmatter.js'];
const generators = ['_generate-ref-arch-updates.js', '_generate-latest-news.js'];
const docPath = 'docs/ref-arch/RA0001/readme.md';
const newsPath = 'news/2026-11-30-safe-news.md';
const title = 'Safely parse reference architecture front matter';
const description = 'This reference architecture demonstrates ordinary YAML metadata and preserves its dates, contributors, and Markdown body for site feeds.';
// The hostile program is fixed test source. Pass its marker path as data;
// serializing a temporary path into JavaScript source is unnecessary.
const maliciousPayload = [
    "(() => {",
    "  require('node:fs').writeFileSync(process.env.YAML_FRONTMATTER_TEST_MARKER, 'executed');",
    "  return { title: 'executed', slug: '/ref-arch/executed', last_update: { date: '2026-11-30' } };",
    "})()",
].join('\n');
const benign = [
    '---', 'id: "000123"', `title: ${title}`, `description: ${description}`,
    'slug: /ref-arch/safe', 'contributors: [octocat]', 'authors: [octocat]',
    'last_update:', '  date: 2026-11-30', '  author: octocat',
    '---', '', '# Body heading', '', 'Body excerpt with a [link](https://example.test).', '',
].join('\n');

test('parses safe YAML metadata and preserves timestamp Dates and quoted date strings', () => {
    assert.deepEqual(parseYamlFrontMatter(benign), {
        data: {
            id: '000123', title, description, slug: '/ref-arch/safe',
            contributors: ['octocat'], authors: ['octocat'],
            last_update: { date: new Date('2026-11-30T00:00:00.000Z'), author: 'octocat' },
        },
        content: '\n# Body heading\n\nBody excerpt with a [link](https://example.test).\n',
    });
    assert.equal(parseYamlFrontMatter('---\ndate: "2026-11-30"\n---\n').data.date, '2026-11-30');
    assert.deepEqual(parseYamlFrontMatter('---\n# Empty front matter\n---\nbody'), { data: {}, content: 'body' });
});

test('accepts explicit YAML declarations and rejects other languages even with valid YAML bodies', () => {
    for (const declaration of ['yaml', ' yaml ', 'yml', '\tyaml\t']) {
        assert.deepEqual(parseYamlFrontMatter(`---${declaration}\ntitle: safe\n---\nbody`), {
            data: { title: 'safe' }, content: 'body',
        });
    }
    for (const declaration of ['js', ' javascript', 'json', 'toml', 'coffee', 'python', 'js ', ' js\t']) {
        assert.throws(() => parseYamlFrontMatter(`---${declaration}\ntitle: safe\n---\nbody`), /only YAML is allowed/);
    }
});

test('rejects executable headers without evaluating their code, including BOM and CRLF', () => {
    const marker = '__yamlFrontMatterExecuted';
    delete globalThis[marker];
    const payload = "(() => { globalThis.__yamlFrontMatterExecuted = true; return { title: 'executed' }; })()";
    try {
        for (const header of ['---js', '---javascript', '--- javascript', '\uFEFF---js']) {
            for (const lineEnding of ['\n', '\r\n']) {
                assert.throws(() => parseYamlFrontMatter([header, payload, '---', 'body'].join(lineEnding)), /only YAML is allowed/);
                assert.equal(globalThis[marker], undefined);
            }
        }
        assert.throws(() => parseYamlFrontMatter('---javascript'), /only YAML is allowed/);
    } finally {
        delete globalThis[marker];
    }
});

test('rejects unsafe YAML tags and unsupported custom tags', () => {
    for (const source of [
        'value: !!js/function "function () { return 1; }"',
        'value: !!js/regexp /unsafe/',
        'value: !!js/undefined null',
        'value: !custom unsafe',
        'value: !<tag:yaml.org,2002:js/function> "function () { return 1; }"',
    ]) {
        assert.throws(() => parseYamlFrontMatter(`---\n${source}\n---\nbody`), /unknown tag/);
    }
});

test('preserves BOM handling, body whitespace, CRLF and documents without front matter', () => {
    for (const raw of ['', 'plain body\n', '\uFEFFplain body\n', '----\nbody', '\n---\ntitle: body content\n---']) {
        assert.deepEqual(parseYamlFrontMatter(raw), { data: {}, content: raw.replace(/^\uFEFF/, '') });
    }
    assert.deepEqual(parseYamlFrontMatter('\uFEFF---\r\ntitle: safe\r\n---\r\n\r\nbody\r\n'), {
        data: { title: 'safe' }, content: '\r\nbody\r\n',
    });
    assert.deepEqual(parseYamlFrontMatter(Buffer.from('---\ntitle: safe\n---\nbody')), {
        data: { title: 'safe' }, content: 'body',
    });
    assert.deepEqual(parseYamlFrontMatter('---\ntitle: safe'), { data: { title: 'safe' }, content: '' });
    assert.throws(() => parseYamlFrontMatter(null), /must be a string or buffer/);
});

test('preserves YAML block scalar chomping and rejects non-mapping metadata', () => {
    assert.equal(parseYamlFrontMatter('---\ndescription: |+\n  text\n\n\n---\nbody').data.description, 'text\n\n');
    assert.equal(parseYamlFrontMatter('---\ndescription: |-\n  text\n---\nbody').data.description, 'text');
    for (const scalar of ['plain scalar', '[one, two]', 'false', '2026-11-30', '!!binary SGVsbG8=']) {
        assert.throws(() => parseYamlFrontMatter(`---\n${scalar}\n---\nbody`), /must be a mapping/);
    }
});

async function withFixture(run) {
    const root = mkdtempSync(join(tmpdir(), 'yaml-frontmatter-test-'));
    const marker = join(root, 'executed');
    const withMarkerEnvironment = async (runWithMarker) => {
        const previous = process.env.YAML_FRONTMATTER_TEST_MARKER;
        process.env.YAML_FRONTMATTER_TEST_MARKER = marker;
        try {
            return await runWithMarker();
        } finally {
            if (previous === undefined) delete process.env.YAML_FRONTMATTER_TEST_MARKER;
            else process.env.YAML_FRONTMATTER_TEST_MARKER = previous;
        }
    };
    const write = (relative, content) => {
        const target = join(root, relative);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
        return target;
    };
    for (const file of [...validators, ...generators, '_yaml-frontmatter.js', '_yaml-frontmatter-language.js', '_drawio-asset-id.js']) {
        const target = join(root, 'src/_scripts', file);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(__dirname, file), target);
    }
    write(docPath, benign);
    write(newsPath, benign);
    const runScript = (script, args = []) => {
        const result = spawnSync(process.execPath, [join(root, 'src/_scripts', script), ...args], {
            cwd: root, encoding: 'utf8',
            env: {
                ...process.env, NODE_PATH: process.env.NODE_PATH || join(repoRoot, 'node_modules'), GITHUB_ACTIONS: 'true',
                GITHUB_STEP_SUMMARY: '', PR_AUTHOR: 'octocat', TODAY: '2026-11-30',
                YAML_FRONTMATTER_TEST_MARKER: marker,
            },
        });
        if (result.error) throw result.error;
        return { ...result, output: result.stdout + result.stderr };
    };
    const runFeed = async () => {
        write('generated/docusaurus-plugin-content-docs/default/site-docs-safe.json', JSON.stringify({
            id: '000123', title, description, source: `@site/${docPath}`, permalink: '/docs/ref-arch/safe',
            frontMatter: { slug: '/ref-arch/safe', last_update: { date: '2026-11-30' } },
        }));
        await withMarkerEnvironment(() => createDocsFeed({
            siteDir: root, generatedFilesDir: join(root, 'generated'),
            siteConfig: {
                url: 'https://example.test', baseUrl: '/', title: 'Test site',
                organizationName: 'Test organization', favicon: 'favicon.ico',
            },
        }).postBuild({ outDir: join(root, 'out') }));
        return readFileSync(join(root, 'out/docs/ref-arch/rss.xml'), 'utf8');
    };
    try {
        return await run({ root, marker, write, runScript, runFeed, withMarkerEnvironment });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test('hostile fixture writes its marker when intentionally executed and restores the feed environment', async () => {
    await withFixture(async ({ marker, write, runScript, withMarkerEnvironment }) => {
        write('src/_scripts/_marker-control.js', maliciousPayload);
        const result = runScript('_marker-control.js');
        assert.equal(result.status, 0, result.output);
        assert.equal(readFileSync(marker, 'utf8'), 'executed');
        rmSync(marker);

        const previous = process.env.YAML_FRONTMATTER_TEST_MARKER;
        await withMarkerEnvironment(() => {
            assert.equal(process.env.YAML_FRONTMATTER_TEST_MARKER, marker);
            writeFileSync(process.env.YAML_FRONTMATTER_TEST_MARKER, 'executed');
        });
        assert.equal(readFileSync(marker, 'utf8'), 'executed');
        assert.equal(process.env.YAML_FRONTMATTER_TEST_MARKER, previous);
        rmSync(marker);
        await assert.rejects(withMarkerEnvironment(() => { throw new Error('Fixture failure'); }), /Fixture failure/);
        assert.equal(process.env.YAML_FRONTMATTER_TEST_MARKER, previous);
    });
});

test('all three validators consume benign YAML and keep their field checks', async () => {
    await withFixture(({ write, runScript }) => {
        for (const validator of validators) {
            const result = runScript(validator, [docPath]);
            assert.equal(result.status, 0, `${validator}: ${result.output}`);
            assert.match(result.output, /Checked \*\*1\*\*/);
        }
        write(docPath, benign.replace('contributors: [octocat]', 'contributors: [I012345]'));
        const result = runScript('_check-contributor-ids.js', [docPath]);
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /contributor `I012345`/);
    });
});

test('JSON generators and the feed preserve benign metadata, dates and body excerpts', async () => {
    await withFixture(async ({ root, runScript, runFeed }) => {
        for (const generator of generators) {
            const result = runScript(generator);
            assert.equal(result.status, 0, `${generator}: ${result.output}`);
        }
        assert.deepEqual(JSON.parse(readFileSync(join(root, 'src/data/ref-arch-updates.json'), 'utf8')), [{
            id: '000123', title, description, author: 'octocat', date: '2026-11-30',
            permalink: '/docs/ref-arch/safe', formattedDate: 'November 30, 2026',
        }]);
        assert.deepEqual(JSON.parse(readFileSync(join(root, 'src/data/latest-news.json'), 'utf8')), [{
            id: '2026-11-30-safe-news', title, description, date: '2026-11-30', authors: ['octocat'],
            authorNames: ['octocat'],
            permalink: '/news/2026/11/30/safe-news', image: null, formattedDate: 'November 30, 2026',
        }]);
        const rss = await runFeed();
        assert.match(rss, /<item>/);
        assert.match(rss, /Body heading Body excerpt with a link\./);
        assert.doesNotMatch(rss, /contributors:/);
        assert.match(rss, /Mon, 30 Nov 2026 00:00:00 GMT/);
    });
});

for (const kind of ['JavaScript header', 'unsafe YAML tag']) {
    test(`all six consumers reject ${kind} without executing code or emitting its data`, async () => {
        await withFixture(async ({ root, marker, write, runScript, runFeed }) => {
            const malicious = kind === 'JavaScript header'
                ? `---js\n${maliciousPayload}\n---\nMalicious body`
                : `---\ntitle: !!js/function "function () { return 'executed'; }"\n---\nMalicious body`;
            write(docPath, malicious);
            write(newsPath, malicious);
            for (const validator of validators) {
                const result = runScript(validator, [docPath]);
                // Contributor IDs delegates parse errors to the front matter validators.
                assert.equal(result.status, validator === '_check-contributor-ids.js' ? 0 : 1, result.output);
                if (validator === '_check-contributor-ids.js') assert.match(result.output, /Checked \*\*0\*\*/);
                else assert.match(result.output, /Could not parse front matter/);
                assert.equal(existsSync(marker), false);
            }
            const updates = runScript('_generate-ref-arch-updates.js');
            assert.equal(updates.status, 0, updates.output);
            assert.match(updates.output, /skipping/);
            assert.deepEqual(JSON.parse(readFileSync(join(root, 'src/data/ref-arch-updates.json'), 'utf8')), []);
            const news = runScript('_generate-latest-news.js');
            assert.equal(news.status, 1, news.output);
            assert.equal(existsSync(join(root, 'src/data/latest-news.json')), false);
            const rss = await runFeed();
            assert.doesNotMatch(rss, /<item>|Malicious body|executed/);
            assert.equal(existsSync(marker), false);
        });
    });
}
