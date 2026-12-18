const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { LIMITS, MANIFEST_NAME, createManifest, inspectSite, validateArtifactReference, verifyArtifact } = require('./check-deployment-artifact');

const hash = (content) => createHash('sha256').update(content).digest('hex');

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'deployment-artifact-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const artifact = join(root, 'artifact');
    const build = join(artifact, 'build');
    const manifest = join(artifact, MANIFEST_NAME);
    mkdirSync(join(build, 'assets', 'files'), { recursive: true });
    writeFileSync(join(build, 'index.html'), '<!doctype html><html>static site</html>');
    writeFileSync(join(build, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n');
    writeFileSync(join(build, 'assets', 'files', 'architecture-137800-aabbcc.drawio'), '<mxfile/>');
    writeFileSync(join(build, 'assets', 'files', 'architecture.svg'), '<svg/>');
    return { root, artifact, build, manifest, create: () => createManifest(build, manifest) };
}

test('accepts a valid static artifact, including Draw.io assets and hidden static files', (t) => {
    const f = fixture(t);
    mkdirSync(join(f.build, '.well-known'));
    writeFileSync(join(f.build, '.well-known', 'security.txt'), 'Contact: security@example.invalid');
    const digest = f.create();
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.equal(verifyArtifact(f.artifact, digest), 5);
    assert.equal(existsSync(join(f.build, 'assets/files/architecture-137800-aabbcc.drawio')), true);
});

test('rejects an empty directory at creation, matching what verification rejects', (t) => {
    const f = fixture(t);
    // A build with no empty directories creates and verifies cleanly.
    const digest = f.create();
    assert.equal(verifyArtifact(f.artifact, digest), 4);
    rmSync(f.manifest);
    // Introduce a file-less directory. Creation must now fail fast and locally
    // rather than succeed and leave verification to reject it after upload.
    mkdirSync(join(f.build, 'assets', 'empty-section'), { recursive: true });
    assert.throws(() => f.create(), /must not contain empty directories/);
    // Create and verify agree: a manifest that omits the empty directory (as the
    // old creation path silently did) is still rejected by verification.
    const legacyManifest = JSON.stringify({ version: 1, files: inspectSite(f.build).files }) + '\n';
    writeFileSync(f.manifest, legacyManifest);
    assert.throws(() => verifyArtifact(f.artifact, hash(legacyManifest)), /changed, missing, or extra content/);
});

test('manifest bytes are deterministic for equivalent content', (t) => {
    const a = fixture(t);
    const b = fixture(t);
    assert.equal(a.create(), b.create());
    assert.deepEqual(readFileSync(a.manifest), readFileSync(b.manifest));
});

test('rejects changed content of the same length', (t) => {
    const f = fixture(t);
    const digest = f.create();
    writeFileSync(join(f.build, 'assets/files/architecture.svg'), '<SVG/>');
    assert.throws(() => verifyArtifact(f.artifact, digest), /differs from the trusted build manifest/);
});

test('rejects a changed manifest even when it describes the tampered content', (t) => {
    const f = fixture(t);
    const digest = f.create();
    writeFileSync(join(f.build, 'assets/files/architecture.svg'), '<SVG/>');
    rmSync(f.manifest);
    f.create();
    assert.throws(() => verifyArtifact(f.artifact, digest), /manifest digest does not match/);
});

for (const required of ['index.html', '_headers']) {
    for (const empty of [false, true]) {
        test('rejects a ' + (empty ? 'blank ' : 'missing ') + required + ' before upload or deployment', (t) => {
            const f = fixture(t);
            const digest = f.create();
            if (empty) writeFileSync(join(f.build, required), '');
            else rmSync(join(f.build, required));
            assert.throws(() => verifyArtifact(f.artifact, digest), /requires a nonempty/);
            assert.throws(() => createManifest(f.build, join(f.root, 'new-manifest.json')), /requires a nonempty/);
        });
    }
}

for (const mutation of ['missing', 'extra', 'empty-directory']) {
    test('rejects ' + mutation + ' content in the downloaded build', (t) => {
        const f = fixture(t);
        const digest = f.create();
        if (mutation === 'missing') rmSync(join(f.build, 'assets/files/architecture.svg'));
        else if (mutation === 'extra') writeFileSync(join(f.build, 'unexpected.js'), 'extra script');
        else mkdirSync(join(f.build, 'unexpected'));
        assert.throws(() => verifyArtifact(f.artifact, digest), /differs from the trusted build manifest/);
    });
}

for (const name of ['_worker.js', 'functions', '_WORKER.JS']) {
    for (const directory of [false, true]) {
        test('rejects root ' + name + ' as a ' + (directory ? 'directory' : 'file') + ', even from the builder', (t) => {
            const f = fixture(t);
            const digest = f.create();
            if (directory) mkdirSync(join(f.build, name));
            else writeFileSync(join(f.build, name), 'export default { fetch() {} };');
            assert.throws(() => verifyArtifact(f.artifact, digest), /root _worker.js or Pages Functions/);
            assert.throws(() => createManifest(f.build, join(f.root, 'new-manifest.json')), /root _worker.js or Pages Functions/);
        });
    }
}

for (const linked of ['file', 'directory', 'manifest', 'build', 'artifact']) {
    test('rejects a symlinked ' + linked + ' without following it outside the artifact', (t) => {
        const f = fixture(t);
        const digest = f.create();
        const outside = join(f.root, 'outside');
        mkdirSync(outside);
        writeFileSync(join(outside, 'preserved'), 'outside content');
        let path;
        let target;
        if (linked === 'file') { path = join(f.build, 'assets/files/architecture.svg'); target = join(outside, 'preserved'); }
        if (linked === 'directory') { path = join(f.build, 'assets'); target = outside; }
        if (linked === 'manifest') { path = f.manifest; target = join(outside, 'preserved'); }
        if (linked === 'build') { path = f.build; target = outside; }
        if (linked === 'artifact') { path = f.artifact; target = outside; }
        rmSync(path, { recursive: true, force: true });
        symlinkSync(target, path);
        assert.throws(() => verifyArtifact(f.artifact, digest), /symlink|regular/);
        assert.equal(readFileSync(join(outside, 'preserved'), 'utf8'), 'outside content');
    });
}

test('rejects a dangling symlink and extra artifact envelope entries', (t) => {
    const f = fixture(t);
    const digest = f.create();
    symlinkSync(join(f.root, 'missing'), join(f.build, 'dangling'));
    assert.throws(() => verifyArtifact(f.artifact, digest), /symlink/);
    rmSync(join(f.build, 'dangling'));
    writeFileSync(join(f.artifact, '_worker.js'), 'unexpected envelope code');
    assert.throws(() => verifyArtifact(f.artifact, digest), /only the build directory/);
});

for (const path of ['../outside', '/outside', 'assets/../../outside', 'C:/outside', 'assets\\outside', './index.html', 'assets//outside', 'line\nbreak']) {
    test('rejects an unsafe manifest path: ' + JSON.stringify(path), (t) => {
        const f = fixture(t);
        f.create();
        const manifest = { version: 1, files: [{ path, size: 1, sha256: hash('x') }] };
        const content = JSON.stringify(manifest);
        writeFileSync(f.manifest, content);
        assert.throws(() => verifyArtifact(f.artifact, hash(content)), /unsafe relative path/);
    });
}

test('bounds individual static files before reading their content', (t) => {
    const f = fixture(t);
    const large = join(f.build, 'large.dat');
    writeFileSync(large, '');
    truncateSync(large, LIMITS.maxFileBytes + 1);
    assert.throws(() => inspectSite(f.build), /25 MiB/);
});

test('rejects a manifest that exceeds total size, file count, or has duplicate paths', (t) => {
    const f = fixture(t);
    f.create();
    const cases = [
        Array.from({ length: 42 }, (_, i) => ({ path: String(i).padStart(3, '0'), size: LIMITS.maxFileBytes, sha256: hash('x') })),
        Array.from({ length: LIMITS.maxFiles + 1 }, (_, i) => ({ path: String(i), size: 1, sha256: hash('x') })),
        [{ path: 'same', size: 1, sha256: hash('x') }, { path: 'same', size: 1, sha256: hash('x') }],
    ];
    for (const files of cases) {
        const content = JSON.stringify({ version: 1, files });
        writeFileSync(f.manifest, content);
        assert.throws(() => verifyArtifact(f.artifact, hash(content)), /size limit|manifest schema|file record/);
    }
});

test('creation refuses a manifest inside the build or a pre-existing symlink', (t) => {
    const f = fixture(t);
    assert.throws(() => createManifest(f.build, join(f.build, MANIFEST_NAME)), /outside/);
    const outside = join(f.root, 'preserved');
    writeFileSync(outside, 'preserved');
    symlinkSync(outside, f.manifest);
    assert.throws(f.create, /EEXIST/);
    assert.equal(readFileSync(outside, 'utf8'), 'preserved');
});

test('requires one exact artifact ID and both trusted digest outputs before downloading', () => {
    const valid = { artifactId: '123456', artifactDigest: 'a'.repeat(64), manifestDigest: 'b'.repeat(64) };
    assert.doesNotThrow(() => validateArtifactReference(valid));
    for (const artifactId of [undefined, '', '0', '123,456', '123garbage', '-1', '1.2', '99999999999999999999']) {
        assert.throws(() => validateArtifactReference({ ...valid, artifactId }), /artifact ID/);
    }
    for (const key of ['artifactDigest', 'manifestDigest']) {
        for (const value of [undefined, '', 'sha256:' + 'a'.repeat(64), 'x'.repeat(64)]) {
            assert.throws(() => validateArtifactReference({ ...valid, [key]: value }), /digest/);
        }
    }
});

test('CLI exports the manifest digest as a real GitHub output line and fails closed on tampering', (t) => {
    const f = fixture(t);
    const output = join(f.root, 'github-output');
    const helper = join(__dirname, 'check-deployment-artifact.js');
    const created = spawnSync(process.execPath, [helper, 'create', f.build, f.manifest], {
        encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output },
    });
    assert.equal(created.status, 0, created.stderr);
    const match = /^manifest-sha256=([a-f0-9]{64})\n$/.exec(readFileSync(output, 'utf8'));
    assert.ok(match);
    writeFileSync(join(f.build, 'index.html'), 'tampered');
    const checked = spawnSync(process.execPath, [helper, 'verify', f.artifact], {
        encoding: 'utf8', env: { ...process.env, BUILD_MANIFEST_DIGEST: match[1] },
    });
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /differs from the trusted build manifest/);
});
