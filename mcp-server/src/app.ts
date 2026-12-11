import express, { type ErrorRequestHandler } from "express";
import { StreamableHTTPServerTransport } from
    "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { ContentProvider } from "./content-provider.js";
import type { Config } from "./config.js";
import { localSecurity } from "./security.js";
import { createServer } from "./server.js";

/** MCP requests are small JSON-RPC messages; anything larger is rejected before parsing. */
export const MAX_BODY_SIZE = "64kb";

function jsonRpcError(code: number, message: string) {
    return { jsonrpc: "2.0", error: { code, message }, id: null };
}

/** Answers body-parsing and unexpected errors as JSON-RPC, without Express's HTML page and stack trace. */
const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
        next(error);
        return;
    }

    if (error?.type === "entity.too.large") {
        res.status(413).json(jsonRpcError(-32600, `Request body too large (limit ${MAX_BODY_SIZE}).`));
    } else if (error?.type === "entity.parse.failed") {
        res.status(400).json(jsonRpcError(-32700, "Parse error: request body is not valid JSON."));
    } else {
        console.error("Unhandled error while serving a request:", error);
        res.status(500).json(jsonRpcError(-32603, "Internal server error."));
    }
};

/**
 * The HTTP application. `provider` is shared by all requests, so the parsed docs
 * index is built once (each request still gets its own McpServer).
 */
export function createApp(provider: ContentProvider, config: Config): express.Express {
    const app = express();

    app.use(localSecurity(config));
    app.use(express.json({ limit: MAX_BODY_SIZE }));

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

    app.use(errorHandler);

    return app;
}
