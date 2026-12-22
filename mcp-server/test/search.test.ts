import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { MarkdownProvider } from "../src/markdown-provider.js";
import { queryTerms } from "../src/search.js";
import { createServer } from "../src/server.js";

/**
 * These tests run against the real docs in docs/ref-arch, so they double as a
 * check that the search ranks the documents we expect on top.
 *
 * If a test fails after you edit or add docs, first decide whether the docs
 * changed legitimately (update the expectation) or ranking regressed (fix search).
 *
 * Run with: npm test
 */

const docsPath = fileURLToPath(new URL("../../docs/ref-arch/", import.meta.url));

// Document IDs are stable; file paths can move, so assert on IDs.
const DOC = {
    awsDataIntegration: "af1cc6",    // RA0004/1-aws-data-integration
    eventDrivenArchitecture: "59c1f6", // RA0001/1-event-driven-arch
    privateLink: "c16841",           // RA0006 (ARCHIVED: provider-level ranking only; hidden from the tool by default)
    hyperscalerBdc: "b27373"         // RA0004
};

/** Expected top result for a query. Add real questions here as you think of them. */
const RANKING_EXPECTATIONS: { query: string; topId: string }[] = [
    { query: "AWS data integration", topId: DOC.awsDataIntegration },
    { query: "event-driven architecture", topId: DOC.eventDrivenArchitecture },
    { query: "Private Link", topId: DOC.privateLink }
];

describe("query normalization", () => {
    it("conflates related word forms", () => {
        const same = (a: string, b: string) =>
            assert.deepEqual(queryTerms(a), queryTerms(b), `${a} vs ${b}`);

        same("privately", "private");
        same("integrate", "integration");
        same("integrated", "integrating");
        same("connect", "connection");
        same("service", "services");
        same("policies", "policy");
    });

    it("does not mangle short words", () => {
        assert.deepEqual(queryTerms("region"), ["region"]);
        assert.deepEqual(queryTerms("version"), ["version"]);
        assert.deepEqual(queryTerms("aws"), ["aws"]);
    });

    it("drops stop words before stemming (e.g. 'does' is not turned into 'doe')", () => {
        assert.deepEqual(queryTerms("how does AWS work"), ["aws", "work"]);
    });

    it("keeps stop words if the query consists of nothing else", () => {
        assert.deepEqual(queryTerms("how to"), ["how", "to"]);
    });

    it("drops filler words from how-to questions", () => {
        assert.deepEqual(
            queryTerms("How do I set up authentication with SAP Cloud Identity Services?"),
            ["authenticat", "sap", "cloud", "identity", "servic"]
        );
        // "joule" is stemmed to "joul" on both the query and document side, so they still match.
        assert.deepEqual(queryTerms("I want to get started with Joule Studio"), ["joul", "studio"]);
    });

    it("tells models to search in English", async () => {
        const server = createServer(new MarkdownProvider(docsPath));
        const probe = new Client({ name: "probe", version: "0.0.0" });
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(serverSide), probe.connect(clientSide)]);

        const { tools } = await probe.listTools();
        const search = tools.find(tool => tool.name === "search_architectures");
        assert.match(search?.description ?? "", /always search with English terms/);

        await probe.close();
    });
});

describe("MarkdownProvider", () => {
    let provider: MarkdownProvider;

    before(() => {
        provider = new MarkdownProvider(docsPath);
    });

    it("weights rare query words above common ones in free-text questions", async () => {
        // "SAP", "BTP", "connect" appear almost everywhere; "privately"/"AWS" decide.
        const results = await provider.searchDocuments("How do I connect SAP BTP privately to AWS?");
        const top3 = results.slice(0, 3).map(result => result.document.id);

        assert.ok(top3.includes(DOC.privateLink), "Private Link RA should be in the top 3");
        assert.ok(top3.includes("544638"), "Secure Service Consumption on AWS should be in the top 3");
    });

    it("reports rarity-weighted coverage between 0 and 1", async () => {
        const [top] = await provider.searchDocuments("AWS data integration");

        assert.ok(top.coverage > 0 && top.coverage <= 1);
        assert.ok(top.strongCoverage > 0 && top.strongCoverage <= top.coverage);
    });

    it("indexes documents with unique ids", async () => {
        const docs = await provider.getAllDocuments();
        assert.ok(docs.length > 0, "expected at least one document");

        const ids = docs.map(doc => doc.id);
        assert.equal(new Set(ids).size, ids.length, "duplicate document ids found");
    });

    for (const { query, topId } of RANKING_EXPECTATIONS) {
        it(`ranks the expected document first for "${query}"`, async () => {
            const results = await provider.searchDocuments(query);
            assert.equal(results[0]?.document.id, topId);
        });
    }

    it("returns results sorted by descending score", async () => {
        const results = await provider.searchDocuments("AWS data integration");
        assert.ok(results.length > 1);

        for (let i = 1; i < results.length; i++) {
            assert.ok(
                results[i - 1].score >= results[i].score,
                `result ${i} has a higher score than result ${i - 1}`
            );
        }
    });

    it("explains each result: matched terms, fields and a snippet", async () => {
        const [top] = await provider.searchDocuments("event-driven architecture");

        assert.ok(top.matchedTerms.length > 0);
        assert.ok(top.matchedFields.includes("title"));
        assert.ok(top.snippet && top.snippet.length > 0);
    });

    it("ignores stop words in natural-language questions", async () => {
        const results = await provider.searchDocuments(
            "how do I integrate S/4HANA with AWS?"
        );
        assert.ok(results.length > 0);

        const terms = new Set(results.flatMap(result => result.matchedTerms));
        for (const stopWord of ["how", "do", "with"]) {
            assert.ok(!terms.has(stopWord), `"${stopWord}" should not be a query term`);
        }
    });

    it("still returns partial matches when one term is unknown", async () => {
        const results = await provider.searchDocuments("aws zzzzqq");
        assert.ok(results.length > 0);
        assert.ok(!results[0].matchedTerms.includes("zzzzqq"));
    });

    it("returns nothing for gibberish, blank or punctuation-only queries", async () => {
        for (const query of ["zzzzqq", "   ", "???"]) {
            assert.deepEqual(await provider.searchDocuments(query), [], `query: "${query}"`);
        }
    });

    it("finds a document by id, and returns undefined for an unknown id", async () => {
        const doc = await provider.getDocument(DOC.hyperscalerBdc);
        assert.equal(doc?.id, DOC.hyperscalerBdc);
        assert.equal(await provider.getDocument("does-not-exist"), undefined);
    });

    describe("cache", () => {
        it("reuses the index while it is fresh", async () => {
            const cached = new MarkdownProvider(docsPath, 60_000);
            assert.equal(await cached.getAllDocuments(), await cached.getAllDocuments());
        });

        it("re-reads the files after invalidate()", async () => {
            const cached = new MarkdownProvider(docsPath, 60_000);
            const before = await cached.getAllDocuments();
            cached.invalidate();
            assert.notEqual(await cached.getAllDocuments(), before);
        });

        it("never caches when the TTL is 0", async () => {
            const uncached = new MarkdownProvider(docsPath, 0);
            assert.notEqual(await uncached.getAllDocuments(), await uncached.getAllDocuments());
        });
    });
});

describe("MCP tools (through a real MCP client)", () => {
    let client: Client;

    const textOf = (result: unknown): string =>
        (result as { content: { text: string }[] }).content[0].text;

    before(async () => {
        const server = createServer(new MarkdownProvider(docsPath));
        client = new Client({ name: "test-client", version: "0.0.0" });

        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    });

    it("exposes the search, tag and get tools as read-only", async () => {
        const { tools } = await client.listTools();

        assert.deepEqual(
            tools.map(tool => tool.name).sort(),
            ["get_architecture", "get_related_architectures", "list_tags", "search_architectures"]
        );
        for (const tool of tools) {
            assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
        }
    });

    it("tells models to ground answers in the returned content", async () => {
        const { tools } = await client.listTools();

        for (const name of ["search_architectures", "get_architecture"]) {
            const tool = tools.find(candidate => candidate.name === name);
            assert.match(tool?.description ?? "", /only on the returned content|only on this content/, name);
            assert.match(tool?.description ?? "", /general knowledge/, name);
        }
    });

    it("tells models not to recommend archived content", async () => {
        const warning = JSON.parse(textOf(await client.callTool({
            name: "get_architecture",
            arguments: { id: DOC.privateLink }
        }))).warning;

        assert.match(warning, /should not be relied on as current guidance/);
        assert.match(warning, /Do not recommend it/);
        assert.match(warning, /decision tables/);
    });

    it("list_tags returns tags with document counts, most used first", async () => {
        const body = JSON.parse(textOf(await client.callTool({ name: "list_tags", arguments: {} })));

        assert.equal(body.totalTags, body.tags.length);
        assert.ok(body.tags.length > 0);

        const aws = body.tags.find((entry: { tag: string }) => entry.tag === "aws");
        assert.ok(aws && aws.documents > 0, "expected the aws tag");

        for (let i = 1; i < body.tags.length; i++) {
            assert.ok(body.tags[i - 1].documents >= body.tags[i].documents);
        }
    });

    it("search_architectures filters by tag (case-insensitive)", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "integration", tags: ["AWS"], limit: 50 }
        })));

        assert.ok(body.results.length > 0);
        for (const result of body.results) {
            assert.ok(result.tags.includes("aws"), `${result.title} is not tagged aws`);
        }
    });

    it("search_architectures requires ALL given tags", async () => {
        const search = async (tags: string[]) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "integration", tags, limit: 50 }
        })));

        const aws = await search(["aws"]);
        const awsAndSecurity = await search(["aws", "security"]);

        assert.ok(awsAndSecurity.totalMatches < aws.totalMatches);
        for (const result of awsAndSecurity.results) {
            assert.ok(result.tags.includes("aws") && result.tags.includes("security"));
        }
    });

    it("search_architectures reports tags that do not exist", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "integration", tags: ["not-a-real-tag"] }
        })));

        assert.equal(body.totalMatches, 0);
        assert.deepEqual(body.unknownTags, ["not-a-real-tag"]);
        assert.match(body.note, /list_tags/);
    });

    it("search_architectures hides archived architectures by default", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", limit: 50 }
        })));

        assert.ok(body.results.length > 0);
        for (const result of body.results) {
            assert.equal(result.archived, false, `${result.title} is archived`);
            assert.ok(!result.tags.includes("archive"));
        }
        assert.ok(body.archivedExcluded > 0, "expected archived documents to be counted as excluded");
        assert.match(body.archivedNote, /includeArchived/);
    });

    it("search_architectures includes archived architectures on request, flagged", async () => {
        const search = async (args: Record<string, unknown>) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", limit: 50, ...args }
        })));

        const current = await search({});
        const all = await search({ includeArchived: true });

        assert.equal(all.totalMatches, current.totalMatches + current.archivedExcluded);
        assert.equal(all.archivedExcluded, undefined);
        assert.ok(all.results.some((r: { archived: boolean }) => r.archived));
    });

    it("search_architectures returns archived architectures when filtering by the archive tag", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", tags: ["archive"], limit: 50 }
        })));

        assert.ok(body.results.length > 0);
        for (const result of body.results) {
            assert.equal(result.archived, true);
        }
    });

    it("get_architecture still returns archived architectures by id", async () => {
        const search = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", tags: ["archive"], limit: 1 }
        })));
        const id = search.results[0].id;

        const doc = JSON.parse(textOf(await client.callTool({
            name: "get_architecture",
            arguments: { id }
        })));
        assert.equal(doc.id, id);
        assert.ok(doc.tags.includes("archive"));
        assert.equal(doc.archived, true);
        assert.match(doc.warning, /should not be relied on as current guidance/);
    });

    it("get_architecture puts the archived warning before the content", async () => {
        const text = textOf(await client.callTool({
            name: "get_architecture",
            arguments: { id: DOC.privateLink }
        }));

        assert.ok(text.indexOf('"warning"') < text.indexOf('"content"'));
    });

    it("get_architecture adds no warning to current architectures", async () => {
        const doc = JSON.parse(textOf(await client.callTool({
            name: "get_architecture",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        assert.equal(doc.archived, undefined);
        assert.equal(doc.warning, undefined);
    });

    it("search_architectures warns only when archived results are returned", async () => {
        const search = async (args: Record<string, unknown>) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", limit: 50, ...args }
        })));

        const current = await search({});
        assert.equal(current.archivedWarning, undefined);

        const withArchived = await search({ includeArchived: true });
        assert.match(withArchived.archivedWarning, /archived/);
    });

    it("search_architectures hides the demo page unless the demo tag is requested", async () => {
        const search = async (args: Record<string, unknown>) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { limit: 50, ...args }
        })));

        const byDefault = await search({ query: "demo page", includeArchived: true });
        assert.ok(
            byDefault.results.every((r: { tags: string[] }) => !r.tags.includes("demo")),
            "demo-tagged documents should be hidden by default"
        );

        const explicit = await search({ query: "demo page", tags: ["demo"] });
        assert.ok(explicit.results.length > 0);
        assert.ok(explicit.results.every((r: { tags: string[] }) => r.tags.includes("demo")));
    });

    it("search results link to the site and hide internal identifiers", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", includeArchived: true, limit: 50 }
        })));

        assert.ok(body.results.length > 0);
        for (const result of body.results) {
            assert.match(result.url, /^https:\/\/architecture\.learning\.sap\.com\/docs\/ref-arch\/[^/]+$/);
            for (const internal of ["architectureId", "slug", "filePath", "sidebarPosition"]) {
                assert.equal(result[internal], undefined, `${internal} should not be exposed`);
            }
            if (result.partOf) {
                assert.match(result.partOf.url, /^https:\/\//);
                assert.ok(result.partOf.title);
            }
        }
    });

    it("get_architecture returns a reader-oriented document without internal fields", async () => {
        const doc = JSON.parse(textOf(await client.callTool({
            name: "get_architecture",
            arguments: { id: "af1cc6" }
        })));

        assert.equal(doc.url, "https://architecture.learning.sap.com/docs/ref-arch/af1cc6");
        assert.equal(doc.kind, "page");
        assert.equal(doc.partOf?.id, DOC.hyperscalerBdc);
        assert.ok(doc.content.length > 0);
        for (const internal of ["architectureId", "slug", "filePath", "sidebarPosition", "draft", "parentId"]) {
            assert.equal(doc[internal], undefined, `${internal} should not be exposed`);
        }
    });

    it("tells models to cite titles and links, not internal identifiers", async () => {
        const { tools } = await client.listTools();
        const search = tools.find(tool => tool.name === "search_architectures");

        assert.match(search?.description ?? "", /never cite internal identifiers/);
    });

    it("search_architectures labels results as architecture or page, with sub-pages linked to their parent", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", includeArchived: true, limit: 50 }
        })));

        const kinds = new Set(body.results.map((r: { kind: string }) => r.kind));
        assert.deepEqual([...kinds].sort(), ["architecture", "page"]);

        for (const result of body.results) {
            if (result.kind === "page") {
                assert.ok(result.partOf?.id && result.partOf?.title, `${result.title} has no partOf`);
                assert.notEqual(result.partOf.id, result.id);
            } else {
                assert.equal(result.partOf, undefined);
            }
        }
    });

    it("search_architectures can return top-level architectures only", async () => {
        const search = async (scope: string) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", tags: ["aws"], scope, limit: 50 }
        })));

        const all = await search("all");
        const architectures = await search("architectures");

        assert.ok(architectures.totalMatches > 0);
        assert.ok(architectures.totalMatches < all.totalMatches);
        for (const result of architectures.results) {
            assert.equal(result.kind, "architecture");
            assert.equal(result.archived, false);
        }

        // Each architecture is listed once, and none are missing compared to "all":
        // every sub-page in "all" belongs to an architecture present in the overview.
        const urls = architectures.results.map((r: { url: string }) => r.url);
        assert.equal(new Set(urls).size, urls.length, "each architecture should be listed once");

        const parentsInAll = new Set(
            all.results.map((r: { kind: string; url: string; partOf?: { url: string } }) =>
                r.kind === "architecture" ? r.url : r.partOf?.url
            )
        );
        assert.ok(architectures.results.length <= parentsInAll.size);
    });

    it("search_architectures is confident about a well-matched query", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS data integration" }
        })));

        assert.equal(body.confidence, "high");
        assert.equal(body.confidenceNote, undefined);
    });

    it("search_architectures flags weak matches as low confidence", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "blockchain supply chain" }
        })));

        assert.equal(body.confidence, "low");
        assert.match(body.confidenceNote, /No current architecture/);
    });

    it("search_architectures points to a better archived match instead of hiding it silently", async () => {
        const search = async (args: Record<string, unknown>) => JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "How do I connect SAP BTP privately to AWS?", ...args }
        })));

        const byDefault = await search({});
        assert.equal(byDefault.confidence, "low");
        assert.equal(byDefault.archivedBetterMatch?.id, DOC.privateLink);
        assert.match(byDefault.archivedBetterMatchNote, /No current architecture covers this closely/);
        assert.match(byDefault.archivedBetterMatchNote, /never as a recommendation/);

        const withArchived = await search({ includeArchived: true });
        assert.equal(withArchived.confidence, "high");
        assert.equal(withArchived.archivedBetterMatch, undefined);
        assert.equal(withArchived.results[0].id, DOC.privateLink);
        assert.equal(withArchived.results[0].archived, true);
    });

    it("search_architectures gives no confidence rating when nothing matches", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "zzzzqq" }
        })));

        assert.equal(body.confidence, undefined);
    });

    it("search_architectures separates strong matches from body-only mentions", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS", limit: 50 }
        })));

        assert.ok(body.strongMatches > 0);
        assert.ok(body.strongMatches <= body.totalMatches);

        const strongInPage = body.results.filter(
            (r: { matchedFields: string[] }) => r.matchedFields.some(f => f !== "body")
        ).length;
        assert.ok(strongInPage <= body.strongMatches);
    });

    it("search_architectures returns ranked, explained results", async () => {
        const response = await client.callTool({
            name: "search_architectures",
            arguments: { query: "event-driven architecture" }
        });
        const body = JSON.parse(textOf(response));

        assert.equal(body.query, "event-driven architecture");
        assert.ok(body.returned <= 10, "result list should be capped at 10");
        assert.ok(body.totalMatches >= body.returned);
        assert.equal(body.results.length, body.returned);
        assert.equal(body.results[0].id, DOC.eventDrivenArchitecture);
        assert.equal(typeof body.results[0].score, "number");
        assert.ok(Array.isArray(body.results[0].matchedFields));
    });

    it("search_architectures honours a custom limit", async () => {
        const response = await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS data integration", limit: 25 }
        });
        const body = JSON.parse(textOf(response));

        assert.equal(body.returned, 25);
        assert.equal(body.results.length, 25);
    });

    it("search_architectures pages through results without gaps or overlap", async () => {
        const search = async (args: Record<string, unknown>) =>
            JSON.parse(textOf(await client.callTool({
                name: "search_architectures",
                arguments: { query: "AWS data integration", ...args }
            })));

        const everything = await search({ limit: 50 });
        const first = await search({ limit: 10 });
        const second = await search({ limit: 10, offset: first.nextOffset });

        assert.equal(first.offset, 0);
        assert.equal(first.nextOffset, 10);
        assert.equal(second.offset, 10);
        assert.deepEqual(
            [...first.results, ...second.results].map((r: { id: string }) => r.id),
            everything.results.slice(0, 20).map((r: { id: string }) => r.id)
        );
    });

    it("search_architectures sets nextOffset to null on the last page", async () => {
        const response = await client.callTool({
            name: "search_architectures",
            arguments: { query: "AWS data integration", limit: 50, offset: 100000 }
        });
        const body = JSON.parse(textOf(response));

        assert.equal(body.returned, 0);
        assert.equal(body.nextOffset, null);
    });

    it("search_architectures rejects a limit above the maximum", async () => {
        const outcome = await client
            .callTool({
                name: "search_architectures",
                arguments: { query: "AWS data integration", limit: 1000 }
            })
            .then(response => response.isError === true, () => true);

        assert.ok(outcome, "limit above 50 should be rejected");
    });

    it("search_architectures reports zero matches without erroring", async () => {
        const response = await client.callTool({
            name: "search_architectures",
            arguments: { query: "zzzzqq" }
        });

        assert.notEqual(response.isError, true);
        const body = JSON.parse(textOf(response));
        assert.equal(body.totalMatches, 0);
        assert.deepEqual(body.results, []);
    });

    it("search_architectures rejects an empty query", async () => {
        // Depending on the SDK version, validation surfaces as an isError result or a throw.
        const outcome = await client
            .callTool({ name: "search_architectures", arguments: { query: "" } })
            .then(response => response.isError === true, () => true);

        assert.ok(outcome, "empty query should be rejected");
    });

    it("get_architecture returns the full document", async () => {
        const response = await client.callTool({
            name: "get_architecture",
            arguments: { id: DOC.hyperscalerBdc }
        });
        const doc = JSON.parse(textOf(response));

        assert.equal(doc.id, DOC.hyperscalerBdc);
        assert.ok(doc.title);
        assert.ok(doc.content.length > 0);
    });

    it("get_architecture flags an unknown id as an error", async () => {
        const response = await client.callTool({
            name: "get_architecture",
            arguments: { id: "does-not-exist" }
        });

        assert.equal(response.isError, true);
        assert.match(textOf(response), /not found/i);
    });

    // --- get_related_architectures tests ---

    it("exposes get_related_architectures as a read-only tool", async () => {
        const { tools } = await client.listTools();

        assert.deepEqual(
            tools.map(tool => tool.name).sort(),
            ["get_architecture", "get_related_architectures", "list_tags", "search_architectures"]
        );
        const related = tools.find(tool => tool.name === "get_related_architectures");
        assert.equal(related?.annotations?.readOnlyHint, true);
    });

    it("get_related_architectures returns related documents excluding the input document", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        assert.ok(body.results.length > 0);
        assert.ok(!body.results.some((r: { id: string }) => r.id === DOC.hyperscalerBdc));
        assert.equal(body.sourceId, DOC.hyperscalerBdc);
    });

    it("get_related_architectures explains relatedness with shared tags and keywords", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        const result = body.results[0];
        assert.ok(Array.isArray(result.sharedTags));
        assert.ok(Array.isArray(result.sharedKeywords));
        assert.ok(typeof result.relatednessScore === "number");
        assert.ok(result.signals);
        assert.ok(typeof result.signals.tagScore === "number");
        assert.ok(typeof result.signals.keywordScore === "number");
        assert.ok(typeof result.signals.descriptionSimilarity === "number");
    });

    it("get_related_architectures returns results sorted by relatedness score descending", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc, limit: 10 }
        })));

        for (let i = 1; i < body.results.length; i++) {
            assert.ok(
                body.results[i - 1].relatednessScore >= body.results[i].relatednessScore,
                `result ${i} should not have higher score than ${i - 1}`
            );
        }
    });

    it("get_related_architectures excludes archived documents by default", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        for (const result of body.results) {
            assert.equal(result.archived, false);
        }
    });

    it("get_related_architectures includes archived documents when requested", async () => {
        const withoutArchived = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        const withArchived = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc, includeArchived: true }
        })));

        assert.ok(withArchived.totalRelated >= withoutArchived.totalRelated);
    });

    it("get_related_architectures respects the limit parameter", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc, limit: 3 }
        })));

        assert.ok(body.results.length <= 3);
        assert.equal(body.returned, body.results.length);
    });

    it("get_related_architectures returns an error for unknown document id", async () => {
        const response = await client.callTool({
            name: "get_related_architectures",
            arguments: { id: "does-not-exist" }
        });

        assert.equal(response.isError, true);
        assert.match(textOf(response), /not found/i);
    });

    it("get_related_architectures includes URLs and hides internal identifiers", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        for (const result of body.results) {
            assert.match(result.url, /^https:\/\/architecture\.learning\.sap\.com\/docs\/ref-arch\//);
            for (const internal of ["architectureId", "slug", "filePath"]) {
                assert.equal(result[internal], undefined);
            }
        }
    });

    it("get_related_architectures adds kind and partOf for sub-pages", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc, limit: 20 }
        })));

        for (const result of body.results) {
            assert.ok(["architecture", "page"].includes(result.kind));
            if (result.kind === "page") {
                assert.ok(result.partOf?.id && result.partOf?.title);
            }
        }
    });

    it("get_related_architectures reports archivedExcluded count when archives are hidden", async () => {
        const body = JSON.parse(textOf(await client.callTool({
            name: "get_related_architectures",
            arguments: { id: DOC.hyperscalerBdc }
        })));

        // If there are archived documents, they should be counted
        if (body.archivedExcluded !== undefined) {
            assert.ok(body.archivedExcluded >= 0);
            assert.match(body.archivedNote, /includeArchived/);
        }
    });
});
