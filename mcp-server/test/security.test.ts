import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import http, { type Server } from "node:http";

import { createApp } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import type { ContentProvider } from "../src/content-provider.js";
import { isAllowedOrigin } from "../src/security.js";

const provider: ContentProvider = {
    getAllDocuments: async () => [],
    searchDocuments: async () => [],
    getDocument: async () => undefined
};

const INITIALIZE = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test", version: "0" }
    }
};

/** Starts the app on a random loopback port. Host/Origin headers are set explicitly per request. */
async function start(env: NodeJS.ProcessEnv): Promise<{ server: Server; post: (headers: Record<string, string | null>) => Promise<Response> }> {
    const config: Config = loadConfig(env);
    const server = createApp(provider, config).listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const port = (server.address() as AddressInfo).port;

    return {
        server,
        // fetch() forbids overriding Host/Origin, so use node:http for full control.
        post: headers => rawPost(port, headers)
    };
}

function rawPost(port: number, headers: Record<string, string | null>): Promise<Response> {
    const body = JSON.stringify(INITIALIZE);
    const finalHeaders: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "content-length": String(Buffer.byteLength(body))
    };
    for (const [key, value] of Object.entries(headers)) {
        if (value !== null) finalHeaders[key] = value;
    }

    return new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: finalHeaders, setHost: false }, res => {
            let text = "";
            res.on("data", chunk => (text += chunk));
            res.on("end", () => resolve(new Response(text, { status: res.statusCode })));
        });
        req.on("error", reject);
        req.end(body);
    });
}

describe("local HTTP security (loopback-only)", () => {
    let ctx: Awaited<ReturnType<typeof start>>;

    before(async () => {
        ctx = await start({});
    });

    after(() => {
        ctx.server.close();
    });

    it("accepts requests addressed to localhost, 127.0.0.1 and [::1] without an Origin header", async () => {
        for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "localhost"]) {
            const res = await ctx.post({ host });
            assert.equal(res.status, 200, `Host: ${host}`);
        }
    });

    it("accepts loopback origins (e.g. a local browser-based client)", async () => {
        for (const origin of ["http://localhost:6274", "http://127.0.0.1:3000", "https://localhost", "http://[::1]:8080"]) {
            const res = await ctx.post({ host: "localhost:3000", origin });
            assert.equal(res.status, 200, `Origin: ${origin}`);
        }
    });

    it("rejects a foreign Host header (DNS rebinding)", async () => {
        for (const host of ["evil.example.com", "evil.example.com:3000", "localhost.evil.com", "169.254.169.254"]) {
            const res = await ctx.post({ host });
            assert.equal(res.status, 403, `Host: ${host}`);
        }
    });

    it("rejects a missing Host header", async () => {
        // Node's own parser answers 400 for HTTP/1.1 without Host; the middleware's 403 is the backstop.
        const res = await ctx.post({ host: null });
        assert.ok(res.status === 400 || res.status === 403, `status ${res.status}`);
    });

    it("rejects foreign, malformed and opaque origins", async () => {
        for (const origin of ["https://evil.example.com", "http://localhost.evil.com", "null", "not a url", "file://"]) {
            const res = await ctx.post({ host: "localhost:3000", origin });
            assert.equal(res.status, 403, `Origin: ${origin}`);
        }
    });

    it("answers rejected requests with a JSON-RPC error body", async () => {
        const res = await ctx.post({ host: "evil.example.com" });
        const body = await res.json() as { jsonrpc: string; error: { code: number } };

        assert.equal(body.jsonrpc, "2.0");
        assert.equal(body.error.code, -32000);
    });
});

describe("local HTTP security (PUBLIC_URL behind a proxy or tunnel)", () => {
    let ctx: Awaited<ReturnType<typeof start>>;

    before(async () => {
        ctx = await start({ PUBLIC_URL: "https://mcp.example.com" });
    });

    after(() => {
        ctx.server.close();
    });

    it("also accepts the PUBLIC_URL host and origin, but nothing else", async () => {
        assert.equal((await ctx.post({ host: "mcp.example.com" })).status, 200);
        assert.equal((await ctx.post({ host: "mcp.example.com", origin: "https://mcp.example.com" })).status, 200);
        assert.equal((await ctx.post({ host: "mcp.example.com", origin: "https://other.example.com" })).status, 403);
        assert.equal((await ctx.post({ host: "other.example.com" })).status, 403);
    });
});

describe("local HTTP security (network access explicitly enabled)", () => {
    let ctx: Awaited<ReturnType<typeof start>>;

    before(async () => {
        ctx = await start({ HOST: "0.0.0.0" });
    });

    after(() => {
        ctx.server.close();
    });

    it("cannot know the legitimate hostnames, so any Host is accepted", async () => {
        assert.equal((await ctx.post({ host: "my-laptop.corp.example:3000" })).status, 200);
    });

    it("still rejects foreign browser origins", async () => {
        assert.equal((await ctx.post({ host: "my-laptop.corp.example:3000", origin: "https://evil.example.com" })).status, 403);
    });
});

describe("isAllowedOrigin", () => {
    const config = { baseUrl: "http://localhost:3000", hosts: ["192.168.1.20"] };

    it("allows the explicitly configured HOST address", () => {
        assert.equal(isAllowedOrigin("http://192.168.1.20:3000", config), true);
        assert.equal(isAllowedOrigin("http://192.168.1.21:3000", config), false);
    });

    it("rejects non-http(s) schemes", () => {
        assert.equal(isAllowedOrigin("chrome-extension://abc", config), false);
        assert.equal(isAllowedOrigin("ftp://localhost", config), false);
    });
});
