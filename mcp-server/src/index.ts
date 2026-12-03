import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const server = createServer();

const transport = new StdioServerTransport();

await server.connect(transport);

console.error("Architecture Center MCP Server started");