/**
 * Evaluation set for the MCP server: realistic questions with the document(s) we
 * expect, chosen from the document titles/tags (not from search output).
 *
 * Run with: npm run eval
 *
 * Unlike the unit tests, this does not fail the build. It prints a scorecard so
 * changes to search can be compared before/after. Add real user questions here.
 *
 * Kinds:
 *   answer        a current document should be in the top 3 results
 *   archived-only only archived content covers it: expect confidence "low" and the
 *                 archived document pointed out via `archivedBetterMatch`
 *   no-answer     nothing in the Architecture Center covers it: expect confidence "low"
 *   vague         very short/broad query; informational only (no pass/fail)
 */
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { MarkdownProvider } from "../src/markdown-provider.js";
import { createServer } from "../src/server.js";

type Kind = "answer" | "archived-only" | "no-answer" | "vague";

interface Question {
    q: string;
    kind: Kind;
    /** Acceptable document ids. */
    expect?: string[];
    note?: string;
}

const QUESTIONS: Question[] = [
    // --- Specific technical questions: a current document answers them
    { q: "How do I integrate SAP Business Data Cloud with Databricks?", kind: "answer", expect: ["b7629d"] },
    { q: "How can I connect Snowflake to SAP Business Data Cloud?", kind: "answer", expect: ["053d2b"] },
    { q: "How do I use Google Cloud data sources with SAP Business Data Cloud?", kind: "answer", expect: ["bffef5"] },
    { q: "How do I deploy the Edge Integration Cell on Azure?", kind: "answer", expect: ["0ae6b4"] },
    { q: "How can third-party AI agents access SAP solutions through MCP?", kind: "answer", expect: ["137800", "76ec36"] },
    { q: "How do I integrate Microsoft Copilot with Joule agents?", kind: "answer", expect: ["a2c0f1", "d2e34e"] },
    { q: "How can I process invoices and other documents with AI in SAP?", kind: "answer", expect: ["744df4", "766aa3", "e26d4d", "b2b40e", "c62bee"] },
    { q: "How do I detect security threats in SAP systems using a SIEM?", kind: "answer", expect: ["a3e184"] },
    { q: "How do I set up authentication with SAP Cloud Identity Services?", kind: "answer", expect: ["3ec73b", "89ab6b"] },
    { q: "How do I migrate from SAP PI/PO to SAP Integration Suite?", kind: "answer", expect: ["8566b4", "4b76ae"] },
    { q: "How can robots and physical AI be integrated with SAP?", kind: "answer", expect: ["0f87e5", "7e4168", "bd733b", "9ca181", "90f40f"] },
    { q: "Is there an MCP server for SAP HANA Cloud?", kind: "answer", expect: ["2ecb7e"] },
    { q: "How does principal propagation work for non-SAP agents?", kind: "answer", expect: ["07cfe4", "140bdb", "f4a2c8"] },
    { q: "How do I issue and verify verifiable credentials on SAP BTP?", kind: "answer", expect: ["70c37e", "458ff4"] },
    { q: "How do I design event-driven applications on SAP BTP?", kind: "answer", expect: ["196eba", "59c1f6", "ee6233"] },
    { q: "How can I integrate Amazon Quick with Joule agents?", kind: "answer", expect: ["b4d7e2"] },

    // --- How-to phrasings with filler words ("set up", "get started", "I want to", ...).
    // Added as a held-out check for the filler-word handling in search.
    { q: "I want to set up an event-driven application on SAP BTP", kind: "answer", expect: ["196eba", "59c1f6", "ee6233"] },
    { q: "How do I get started with building AI agents using Joule Studio?", kind: "answer", expect: ["219c07", "d2ba1e", "ff07b1"] },
    { q: "What do I need to set up Snowflake with SAP Business Data Cloud?", kind: "answer", expect: ["053d2b"] },
    { q: "How do I set up identity lifecycle management with SAP Cloud Identity Services?", kind: "answer", expect: ["0f59a3"] },
    { q: "How do I set up authorization with SAP Cloud Identity Services?", kind: "answer", expect: ["d9c3e6"] },
    { q: "How can I set up a SIEM integration for SAP threat detection?", kind: "answer", expect: ["a3e184"] },
    { q: "I need to deploy the Edge Integration Cell on GCP", kind: "answer", expect: ["04c9a0"] },
    { q: "Is there any way to make Copilot Studio work with SAP MCP?", kind: "answer", expect: ["d2e34e", "a2c0f1"] },

    // --- Only archived guidance exists
    { q: "How do I connect SAP BTP privately to AWS?", kind: "archived-only", expect: ["c16841"] },
    { q: "How do I set up multi-region disaster recovery for SAP BTP?", kind: "archived-only", expect: ["bbfc34"] },
    // 29b7c8 ("Multitenant SaaS Reference Architecture on SAP BTP", archived) is an equally valid answer
    { q: "How do I build a multitenant SaaS application on SAP BTP with CAP?", kind: "archived-only", expect: ["5942d2", "29b7c8"] },
    { q: "How do I integrate with government authorities, business-to-government?", kind: "archived-only", expect: ["b3c3ac"] },

    // --- Nothing in the Architecture Center covers these
    { q: "blockchain supply chain", kind: "no-answer" },
    { q: "How do I optimize Kubernetes autoscaling costs?", kind: "no-answer" },
    { q: "How do I migrate an Oracle database to PostgreSQL?", kind: "no-answer" },
    { q: "How do I configure SAP GUI on macOS?", kind: "no-answer" },

    // --- Vague or broad (informational)
    { q: "security", kind: "vague" },
    { q: "AI", kind: "vague" },
    { q: "integration", kind: "vague" },

    // --- German (docs are English): do users' German questions find anything?
    { q: "Wie verbinde ich SAP BTP privat mit AWS?", kind: "archived-only", expect: ["c16841"], note: "German" },
    { q: "Welche Architekturen gibt es für KI-Agenten?", kind: "answer", expect: ["98efa0", "76ec36", "219c07", "0f87e5"], note: "German" }
];

const docsPath = fileURLToPath(new URL("../../docs/ref-arch/", import.meta.url));

const server = createServer(new MarkdownProvider(docsPath));
const client = new Client({ name: "eval", version: "0.0.0" });
const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

interface Result {
    id: string;
    title: string;
    archived: boolean;
}

let passed = 0;
let scored = 0;
const failures: string[] = [];

for (const item of QUESTIONS) {
    const response = await client.callTool({
        name: "search_architectures",
        arguments: { query: item.q, limit: 10 }
    });
    const body = JSON.parse((response as { content: { text: string }[] }).content[0].text);
    const results: Result[] = body.results;

    let verdict: string;
    let ok: boolean | undefined;

    if (item.kind === "answer") {
        const rank = results.findIndex(result => item.expect!.includes(result.id)) + 1;
        ok = rank >= 1 && rank <= 3;
        verdict = rank === 0 ? "not in top 10" : `rank ${rank}`;
    } else if (item.kind === "archived-only") {
        const pointed = item.expect!.includes(body.archivedBetterMatch?.id);
        ok = body.confidence === "low" && pointed;
        verdict = `confidence ${body.confidence}, archived match ${pointed ? "pointed out" : "NOT pointed out"}`;
    } else if (item.kind === "no-answer") {
        ok = body.confidence === "low" || body.totalMatches === 0;
        verdict = `confidence ${body.confidence ?? "none"} (${body.totalMatches} matches)`;
    } else {
        verdict = `confidence ${body.confidence ?? "none"} (${body.totalMatches} matches)`;
    }

    const mark = ok === undefined ? "ℹ️ " : ok ? "✅" : "❌";
    console.log(`${mark} [${item.kind}${item.note ? `, ${item.note}` : ""}] ${item.q}`);
    console.log(`     ${verdict}`);
    console.log(`     top: ${results.slice(0, 3).map(result => result.title.slice(0, 38)).join(" | ") || "(none)"}`);

    if (ok !== undefined) {
        scored++;
        if (ok) {
            passed++;
        } else {
            failures.push(item.q);
        }
    }
}

console.log(`\nScore: ${passed}/${scored} passed`);
if (failures.length > 0) {
    console.log("Failed:\n" + failures.map(question => `  - ${question}`).join("\n"));
}

await client.close();
