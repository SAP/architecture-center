import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ContentSource = "DOCS_PATH" | "repository" | "bundled";

export interface ResolvedContent {
    path: string;
    source: ContentSource;
}

/** Package root: the parent of both `src/` (development) and `dist/` (built). */
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * Where the docs live, in order of precedence:
 *
 *   1. DOCS_PATH (explicit). A relative path is resolved against the current
 *      working directory; it is the only thing that depends on it.
 *   2. The repository's docs/ref-arch, when running from a checkout (development).
 *      Preferred over the bundle so a stale snapshot left behind by `npm pack`
 *      never shadows the current docs.
 *   3. The snapshot bundled in the package (content/ref-arch), for standalone installs.
 *
 * Throws with an actionable message if the chosen directory is not readable.
 */
export function resolveContentPath(
    env: NodeJS.ProcessEnv = process.env,
    packageRoot: string = PACKAGE_ROOT
): ResolvedContent {
    const explicit = env.DOCS_PATH?.trim();

    if (explicit) {
        const resolved = path.resolve(explicit);
        assertReadableDirectory(resolved, "DOCS_PATH");
        return { path: resolved, source: "DOCS_PATH" };
    }

    // A checkout has the docs next to the package; an installed copy lives in
    // node_modules, where "../docs" would be some unrelated package's folder.
    const repository = path.resolve(packageRoot, "..", "docs", "ref-arch");
    if (!isInstalledPackage(packageRoot) && isDirectory(repository)) {
        assertReadableDirectory(repository, "repository docs");
        return { path: repository, source: "repository" };
    }

    const bundled = path.resolve(packageRoot, "content", "ref-arch");
    if (isDirectory(bundled)) {
        assertReadableDirectory(bundled, "bundled content");
        return { path: bundled, source: "bundled" };
    }

    throw new Error(
        "No architecture content found. Looked for the bundled snapshot at " +
        `${bundled}` +
        (isInstalledPackage(packageRoot) ? "" : ` and the repository docs at ${repository}`) +
        ". Set DOCS_PATH to a directory of reference architecture Markdown files, " +
        "or run `npm run copy-content` to create the bundled snapshot."
    );
}

function isInstalledPackage(packageRoot: string): boolean {
    return packageRoot.split(path.sep).includes("node_modules");
}

function isDirectory(target: string): boolean {
    try {
        return fs.statSync(target).isDirectory();
    } catch {
        return false;
    }
}

function assertReadableDirectory(target: string, label: string): void {
    let stat: fs.Stats;
    try {
        stat = fs.statSync(target);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        throw new Error(
            `${label} "${target}" ${code === "ENOENT" ? "does not exist" : `cannot be read (${code})`}.`
        );
    }

    if (!stat.isDirectory()) {
        throw new Error(`${label} "${target}" is not a directory.`);
    }

    try {
        fs.accessSync(target, fs.constants.R_OK | fs.constants.X_OK);
    } catch {
        throw new Error(`${label} "${target}" is not readable. Check its permissions.`);
    }
}
