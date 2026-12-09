/**
 * Runtime settings, read from environment variables.
 *
 *   PORT        TCP port to listen on (default 3000)
 *   HOST        Address to listen on. By default the server only accepts connections
 *               from the local machine (127.0.0.1 and ::1). Set it explicitly, e.g.
 *               HOST=0.0.0.0, to make the server reachable from the network.
 *               The server has no authentication, so only do that deliberately.
 *   PUBLIC_URL  URL printed at startup, for when the server is behind a proxy.
 */

export interface Config {
    port: number;
    /** Addresses to listen on, one listener each. */
    hosts: string[];
    /** True if the server is reachable from other machines. */
    networkAccessible: boolean;
    /** Base URL shown to the user at startup (no trailing slash). */
    baseUrl: string;
}

const LOOPBACK_HOSTS = ["127.0.0.1", "::1"];
const LOCAL_ONLY = new Set(["127.0.0.1", "::1", "localhost"]);
const ALL_INTERFACES = new Set(["0.0.0.0", "::"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const rawPort = env.PORT?.trim() || "3000";
    const port = Number(rawPort);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(
            `Invalid PORT "${rawPort}": expected a whole number between 1 and 65535.`
        );
    }

    const host = env.HOST?.trim();
    const hosts = host ? [host] : LOOPBACK_HOSTS;
    const networkAccessible = hosts.some(address => !LOCAL_ONLY.has(address));

    // Show "localhost" when listening locally or on all interfaces; otherwise the
    // address the user explicitly chose.
    const displayHost =
        !host || LOCAL_ONLY.has(host) || ALL_INTERFACES.has(host) ? "localhost" : host;

    const baseUrl = (env.PUBLIC_URL?.trim() || `http://${displayHost}:${port}`)
        .replace(/\/+$/, "");

    return { port, hosts, networkAccessible, baseUrl };
}
