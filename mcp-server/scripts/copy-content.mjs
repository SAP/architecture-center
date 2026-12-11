#!/usr/bin/env node
/**
 * Prepares the content snapshot that ships inside the npm package.
 *
 *   ../docs/ref-arch/**\/*.{md,mdx}  ->  content/ref-arch/   (hierarchy preserved)
 *
 * Only Markdown/MDX documents are copied: the MCP server reads nothing else, so
 * images, drawio diagrams and spreadsheets stay out. Drafts and hidden or
 * underscore-prefixed files (ignored by Docusaurus) are skipped. The original
 * documents are never modified. Apache-2.0 license text and an attribution notice
 * are written next to the snapshot.
 *
 * Usage: npm run copy-content
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(packageRoot, "..");
const sourceDir = path.join(repoRoot, "docs", "ref-arch");
const contentDir = path.join(packageRoot, "content");
const targetDir = path.join(contentDir, "ref-arch");

const DOCUMENT = /\.(md|mdx)$/i;
const SKIPPED_DIRS = new Set(["node_modules"]);

function fail(message) {
    console.error(`copy-content: ${message}`);
    process.exit(1);
}

async function findDocuments(directory) {
    const found = [];

    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name.startsWith("_") || SKIPPED_DIRS.has(entry.name)) {
            continue;
        }

        const fullPath = path.join(directory, entry.name);

        if (entry.isDirectory()) {
            found.push(...(await findDocuments(fullPath)));
        } else if (entry.isFile() && DOCUMENT.test(entry.name)) {
            found.push(fullPath);
        }
    }

    return found;
}

function gitCommit() {
    try {
        return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, stdio: ["ignore", "pipe", "ignore"] })
            .toString().trim();
    } catch {
        return undefined;
    }
}

async function main() {
    const sourceStat = await fs.stat(sourceDir).catch(() => undefined);
    if (!sourceStat?.isDirectory()) {
        fail(
            `source content not found at ${sourceDir}. Run this from a checkout of ` +
            "SAP/architecture-center (mcp-server/ must sit next to docs/)."
        );
    }

    const candidates = await findDocuments(sourceDir);
    const eligible = [];
    let drafts = 0;

    for (const file of candidates) {
        const raw = await fs.readFile(file, "utf-8");
        if (matter(raw).data.draft === true) {
            drafts++;
            continue;
        }
        eligible.push({ file, raw });
    }

    if (eligible.length === 0) {
        fail(`no eligible documents found in ${sourceDir} (${candidates.length} candidates, ${drafts} drafts).`);
    }

    // Always start from a clean snapshot: no stale files from earlier runs.
    await fs.rm(contentDir, { recursive: true, force: true });

    let bytes = 0;
    for (const { file, raw } of eligible) {
        const destination = path.join(targetDir, path.relative(sourceDir, file));
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, raw);
        bytes += Buffer.byteLength(raw);
    }

    const license = await fs.readFile(path.join(repoRoot, "LICENSE"), "utf-8")
        .catch(() => fail(`missing ${path.join(repoRoot, "LICENSE")}; cannot ship content without its license.`));
    await fs.writeFile(path.join(contentDir, "LICENSE"), license);

    const commit = gitCommit();
    const createdAt = new Date().toISOString();
    await fs.writeFile(
        path.join(contentDir, "NOTICE.md"),
        [
            "# Content notice",
            "",
            "`ref-arch/` is a snapshot of the reference architecture documents of the SAP Architecture Center",
            "(https://github.com/SAP/architecture-center, `docs/ref-arch/`), copyright 2024 SAP SE or an SAP",
            "affiliate company and architecture-center contributors, licensed under the Apache License 2.0",
            "(see `LICENSE` in this directory).",
            "",
            "Only Markdown documents are included; images and diagrams are not. The snapshot is not updated",
            "automatically. For current content see https://architecture.learning.sap.com.",
            "",
            `- Snapshot created: ${createdAt}`,
            `- Source commit: ${commit ?? "unknown"}`,
            `- Documents: ${eligible.length}`,
            "",
            "## API calls",
            "",
            "The documents may refer to APIs of SAP or third-party products or services. Such API calls are not",
            "licensed under the open source license that governs this content; use of the related products is",
            "subject to the applicable additional agreements with the relevant provider. See `REUSE.toml` in the",
            "source repository for the full statement.",
            ""
        ].join("\n")
    );

    console.log(
        `copy-content: copied ${eligible.length} documents (${(bytes / 1024).toFixed(0)} KiB) ` +
        `to ${path.relative(process.cwd(), targetDir) || targetDir}; skipped ${drafts} draft(s).`
    );
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)));
