const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const fc = require('fast-check');
const { fuzzParameters } = require('./config');
const { LIMITS, MANIFEST_NAME, createManifest, validateArtifactReference, verifyArtifact } = require('../scripts/check-deployment-artifact');

const helper = resolve(__dirname, '../scripts/check-deployment-artifact.js');
const hash = (content) => createHash('sha256').update(content).digest('hex');
const segment = fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'), { minLength: 1, maxLength: 12 })
    .map((characters) => characters.join(''));
const asset = fc.record({
    path: fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => 'assets/' + parts.join('/') + '.txt'),
    content: fc.string({ maxLength: 256 }),
});
const assets = fc.uniqueArray(asset, { selector: (entry) => entry.path, maxLength: 5 });

function fileParameters(extra = {}) {
    const budget = fuzzParameters();
    return fuzzParameters({ numRuns: Math.max(1, Math.ceil(budget.numRuns / 10)), ...extra });
}

function withArtifact(entries, run) {
    const root = mkdtempSync(join(tmpdir(), 'architecture-artifact-fuzz-'));
    try {
        const artifact = join(root, 'artifact');
        const build = join(artifact, 'build');
        const manifest = join(artifact, MANIFEST_NAME);
        mkdirSync(build, { recursive: true });
        const files = [
            { path: 'index.html', content: '<!doctype html><html>Static site</html>' },
            { path: '_headers', content: '/*\n  X-Content-Type-Options: nosniff\n' },
            ...entries,
        ];
        for (const file of files) {
            // Generated names are bounded lowercase segments, rooted in this
            // disposable fixture. Hostile manifest paths are never written.
            const target = join(build, file.path);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, file.content);
        }
        return run({ root, artifact, build, manifest, files });
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test('Artifact fuzz: generated static sites round-trip with independently checked digests', () => {
    fc.assert(fc.property(assets, (entries) => withArtifact(entries, (fixture) => {
        const digest = createManifest(fixture.build, fixture.manifest);
        const bytes = readFileSync(fixture.manifest);
        assert.equal(digest, hash(bytes));
        assert.equal(verifyArtifact(fixture.artifact, digest), fixture.files.length);
        const records = JSON.parse(bytes).files;
        assert.deepEqual(records, fixture.files.map((file) => ({
            path: file.path, size: Buffer.byteLength(file.content), sha256: hash(file.content),
        })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    })), fileParameters());
});

test('Artifact fuzz: manifest identity is independent of file insertion order', () => {
    fc.assert(fc.property(assets, (entries) => {
        const first = withArtifact(entries, (f) => {
            createManifest(f.build, f.manifest);
            return readFileSync(f.manifest, 'utf8');
        });
        const second = withArtifact([...entries].reverse(), (f) => {
            createManifest(f.build, f.manifest);
            return readFileSync(f.manifest, 'utf8');
        });
        assert.equal(first, second);
    }), fileParameters());
});

test('Artifact fuzz: only the trusted manifest digest authorizes artifact verification', () => {
    fc.assert(fc.property(assets, (entries) => withArtifact(entries, (fixture) => {
        const trusted = createManifest(fixture.build, fixture.manifest);
        const wrong = (trusted[0] === '0' ? '1' : '0') + trusted.slice(1);
        assert.throws(() => verifyArtifact(fixture.artifact, wrong), /does not match the trusted build output/);
        // A whitespace-only edit preserves JSON semantics but changes its identity.
        const bytes = readFileSync(fixture.manifest);
        writeFileSync(fixture.manifest, Buffer.concat([bytes, Buffer.from(' ')]));
        assert.throws(() => verifyArtifact(fixture.artifact, trusted), /does not match the trusted build output/);
    })), fileParameters({ examples: [[[]]] }));
});

const unsafePaths = fc.oneof(
    segment.map((suffix) => '../' + suffix),
    segment.map((suffix) => '/absolute/' + suffix),
    segment.map((suffix) => 'C:/' + suffix),
    segment.map((suffix) => 'assets\\' + suffix),
    segment.map((suffix) => 'assets//' + suffix),
    segment.map((suffix) => 'assets/./' + suffix),
    segment.map((suffix) => 'assets/../../' + suffix),
    fc.integer({ min: 0, max: 31 }).map((code) => 'assets/control' + String.fromCharCode(code)),
    fc.constant('x'.repeat(4097)),
    fc.constant(Array.from({ length: LIMITS.maxDepth + 1 }, () => 'x').join('/')),
);

test('Artifact fuzz: unsafe paths are rejected even when the manifest digest is trusted', () => {
    fc.assert(fc.property(unsafePaths, (path) => withArtifact([], (fixture) => {
        const content = JSON.stringify({ version: 1, files: [{ path, size: 1, sha256: hash('x') }] });
        writeFileSync(fixture.manifest, content);
        assert.throws(() => verifyArtifact(fixture.artifact, hash(content)), /unsafe relative path/);
    })), fileParameters({ examples: [['../outside'], ['assets\\outside'], ['assets/line\nbreak']] }));
});

const manifestMutations = [
    'top-level-extra', 'version', 'files-object', 'record-extra', 'record-missing',
    'negative-size', 'fractional-size', 'overflow-size', 'bad-digest',
    'duplicate', 'unsorted', 'extra-record', 'missing-record',
];

test('Artifact fuzz: schema, ordering and content checks remain effective with a recomputed manifest digest', () => {
    fc.assert(fc.property(fc.constantFrom(...manifestMutations), assets, (mutation, entries) => withArtifact(entries, (fixture) => {
        createManifest(fixture.build, fixture.manifest);
        const manifest = JSON.parse(readFileSync(fixture.manifest, 'utf8'));
        const record = manifest.files[0];
        if (mutation === 'top-level-extra') manifest.unexpected = true;
        if (mutation === 'version') manifest.version = 2;
        if (mutation === 'files-object') manifest.files = {};
        if (mutation === 'record-extra') record.unexpected = true;
        if (mutation === 'record-missing') delete record.size;
        if (mutation === 'negative-size') record.size = -1;
        if (mutation === 'fractional-size') record.size = 0.5;
        if (mutation === 'overflow-size') record.size = LIMITS.maxFileBytes + 1;
        if (mutation === 'bad-digest') record.sha256 = 'g'.repeat(64);
        if (mutation === 'duplicate') manifest.files.splice(1, 0, { ...record });
        if (mutation === 'unsorted') manifest.files.reverse();
        if (mutation === 'extra-record') manifest.files.push({ path: 'z-unexpected.txt', size: 1, sha256: hash('x') });
        if (mutation === 'missing-record') manifest.files.pop();
        const content = JSON.stringify(manifest);
        writeFileSync(fixture.manifest, content);
        assert.throws(() => verifyArtifact(fixture.artifact, hash(content)));
    })), fileParameters({ examples: manifestMutations.map((mutation) => [mutation, []]) }));
});

const fileMutations = [
    'same-size-content', 'missing-file', 'extra-file', 'empty-directory',
    'file-symlink', 'directory-symlink', 'manifest-symlink',
    'worker-file', 'functions-directory', 'extra-envelope',
];

test('Artifact fuzz: changed files, symlinks and server-side Pages content cannot pass verification', () => {
    fc.assert(fc.property(fc.constantFrom(...fileMutations), fc.string({ maxLength: 128 }),
        (mutation, content) => withArtifact([{ path: 'assets/document.txt', content }], (fixture) => {
            const digest = createManifest(fixture.build, fixture.manifest);
            const sentinel = join(fixture.root, 'outside-sentinel');
            writeFileSync(sentinel, 'preserved outside content');
            if (mutation === 'same-size-content') {
                // Neither archive identity nor size checks alone detects this.
                const original = readFileSync(join(fixture.build, 'index.html'));
                original[0] ^= 1;
                writeFileSync(join(fixture.build, 'index.html'), original);
            }
            if (mutation === 'missing-file') rmSync(join(fixture.build, 'assets/document.txt'));
            if (mutation === 'extra-file') writeFileSync(join(fixture.build, 'unexpected.txt'), 'new');
            if (mutation === 'empty-directory') mkdirSync(join(fixture.build, 'unlisted-directory'));
            if (mutation === 'file-symlink') {
                rmSync(join(fixture.build, 'assets/document.txt'));
                symlinkSync(sentinel, join(fixture.build, 'assets/document.txt'));
            }
            if (mutation === 'directory-symlink') {
                rmSync(join(fixture.build, 'assets'), { recursive: true });
                symlinkSync(fixture.root, join(fixture.build, 'assets'));
            }
            if (mutation === 'manifest-symlink') {
                rmSync(fixture.manifest);
                symlinkSync(sentinel, fixture.manifest);
            }
            if (mutation === 'worker-file') writeFileSync(join(fixture.build, '_WORKER.JS'), 'export default {}');
            if (mutation === 'functions-directory') mkdirSync(join(fixture.build, 'FuNcTiOnS'));
            if (mutation === 'extra-envelope') writeFileSync(join(fixture.artifact, 'unexpected.txt'), 'new');
            assert.throws(() => verifyArtifact(fixture.artifact, digest));
            assert.equal(readFileSync(sentinel, 'utf8'), 'preserved outside content');
            if (mutation === 'worker-file' || mutation === 'functions-directory') {
                assert.throws(() => createManifest(fixture.build, join(fixture.root, 'second-manifest.json')), /Pages Functions/);
            }
        })), fileParameters({ examples: fileMutations.map((mutation) => [mutation, 'generated content']) }));
});

test('Artifact fuzz: exact positive safe artifact IDs and lowercase SHA-256 outputs are required', () => {
    const validId = fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }).map(String);
    const digest = fc.array(fc.constantFrom(...'0123456789abcdef'), { minLength: 64, maxLength: 64 }).map((chars) => chars.join(''));
    fc.assert(fc.property(validId, digest, digest, (artifactId, artifactDigest, manifestDigest) => {
        const valid = { artifactId, artifactDigest, manifestDigest };
        assert.doesNotThrow(() => validateArtifactReference(valid));
        for (const invalid of ['0', '-' + artifactId, artifactId + ',2', artifactId + ' ', '0' + artifactId, '9007199254740992']) {
            assert.throws(() => validateArtifactReference({ ...valid, artifactId: invalid }), /artifact ID/);
        }
        for (const key of ['artifactDigest', 'manifestDigest']) {
            for (const invalid of [valid[key].slice(1), 'g' + valid[key].slice(1), 'sha256:' + valid[key]]) {
                assert.throws(() => validateArtifactReference({ ...valid, [key]: invalid }), /digest/);
            }
        }
    }), fuzzParameters());
});

test('Artifact fuzz E2E: the actual CLI creates and verifies artifacts, then fails closed on tampering', () => {
    const budget = fuzzParameters();
    fc.assert(fc.property(assets, (entries) => withArtifact(entries, (fixture) => {
        const run = (args, environment = {}) => {
            const result = spawnSync(process.execPath, ['--max-old-space-size=128', helper, ...args], {
                cwd: fixture.root, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
                // Only explicit test data enters the child: never inherit output
                // file paths, NODE_OPTIONS, deployment tokens or CI credentials.
                env: {
                    ...environment,
                    ...(process.env.RUNNER_TRACKING_ID ? { RUNNER_TRACKING_ID: process.env.RUNNER_TRACKING_ID } : {}),
                },
            });
            if (result.error) throw result.error;
            assert.equal(result.signal, null, 'the CLI exceeded its process budget');
            return result;
        };
        const created = run(['create', fixture.build, fixture.manifest]);
        assert.equal(created.status, 0, created.stdout + created.stderr);
        const digest = hash(readFileSync(fixture.manifest));
        const checked = run(['verify', fixture.artifact], { BUILD_MANIFEST_DIGEST: digest });
        assert.equal(checked.status, 0, checked.stdout + checked.stderr);
        assert.match(checked.stdout, /Verified static site artifact/);
        const reference = run(['validate-reference'], {
            BUILD_ARTIFACT_ID: '123', BUILD_ARTIFACT_DIGEST: hash('archive'), BUILD_MANIFEST_DIGEST: digest,
        });
        assert.equal(reference.status, 0, reference.stdout + reference.stderr);
        const badReference = run(['validate-reference'], {
            BUILD_ARTIFACT_ID: '123,456', BUILD_ARTIFACT_DIGEST: hash('archive'), BUILD_MANIFEST_DIGEST: digest,
        });
        assert.equal(badReference.status, 1, badReference.stdout + badReference.stderr);
        const original = readFileSync(join(fixture.build, 'index.html'));
        original[0] ^= 1;
        writeFileSync(join(fixture.build, 'index.html'), original);
        const tampered = run(['verify', fixture.artifact], { BUILD_MANIFEST_DIGEST: digest });
        assert.equal(tampered.status, 1, tampered.stdout + tampered.stderr);
        assert.match(tampered.stderr, /differs from the trusted build manifest/);
    })), fuzzParameters({ numRuns: Math.max(1, Math.ceil(budget.numRuns / 50)) }));
});
