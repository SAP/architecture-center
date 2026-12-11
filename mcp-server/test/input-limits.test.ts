import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createApp, MAX_BODY_SIZE } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { ContentProvider } from "../src/content-provider.js";
import { createServer } from "../src/server.js";

/**
 * Input limits: oversized or malformed input must be rejected cheaply and with a
 * small answer (GHSA-mrhx-c7xc-m3w5: validating huge arrays could exhaust memory
 * and produce enormous error messages).
 */

const provider: ContentProvider = {
    getAllDocuments: async () => [],
    searchDocuments: async () => [],
    getDocument: async () => undefined
};

describe("tool argument limits (through a real MCP client)", () => {
    let client: Client;

    before(async () => {
        const server = createServer(provider);
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
        client = new Client({ name: "test", version: "0" });
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    });

    after(async () => {
        await client.close();
    });

    const text = (result: Awaited<ReturnType<Client["callTool"]>>) =>
        (result.content as { text: string }[])[0].text;

    async function rejected(name: string, args: Record<string, unknown>): Promise<string> {
        const result = await client.callTool({ name, arguments: args }).catch(error => ({ isError: true, content: [{ text: String(error) }] }));
        assert.equal(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 60)} should be rejected`);
        return text(result as Awaited<ReturnType<Client["callTool"]>>);
    }

    it("advertises the limits in the JSON schemas", async () => {
        const { tools } = await client.listTools();
        const search = tools.find(tool => tool.name === "search_architectures")!.inputSchema.properties as Record<string, any>;
        const get = tools.find(tool => tool.name === "get_architecture")!.inputSchema.properties as Record<string, any>;

        assert.equal(search.query.maxLength, 500);
        assert.equal(search.tags.maxItems, 20);
        assert.equal(search.tags.items.maxLength, 50);
        assert.equal(search.limit.maximum, 50);
        assert.equal(get.id.maxLength, 100);
    });

    it("accepts input exactly at the limits", async () => {
        const search = await client.callTool({
            name: "search_architectures",
            arguments: { query: "a".repeat(500), tags: Array.from({ length: 20 }, (_, i) => `${i}`.padEnd(50, "x")) }
        });
        assert.notEqual(search.isError, true);

        const get = await client.callTool({ name: "get_architecture", arguments: { id: "x".repeat(100) } });
        assert.match(text(get), /not found/); // valid input, unknown document
    });

    it("rejects too many tags, with a small error", async () => {
        const message = await rejected("search_architectures", { query: "x", tags: Array(21).fill("aws") });

        assert.ok(message.length < 1000, `error is ${message.length} characters`);
    });

    it("rejects an oversized tag, query or id", async () => {
        await rejected("search_architectures", { query: "x", tags: ["a".repeat(51)] });
        await rejected("search_architectures", { query: "a".repeat(501) });
        await rejected("get_architecture", { id: "x".repeat(101) });
    });

    it("does not build one error per element for a huge invalid array", async () => {
        // 30,000 empty tags used to produce one validation issue each (megabytes of error text).
        const message = await rejected("search_architectures", { query: "x", tags: Array(30000).fill("") });

        assert.ok(message.length < 1000, `error is ${message.length} characters`);
    });

    it("still rejects empty, wrongly typed and out-of-range arguments", async () => {
        await rejected("search_architectures", { query: "" });
        await rejected("search_architectures", { query: "x", limit: 51 });
        await rejected("search_architectures", { query: "x", offset: -1 });
        await rejected("search_architectures", { query: "x", scope: "everything" });
        await rejected("search_architectures", { query: "x", tags: "aws" });
        await rejected("get_architecture", { id: "" });
    });
});

describe("HTTP request limits", () => {
    let server: Server;
    let url: string;

    before(async () => {
        server = createApp(provider, loadConfig({})).listen(0, "127.0.0.1");
        await new Promise(resolve => server.once("listening", resolve));
        url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    });

    after(() => {
        server.close();
    });

    const post = (body: string) => fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body
    });

    const call = (args: unknown) => JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "search_architectures", arguments: args }
    });

    it("limits the body size explicitly", () => {
        assert.equal(MAX_BODY_SIZE, "64kb");
    });

    it("rejects an oversized body with a JSON-RPC error, not an HTML page with a stack trace", async () => {
        const res = await post(call({ query: "x", tags: Array(40000).fill("a") }));
        const body = await res.text();

        assert.equal(res.status, 413);
        assert.match(res.headers.get("content-type") ?? "", /application\/json/);
        assert.equal(JSON.parse(body).error.code, -32600);
        assert.doesNotMatch(body, /<html|at .*\(.*:\d+:\d+\)|node_modules/i);
    });

    it("rejects malformed JSON with a JSON-RPC parse error", async () => {
        const res = await post("{ not json");
        const body = await res.json() as { error: { code: number } };

        assert.equal(res.status, 400);
        assert.equal(body.error.code, -32700);
    });

    it("answers a huge array that fits the body limit with a small response", async () => {
        const res = await post(call({ query: "x", tags: Array(20000).fill("") }));
        const body = await res.text();

        assert.ok(body.length < 5000, `response is ${body.length} characters`);
        assert.match(body, /error/i);
    });

    it("still serves a normal request", async () => {
        const res = await post(call({ query: "event driven", tags: ["aws"] }));
        const body = await res.text();

        assert.equal(res.status, 200);
        assert.doesNotMatch(body, /Input validation error/);
    });
});
