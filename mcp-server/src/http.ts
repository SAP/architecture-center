import express from "express";
import { StreamableHTTPServerTransport } from
    "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "./server.js";

const app = express();

app.use(express.json());

app.post("/mcp", async (req, res) => {

    const server = createServer();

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

const PORT = 3000;

app.listen(PORT, "127.0.0.1", () => {
    console.log(`MCP Server running at http://127.0.0.1:${PORT}/mcp`);
});
