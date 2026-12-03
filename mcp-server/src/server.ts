import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { MarkdownProvider } from "./markdown-provider.js";
import type { ContentProvider } from "./content-provider.js";

export function createServer(): McpServer {

    const server = new McpServer({
        name: "sap-architecture-center",
        version: "0.1.0"
    });

    const docsPath = fileURLToPath(
        new URL("../../docs/ref-arch/", import.meta.url)
    );

    const provider: ContentProvider =
        new MarkdownProvider(docsPath);

    server.registerTool(
        "search_architectures",
        {
            title: "Search Architectures",
            description: "Search SAP reference architectures by title, description, keywords, tags and content.",
            inputSchema: {
                query: z.string().min(1).describe("Architecture search query")
            },
            annotations: {
                readOnlyHint: true
            }
        },
        async ({ query }) => {

            const documents = await provider.searchDocuments(query);

            const results = documents.slice(0, 10).map(doc => ({
                id: doc.id,
                title: doc.title,
                description: doc.description,
                slug: doc.slug,
                tags: doc.tags,
                architectureId: doc.architectureId
            }));

            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(results, null, 2)
                }]
            };
        }
    );

    server.registerTool(
        "get_architecture",
        {
            title: "Get Architecture",
            description: "Retrieve the complete content and metadata of a SAP reference architecture by its document ID.",
            inputSchema: {
                id: z.string().min(1).describe("Architecture document ID")
            },
            annotations: {
                readOnlyHint: true
            }
        },
        async ({ id }) => {

            const document = await provider.getDocument(id);

            if (!document) {
                return {
                    isError: true,
                    content: [{
                        type: "text",
                        text: `Architecture not found: ${id}`
                    }]
                };
            }

            return {
                content: [{
                    type: "text",
                    text: JSON.stringify(document, null, 2)
                }]
            };
        }
    );

    return server;
}
