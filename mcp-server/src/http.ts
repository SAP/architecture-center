#!/usr/bin/env node

import { createApp } from "./app.js";
import { loadConfig, type Config } from "./config.js";
import { resolveContentPath, type ResolvedContent } from "./content-path.js";
import { createDefaultProvider } from "./server.js";

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

let config: Config;
try {
    config = loadConfig();
} catch (error) {
    fail(error instanceof Error ? error.message : String(error));
}

let content: ResolvedContent;
try {
    content = resolveContentPath();
} catch (error) {
    fail(`Cannot start: ${error instanceof Error ? error.message : String(error)}`);
}

console.log(`Content source: ${content.source} (${content.path})`);

// One provider for the whole process, so the parsed docs index is built once.
const provider = createDefaultProvider(content.path);

// Index before listening: a server that cannot serve any document must not look healthy.
try {
    const docs = await provider.getAllDocuments();

    if (docs.length === 0) {
        fail(
            `Cannot start: no architecture documents found in ${content.path}. ` +
            "Expected Markdown files with `id` and `title` front matter."
        );
    }

    console.log(`Indexed ${docs.length} documents`);
} catch (error) {
    fail(`Cannot start: failed to index ${content.path}: ${error instanceof Error ? error.message : error}`);
}

const app = createApp(provider, config);

if (config.networkAccessible) {
    console.warn(
        `WARNING: listening on ${config.hosts.join(", ")}, so other machines may be able to ` +
        "reach this server. It has no authentication: anyone who can connect can search the docs."
    );
}

function listen(host: string): void {
    const server = app.listen(config.port, host, () => {
        console.log(`MCP Server listening on ${host.includes(":") ? `[${host}]` : host}:${config.port}`);
    });

    server.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") {
            console.error(
                `Port ${config.port} is already in use. Stop the other process, or choose ` +
                `another port, e.g.: PORT=${config.port + 1} npm start`
            );
            process.exit(1);
        }

        // The IPv6 loopback is optional: some systems have IPv6 disabled.
        if (host === "::1" && (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT")) {
            return;
        }

        console.error(`Cannot listen on ${host}:${config.port}: ${error.message}`);
        process.exit(1);
    });
}

config.hosts.forEach(listen);

console.log(`MCP endpoint URL: ${config.baseUrl}/mcp`);
