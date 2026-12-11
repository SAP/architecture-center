/**
 * Protection against DNS rebinding and cross-site requests to the local server,
 * as required by the MCP Streamable HTTP transport spec:
 *
 *   - Host header: when the server only listens on loopback, the request must be
 *     addressed to localhost, 127.0.0.1, [::1] (or the host of PUBLIC_URL, for
 *     setups behind a proxy or tunnel). A rebinding attack arrives with the
 *     attacker's hostname instead. Not enforced when the operator has explicitly
 *     exposed the server to the network, since the legitimate hostnames are unknown.
 *   - Origin header: if present it must be a loopback origin or the PUBLIC_URL
 *     origin. Browsers always send Origin on cross-site requests; non-browser MCP
 *     clients usually send none, and those requests are accepted.
 *
 * This is not authentication.
 */
import type { NextFunction, Request, Response } from "express";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";

import type { Config } from "./config.js";

const LOOPBACK_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

function parseUrl(value: string): URL | undefined {
    try {
        return new URL(value);
    } catch {
        return undefined;
    }
}

function isLoopbackHostname(hostname: string): boolean {
    return LOOPBACK_HOSTNAMES.includes(hostname.toLowerCase());
}

/** Hostnames the server accepts in the Host header. */
export function allowedHostnames(config: Pick<Config, "baseUrl">): string[] {
    const publicHost = parseUrl(config.baseUrl)?.hostname;
    return publicHost && !isLoopbackHostname(publicHost)
        ? [...LOOPBACK_HOSTNAMES, publicHost]
        : LOOPBACK_HOSTNAMES;
}

export function isAllowedOrigin(origin: string, config: Pick<Config, "baseUrl" | "hosts">): boolean {
    const url = parseUrl(origin);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
        return false; // includes the literal "null" origin sent by sandboxed pages
    }

    if (isLoopbackHostname(url.hostname)) {
        return true;
    }

    const publicOrigin = parseUrl(config.baseUrl)?.origin;
    if (publicOrigin && url.origin === publicOrigin) {
        return true;
    }

    // An operator who set HOST=<address> expects pages served from that address.
    return config.hosts.some(host => host === url.hostname || `[${host}]` === url.hostname);
}

function reject(res: Response, message: string): void {
    res.status(403).json({
        jsonrpc: "2.0",
        error: { code: -32000, message },
        id: null
    });
}

export function originValidation(config: Pick<Config, "baseUrl" | "hosts">) {
    return (req: Request, res: Response, next: NextFunction): void => {
        const origin = req.headers.origin;

        if (origin === undefined || isAllowedOrigin(origin, config)) {
            next();
            return;
        }

        reject(res, `Origin not allowed: ${origin}`);
    };
}

/** Middleware list to mount before the MCP routes. */
export function localSecurity(config: Config) {
    const middleware = [originValidation(config)];

    if (!config.networkAccessible) {
        middleware.unshift(hostHeaderValidation(allowedHostnames(config)));
    }

    return middleware;
}
