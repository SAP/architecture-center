const { createHash } = require('node:crypto');
const { appendFileSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } = require('node:fs');
const { basename, dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');

const MANIFEST_NAME = 'deployment-manifest.json';
const LIMITS = Object.freeze({
    maxFiles: 20000,
    maxFileBytes: 25 * 1024 * 1024,
    maxTotalBytes: 1024 * 1024 * 1024,
    maxManifestBytes: 16 * 1024 * 1024,
    maxDepth: 32,
});
const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const isDigest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function validateRelativePath(filePath) {
    if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 ||
        isAbsolute(filePath) || /^[A-Za-z]:/.test(filePath) || /[\\\u0000-\u001f\u007f-\u009f]/.test(filePath)) {
        throw new Error('Artifact contains an unsafe relative path.');
    }
    const components = filePath.split('/');
    if (components.some((part) => !part || part === '.' || part === '..') || components.length > LIMITS.maxDepth) {
        throw new Error('Artifact contains an unsafe relative path.');
    }
}

function regularDirectory(directory) {
    if (!lstatSync(directory).isDirectory()) throw new Error('Artifact directory must be a regular directory without symlinks.');
    return realpathSync(directory);
}

function inspectSite(siteDirectory) {
    const root = regularDirectory(siteDirectory);
    const files = [];
    const directories = new Set();
    let totalBytes = 0;
    let entries = 0;

    function visit(directory, parent = '') {
        for (const name of readdirSync(directory).sort()) {
            const filePath = parent ? parent + '/' + name : name;
            validateRelativePath(filePath);
            if (!parent && ['_worker.js', 'functions'].includes(name.toLowerCase())) {
                throw new Error('Static site artifacts must not contain a root _worker.js or Pages Functions content.');
            }
            if (++entries > LIMITS.maxFiles * 2) throw new Error('Artifact contains too many filesystem entries.');
            const absolutePath = join(directory, name);
            const stat = lstatSync(absolutePath);
            if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
                throw new Error('Artifact contains a symlink or a non-regular filesystem entry.');
            }
            if (realpathSync(absolutePath) !== join(root, ...filePath.split('/'))) {
                throw new Error('Artifact path escapes its static site directory.');
            }
            if (stat.isDirectory()) {
                directories.add(filePath);
                visit(absolutePath, filePath);
            } else {
                if (stat.size > LIMITS.maxFileBytes) throw new Error('Artifact file exceeds the 25 MiB static file limit.');
                totalBytes += stat.size;
                if (totalBytes > LIMITS.maxTotalBytes) throw new Error('Artifact exceeds the 1 GiB total size limit.');
                if (files.length >= LIMITS.maxFiles) throw new Error('Artifact exceeds the static file count limit.');
                files.push({ path: filePath, size: stat.size, sha256: sha256(readFileSync(absolutePath)) });
            }
        }
    }
    visit(root);
    for (const required of ['index.html', '_headers']) {
        const file = files.find(({ path }) => path === required);
        if (!file || file.size === 0) throw new Error('Static site artifact requires a nonempty ' + required + '.');
    }
    return { files: files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0), directories };
}

// Directories justified by at least one file. Creation and verification both
// derive expected directories from the file list through this single helper, so
// a manifest that was accepted at creation can never be rejected at verification
// (or the reverse) over an empty, file-less directory.
function coveredDirectories(files) {
    const covered = new Set();
    for (const file of files) {
        const components = file.path.split('/');
        for (let index = 1; index < components.length; index++) covered.add(components.slice(0, index).join('/'));
    }
    return covered;
}

function createManifest(siteDirectory, manifestPath) {
    const { files, directories } = inspectSite(siteDirectory);
    // Reject empty directories at creation so the build fails fast and locally
    // instead of passing creation and then failing verification after upload.
    const covered = coveredDirectories(files);
    const empty = [...directories].filter((directory) => !covered.has(directory)).sort();
    if (empty.length) throw new Error('Static site build must not contain empty directories: ' + empty.join(', '));
    const canonicalManifest = join(realpathSync(dirname(resolve(manifestPath))), basename(manifestPath));
    const manifestRelative = relative(realpathSync(siteDirectory), canonicalManifest);
    if (!manifestRelative || (manifestRelative !== '..' && !manifestRelative.startsWith('..' + sep) && !isAbsolute(manifestRelative))) {
        throw new Error('The deployment manifest must be outside the static site directory.');
    }
    const content = JSON.stringify({ version: 1, files }) + '\n';
    if (Buffer.byteLength(content) > LIMITS.maxManifestBytes) throw new Error('Deployment manifest exceeds its size limit.');
    // Never follow or replace a pre-existing manifest entry from the checkout.
    writeFileSync(manifestPath, content, { flag: 'wx', mode: 0o644 });
    return sha256(content);
}

function validateArtifactReference({ artifactId, artifactDigest, manifestDigest }) {
    if (typeof artifactId !== 'string' || !/^[1-9][0-9]*$/.test(artifactId) ||
        !Number.isSafeInteger(Number(artifactId))) throw new Error('Missing or invalid build artifact ID.');
    if (!isDigest(artifactDigest)) throw new Error('Missing or invalid build archive digest.');
    if (!isDigest(manifestDigest)) throw new Error('Missing or invalid build manifest digest.');
}

function verifyArtifact(artifactDirectory, expectedManifestDigest) {
    if (!isDigest(expectedManifestDigest)) throw new Error('Missing or invalid trusted manifest digest.');
    const root = regularDirectory(artifactDirectory);
    if (JSON.stringify(readdirSync(root).sort()) !== JSON.stringify(['build', MANIFEST_NAME])) {
        throw new Error('Artifact must contain only the build directory and its deployment manifest.');
    }
    const manifestPath = join(root, MANIFEST_NAME);
    const stat = lstatSync(manifestPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > LIMITS.maxManifestBytes) {
        throw new Error('Deployment manifest must be a bounded regular file without symlinks.');
    }
    const content = readFileSync(manifestPath);
    if (sha256(content) !== expectedManifestDigest) throw new Error('Deployment manifest digest does not match the trusted build output.');
    const manifest = JSON.parse(content.toString('utf8'));
    if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files) ||
        manifest.files.length > LIMITS.maxFiles || Object.keys(manifest).sort().join(',') !== 'files,version') {
        throw new Error('Invalid deployment manifest schema.');
    }
    let previousPath = '';
    let totalBytes = 0;
    for (const file of manifest.files) {
        if (!file || Object.keys(file).sort().join(',') !== 'path,sha256,size') throw new Error('Invalid deployment file record.');
        validateRelativePath(file.path);
        if (file.path <= previousPath || !isDigest(file.sha256) || !Number.isSafeInteger(file.size) ||
            file.size < 0 || file.size > LIMITS.maxFileBytes) throw new Error('Invalid deployment file record.');
        previousPath = file.path;
        totalBytes += file.size;
        if (totalBytes > LIMITS.maxTotalBytes) throw new Error('Deployment manifest exceeds the total size limit.');
    }
    const expectedDirectories = coveredDirectories(manifest.files);
    const actual = inspectSite(join(root, 'build'));
    if (actual.files.length !== manifest.files.length || actual.files.some((file, index) => {
        const expected = manifest.files[index];
        return file.path !== expected.path || file.size !== expected.size || file.sha256 !== expected.sha256;
    }) ||
        [...actual.directories].some((directory) => !expectedDirectories.has(directory))) {
        throw new Error('Static site content differs from the trusted build manifest (changed, missing, or extra content).');
    }
    return actual.files.length;
}

function main(args = process.argv.slice(2), env = process.env) {
    const [command, ...paths] = args;
    if (command === 'create' && paths.length === 2) {
        const digest = createManifest(...paths);
        if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, 'manifest-sha256=' + digest + '\n');
        console.log('Created static site manifest.');
    } else if (command === 'validate-reference' && paths.length === 0) {
        validateArtifactReference({ artifactId: env.BUILD_ARTIFACT_ID, artifactDigest: env.BUILD_ARTIFACT_DIGEST, manifestDigest: env.BUILD_MANIFEST_DIGEST });
        console.log('Validated exact build artifact reference.');
    } else if (command === 'verify' && paths.length === 1) {
        const count = verifyArtifact(paths[0], env.BUILD_MANIFEST_DIGEST);
        console.log('Verified static site artifact (' + count + ' files).');
    } else {
        throw new Error('Usage: check-deployment-artifact.js create <build> <manifest> | validate-reference | verify <artifact-directory>');
    }
}

if (require.main === module) {
    try { main(); } catch (error) {
        console.error('Deployment artifact check failed: ' + String(error.message).replace(/[\r\n]+/g, ' '));
        process.exitCode = 1;
    }
}

module.exports = { LIMITS, MANIFEST_NAME, createManifest, inspectSite, validateArtifactReference, verifyArtifact };
