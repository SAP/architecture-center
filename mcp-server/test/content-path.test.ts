import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveContentPath } from "../src/content-path.js";

describe("resolveContentPath", () => {
    let tmp: string;

    /** Creates <tmp>/<name>/ as a fake package root, optionally with sibling repo docs and a bundle. */
    function makePackage(name: string, opts: { repoDocs?: boolean; bundle?: boolean; underNodeModules?: boolean }) {
        const base = path.join(tmp, name);
        const root = opts.underNodeModules
            ? path.join(base, "node_modules", "sap-architecture-center-mcp")
            : path.join(base, "mcp-server");
        fs.mkdirSync(root, { recursive: true });
        if (opts.repoDocs) fs.mkdirSync(path.join(base, opts.underNodeModules ? "node_modules/docs/ref-arch" : "docs/ref-arch"), { recursive: true });
        if (opts.bundle) fs.mkdirSync(path.join(root, "content", "ref-arch"), { recursive: true });
        return {
            root: fs.realpathSync(root),
            repoDocs: path.join(fs.realpathSync(base), "docs", "ref-arch"),
            bundle: path.join(fs.realpathSync(root), "content", "ref-arch")
        };
    }

    before(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "content-path-"));
    });

    after(() => {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it("prefers an explicit DOCS_PATH over everything else", () => {
        const pkg = makePackage("explicit", { repoDocs: true, bundle: true });
        const custom = path.join(tmp, "custom-docs");
        fs.mkdirSync(custom);

        const result = resolveContentPath({ DOCS_PATH: custom }, pkg.root);

        assert.deepEqual(result, { path: custom, source: "DOCS_PATH" });
    });

    it("resolves a relative DOCS_PATH against the working directory", () => {
        const pkg = makePackage("relative", { bundle: true });
        const custom = path.join(tmp, "rel-docs");
        fs.mkdirSync(custom);

        const result = resolveContentPath({ DOCS_PATH: path.relative(process.cwd(), custom) }, pkg.root);

        assert.equal(fs.realpathSync(result.path), fs.realpathSync(custom));
    });

    it("uses the repository docs over a stale bundle when developing in a checkout", () => {
        const pkg = makePackage("checkout", { repoDocs: true, bundle: true });

        const result = resolveContentPath({}, pkg.root);

        assert.deepEqual(result, { path: pkg.repoDocs, source: "repository" });
    });

    it("uses the bundled content for a standalone install", () => {
        const pkg = makePackage("installed", { bundle: true, underNodeModules: true });

        assert.deepEqual(resolveContentPath({}, pkg.root), { path: pkg.bundle, source: "bundled" });
    });

    it("does not mistake a sibling folder of node_modules/ for repository docs", () => {
        const pkg = makePackage("installed-with-docs", { repoDocs: true, bundle: true, underNodeModules: true });

        assert.equal(resolveContentPath({}, pkg.root).source, "bundled");
    });

    it("falls back to the bundle outside a checkout without repository docs", () => {
        const pkg = makePackage("bundle-only", { bundle: true });

        assert.equal(resolveContentPath({}, pkg.root).source, "bundled");
    });

    it("treats an empty DOCS_PATH as unset", () => {
        const pkg = makePackage("empty", { bundle: true });

        assert.equal(resolveContentPath({ DOCS_PATH: "  " }, pkg.root).source, "bundled");
    });

    it("explains how to fix it when no content is available", () => {
        const pkg = makePackage("nothing", {});

        assert.throws(() => resolveContentPath({}, pkg.root), /No architecture content found.*DOCS_PATH.*copy-content/s);
    });

    it("fails clearly when DOCS_PATH is missing, a file, or does not exist", () => {
        const pkg = makePackage("bad", { bundle: true });
        const file = path.join(tmp, "a-file.md");
        fs.writeFileSync(file, "x");

        assert.throws(() => resolveContentPath({ DOCS_PATH: file }, pkg.root), /not a directory/);
        assert.throws(() => resolveContentPath({ DOCS_PATH: path.join(tmp, "missing") }, pkg.root), /DOCS_PATH .* does not exist/);
    });

    it("does not silently fall back when DOCS_PATH is invalid", () => {
        const pkg = makePackage("no-fallback", { repoDocs: true, bundle: true });

        assert.throws(() => resolveContentPath({ DOCS_PATH: path.join(tmp, "nope") }, pkg.root), /does not exist/);
    });

    it("finds the repository docs of this checkout by default", () => {
        const result = resolveContentPath({});

        assert.equal(result.source, "repository");
        assert.match(result.path, /docs[\\/]ref-arch$/);
    });
});
