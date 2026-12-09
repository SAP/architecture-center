import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
    it("defaults to port 3000, reachable only from the local machine", () => {
        const config = loadConfig({});

        assert.equal(config.port, 3000);
        assert.deepEqual(config.hosts, ["127.0.0.1", "::1"]);
        assert.equal(config.networkAccessible, false);
        assert.equal(config.baseUrl, "http://localhost:3000");
    });

    it("lets users choose another port", () => {
        const config = loadConfig({ PORT: "4123" });

        assert.equal(config.port, 4123);
        assert.equal(config.baseUrl, "http://localhost:4123");
        assert.equal(config.networkAccessible, false);
    });

    it("rejects an invalid port with a clear message", () => {
        for (const port of ["abc", "0", "70000", "3000.5", "-1"]) {
            assert.throws(() => loadConfig({ PORT: port }), /Invalid PORT/, `PORT=${port}`);
        }
    });

    it("treats an empty PORT or HOST like an unset one", () => {
        const config = loadConfig({ PORT: "  ", HOST: "" });

        assert.equal(config.port, 3000);
        assert.deepEqual(config.hosts, ["127.0.0.1", "::1"]);
    });

    it("only becomes reachable from the network when HOST asks for it", () => {
        assert.equal(loadConfig({ HOST: "0.0.0.0" }).networkAccessible, true);
        assert.equal(loadConfig({ HOST: "::" }).networkAccessible, true);
        assert.equal(loadConfig({ HOST: "192.168.1.20" }).networkAccessible, true);

        assert.equal(loadConfig({ HOST: "127.0.0.1" }).networkAccessible, false);
        assert.equal(loadConfig({ HOST: "localhost" }).networkAccessible, false);
    });

    it("shows a usable URL for the chosen address", () => {
        assert.equal(loadConfig({ HOST: "0.0.0.0", PORT: "3001" }).baseUrl, "http://localhost:3001");
        assert.equal(loadConfig({ HOST: "192.168.1.20" }).baseUrl, "http://192.168.1.20:3000");
    });

    it("prefers PUBLIC_URL and strips trailing slashes", () => {
        const config = loadConfig({ PUBLIC_URL: "https://mcp.example.com//" });

        assert.equal(config.baseUrl, "https://mcp.example.com");
    });
});
