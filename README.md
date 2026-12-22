# Switchboard MCP

Build a typed application connector once and expose its tools to Codex and Claude through a local MCP server. This first release includes a TypeScript SDK, an MCP adapter and a read-only help desk with three fictional tickets. It needs no API keys or browser permissions.

## Run locally

Use Node.js 22 or 24 and npm on Windows or macOS. Run these commands from the repository root in PowerShell or a macOS terminal.

```sh
npm ci --ignore-scripts
npm test
npm run clients
```

The tests compile the project and exercise real MCP subprocesses. The last command prints configuration with absolute paths for this machine. It leaves existing settings alone. Rebuild with `npm run build` after edits. Run `node dist/server.js` only through a client or MCP inspector. It waits for protocol messages on stdin.

## Connect a client

- **Codex** — Merge the printed TOML section into your Codex config.toml. See the [MCP guide](https://developers.openai.com/codex/mcp/).
- **Claude Code** — From the repository root, run `claude mcp add --scope local switchboard -- node dist/server.js` for a quick check in that directory. For use from other directories, use the absolute paths printed by `npm run clients` and quote both paths. Verify with `claude mcp get switchboard`.
- **Claude Desktop** — Merge the printed switchboard entry into the mcpServers object in Settings → Developer → Edit Config. Preserve any other entries.

Restart the client or open a fresh session. Ask it to **use helpdesk_search to find laptop tickets, then use helpdesk_get for HD-101**. Expect HD-101 and HD-103 in search and “Configure laptop VPN” as the title of HD-101.

## Add a connector

1. Copy [the example](src/connectors/helpdesk/connector.ts) into `src/connectors/<id>/connector.ts`. Use a lowercase ID starting with a letter, followed by letters or digits.
2. Default-export a `defineConnector` with typed `defineTool` entries. Use plain JSON-compatible Zod fields, declare every returned field and use the provided AbortSignal for network calls. Give each tool a short local name. The registry prefixes it with the connector ID.
3. Add a test with sanitized responses. Run `npm test`. The build discovers every connector directory automatically. Only add reviewed code, since importing a module runs its top-level code.
4. Grant individual tools in [the host](src/server.ts) when ready. The demo host permits exactly two reads. For writes, supply an explicit policy and a trusted per-call confirmation handler. Check the user, destination and operation in the application adapter before dispatch. Never blindly retry a write.

[SDK](src/sdk/index.ts) · [MCP adapter](src/sdk/mcp.ts) · [Test matrix](.github/workflows/test.yml)

The SDK checks grants on each call. The MCP listing is built at startup, so restart the server to refresh advertised tools after grant changes. Connectors share a process and are trusted application code. This milestone does not include browser session access, a Rust host, native installers or live business integrations.
