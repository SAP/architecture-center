# SAP Architecture Center MCP Server

A local [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI assistants
(for example Joule Work) search and read the reference architectures of the
[SAP Architecture Center](https://architecture.learning.sap.com).

It runs on your own machine, speaks **Streamable HTTP**, and serves the architecture documents
from local Markdown files. Nothing is sent anywhere.

Tools: `search_architectures`, `get_architecture`, `list_tags`.

## Prerequisites

- Node.js **18 or later** (developed and tested on Node 22) and npm.

## Install and run (colleagues)

You receive a file such as `sap-architecture-center-mcp-0.1.0.tgz`.

```bash
# Install into a private prefix (no admin rights needed)
npm install --global --prefix ~/.sap-architecture-center-mcp ./sap-architecture-center-mcp-0.1.0.tgz

# Start it (works from any directory)
~/.sap-architecture-center-mcp/bin/sap-architecture-center-mcp
```

On startup it prints the content source, the number of indexed documents and the endpoint:

```
Content source: bundled (…/content/ref-arch)
Indexed 138 documents
MCP endpoint URL: http://localhost:3000/mcp
```

If the port is taken, choose another: `PORT=3001 ~/.sap-architecture-center-mcp/bin/sap-architecture-center-mcp`.

### Configure Joule Work

Add a remote MCP server with the URL `http://localhost:3000/mcp` (Streamable HTTP, no authentication).
Keep the server running while you use it. Then ask a question such as
"Which SAP reference architectures cover event-driven integration?" and check that the answer
cites Architecture Center pages.

### Stop, update, uninstall

- **Stop:** press `Ctrl+C` in the terminal where it runs.
- **Update:** install the newer `.tgz` with the same command as above, then restart.
- **Uninstall:** `npm uninstall --global --prefix ~/.sap-architecture-center-mcp sap-architecture-center-mcp`
  (or delete `~/.sap-architecture-center-mcp`).

## Configuration

All settings are environment variables.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | TCP port to listen on. |
| `HOST` | loopback only (`127.0.0.1` and `::1`) | Address to listen on. Set it explicitly (e.g. `0.0.0.0`) to make the server reachable from the network. A warning is printed, because there is no authentication. |
| `PUBLIC_URL` | `http://localhost:<PORT>` | URL printed at startup. Its host and origin are also accepted in the `Host`/`Origin` checks, for use behind a proxy or tunnel. |
| `DOCS_PATH` | see below | Directory with the reference architecture Markdown files. A relative path is resolved against the current working directory. |
| `DOCS_CACHE_TTL_SECONDS` | `300` | How long the parsed index is reused before the local files are re-read. `0` re-reads on every call. |
| `SITE_URL` | `https://architecture.learning.sap.com` | Base URL used for the page links in results. |

### Where the content comes from

In order of precedence:

1. `DOCS_PATH`, if set. An invalid path is an error; there is no silent fallback.
2. `docs/ref-arch/` of the repository, when running from a checkout (development).
3. The `content/ref-arch/` snapshot bundled in the installed package.

The selected source is logged at startup. The server refuses to start if the content directory is
missing, unreadable, or contains no documents.

### The content is a snapshot

The bundled documents are a **snapshot of the Architecture Center taken when the package was built**
(see `content/NOTICE.md` in the package for the date and source commit). Only Markdown is included,
not images or diagrams. The five-minute index cache **only re-reads the local files**; it does not
download anything from GitHub or the portal. To get newer content you need a newer package, or
point `DOCS_PATH` at an up-to-date checkout of `docs/ref-arch`.

## Local security

- By default the server listens on loopback only, so other machines cannot connect.
- It validates the `Host` header (`localhost`, `127.0.0.1`, `[::1]`, plus the `PUBLIC_URL` host) and
  the `Origin` header (loopback origins and the `PUBLIC_URL` origin) to defend against DNS rebinding
  and malicious web pages. Requests without an `Origin` header, as sent by typical MCP clients,
  are accepted.
- With `HOST` set to a non-loopback address, `Host` validation is switched off (the legitimate names
  are unknown); `Origin` validation stays on. There is **no authentication**: anyone who can reach
  the port can search the documents. Only do this on networks you trust.
- The content is public Architecture Center material, and the server has no write access to it.

## Development

From a checkout of [SAP/architecture-center](https://github.com/SAP/architecture-center):

```bash
cd mcp-server
npm install
npm run dev       # tsx watch, serves the repo's docs/ref-arch/ (no bundle needed)
npm test          # unit and integration tests
npm run eval      # search-quality scorecard
npm run build     # compile to dist/
npm start         # run the compiled server
```

## Building the package

```bash
cd mcp-server
npm pack
```

`prepack` runs `npm run build` and `npm run copy-content`, which copies the Markdown documents
(drafts excluded, directory hierarchy preserved) from `../docs/ref-arch/` to `content/ref-arch/`,
together with the Apache-2.0 license and a `NOTICE.md`. The result is
`sap-architecture-center-mcp-0.1.0.tgz`. The package is marked `private`, so `npm publish` refuses
to publish it. `dist/`, `content/` and `*.tgz` are git-ignored.

## License

Apache-2.0. The bundled content is © SAP SE or an SAP affiliate company and architecture-center
contributors; see `content/LICENSE` and `content/NOTICE.md`.
