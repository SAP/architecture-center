import express from "express";
import { StreamableHTTPServerTransport } from
    "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createDefaultProvider, createServer } from "./server.js";

const app = express();

app.use(express.json());

// One provider for the whole process, so the parsed docs index is built once
// and reused by every request (each request still gets its own McpServer).
const provider = createDefaultProvider();

// Warm the index so the first tool call isn't the slow one.
provider.getAllDocuments()
    .then(docs => console.log(`Indexed ${docs.length} documents`))
    .catch(error => console.error("Failed to index documents:", error));

app.post("/mcp", async (req, res) => {

    const server = createServer(provider);

    const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined
    });

    res.on("close", () => {
        void transport.close();
        void server.close();
    });

    await server.connect(transport);

    await transport.handleRequest(req, res, req.body);
});

app.get("/mcp", (req, res) => {
    res.status(405).send("Method Not Allowed");
});

app.delete("/mcp", (req, res) => {
    res.status(405).send("Method Not Allowed");
});

const PORT = Number(process.env.PORT ?? 3000);
// Optional: set HOST to bind to a specific interface; otherwise listen on all.
const HOST = process.env.HOST;

// Optional: set PUBLIC_URL (e.g. https://my-app.example.com) to log the URL
// clients such as Joule Work must use when the server runs behind a proxy.
const BASE_URL = (process.env.PUBLIC_URL ?? `http://${HOST ?? "localhost"}:${PORT}`)
    .replace(/\/+$/, "");

const onListening = () => {
    console.log(`MCP Server running on port ${PORT}`);
    console.log(`MCP endpoint URL: ${BASE_URL}/mcp`);
};

if (HOST) {
    app.listen(PORT, HOST, onListening);
} else {
    app.listen(PORT, onListening);
}
