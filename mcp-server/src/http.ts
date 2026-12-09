import express from "express";
import { StreamableHTTPServerTransport } from
    "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createDefaultProvider, createServer } from "./server.js";
import { loadConfig, type Config } from "./config.js";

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

let config: Config;
try {
    config = loadConfig();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
}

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
