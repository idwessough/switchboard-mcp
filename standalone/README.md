# Switchboard API

A standalone Rust MCP server for Google Maps. Codex or Claude launches it over standard input and output. It does not install a Chrome host, open a listening port, access browser sessions or read saved lists.

## Quick start

Download the matching **Switchboard-API** artifact from a successful [Standalone Maps MCP run](https://github.com/idwessough/switchboard-mcp/actions/workflows/standalone.yml). Choose macOS ARM64 for Apple silicon, macOS X64 for Intel Macs or Windows X64 for 64-bit Intel and AMD PCs. Extract the archive and keep the executable at a stable, absolute path. These are unsigned developer previews. Follow your organization's software approval process. No installation command or Chrome extension is needed.

Start without a key. Replace the example path with the actual location of the executable. On Windows use the full path ending in `switchboard-api.exe` and double each backslash in JSON or double-quoted TOML strings. Use only one Switchboard configuration per client to prevent duplicate Maps tools.

### Codex

Merge this section into your user `config.toml`, normally in `~/.codex`. See [Codex MCP configuration](https://developers.openai.com/codex/mcp/).

```toml
[mcp_servers.switchboard]
command = "/absolute/path/to/switchboard-api"
env_vars = ["GOOGLE_MAPS_API_KEY"]
```

### Claude Code and Claude Desktop

Use this entry in an approved Claude Code project `.mcp.json` or merge it into the existing Claude Desktop configuration under Settings → Developer → Edit Config. Keep existing servers. The Desktop UI requires separate manual verification.

```json
{
  "mcpServers": {
    "switchboard": {
      "command": "/absolute/path/to/switchboard-api",
      "args": []
    }
  }
}
```

Restart the client and ask it to use `maps_view` for 48.86, 2.33. It should return a Google Maps URL. With no key, tools return `link_only` and make no Google requests.

## Live data

Enable [Places API (New)](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing) and [Routes API](https://developers.google.com/maps/documentation/routes/usage-and-billing) on a billing-enabled Google Cloud project. Restrict a dedicated key to the APIs you need, configure usage quotas and review pricing. Search ratings, business data and traffic-aware routes can incur charges.

Provide `GOOGLE_MAPS_API_KEY` to the server through the client's environment using your approved secrets manager. Codex forwards the named variable above. [Claude Code](https://code.claude.com/docs/en/mcp) supports adding `"env": {"GOOGLE_MAPS_API_KEY": "${GOOGLE_MAPS_API_KEY}"}` inside the server entry in `.mcp.json` when the variable is set. Desktop apps may not inherit shell variables. Leave link mode enabled if secure credential provisioning is unavailable. Never commit a key or paste it into a chat.

When configured, the server sends search terms, place IDs or route endpoints to Google for the requested operation. The server keeps no local history. MCP clients may retain arguments and responses. Follow [Google Maps attribution requirements](https://developers.google.com/maps/documentation/places/web-service/policies) and preserve any third-party attributions.

| Tool | Example | Result |
| --- | --- | --- |
| `maps_search` | Coffee near the Louvre, limit 3 | Up to three places with IDs, ratings and review counts where available |
| `maps_details` | Use the previous query and a returned `place_id` | Business hours, phone and website where available. Query-only matches may return several candidates. |
| `maps_directions` | Walk from Gare du Nord, Paris to the Louvre, Paris | Estimated duration and distance. Omit the origin for a link only. |
| `maps_view` | Center on 48.86, 2.33 at zoom 15 | A link, always generated locally |

Use results only when the status is `live`. An empty result is `no_results`. API failures return tool errors. To disconnect, remove the server entry, restart the client and revoke any dedicated key that is no longer needed.

## Development

From the repository root, build with `cargo build --release --locked --manifest-path standalone/Cargo.toml`. The [workflow](https://github.com/idwessough/switchboard-mcp/blob/main/.github/workflows/standalone.yml) runs Rust tests, calls all four tools over stdio, checks Claude Code connectivity and exercises Codex tool calls. The tests use fixtures without live Google credentials.
