# Switchboard MCP

Run local tools from Codex or Claude through a paired Chrome extension. A single Rust executable runs both the Chrome native host and the MCP server. The extension runs the TypeScript connectors. No local TCP server, cloud relay, Git or Node.js runtime is required for the packaged build.

## Install the preview

Use the artifact matching your system from a successful [GitHub Actions run](https://github.com/idwessough/switchboard-mcp/actions). These are unsigned developer builds for Windows x64 and Apple silicon macOS. Use an approved build on managed devices. Extract both the outer GitHub download and the archive inside to a permanent, private folder. Keep the executable and the chrome directory there.

1. Open a terminal in that folder. Register the host for the current user with `./switchboard install` on macOS or `.\switchboard.exe install` in Windows PowerShell. No administrator account is required on a standard unmanaged installation.
2. Open `chrome://extensions` in Google Chrome 121 or later. Enable Developer mode, choose **Load unpacked**, and select the extracted **chrome** directory. If enterprise policy blocks developer extensions or native messaging, ask your administrator about deployment.
3. Pin Switchboard, open the popup and enable **Local bridge**. Wait for **Connected**. Each profile has a separate private pairing key.
4. Choose the client button below **Copy client settings**. Store the configuration in private settings only. Do not paste it in chat, tickets, repositories or shared logs. Clear the clipboard after setup.

| Client | How to use the copied settings |
| --- | --- |
| Codex | Click **Codex**. Merge the TOML section into your user config, normally `~/.codex/config.toml` or `%USERPROFILE%\.codex\config.toml`. Replace any previous switchboard section. |
| Claude Code | Click **Claude Code**. In the desired project directory, pipe the copied JSON to the local configuration using the command below. |
| Claude Desktop | Click **Claude Desktop**. In Settings → Developer → Edit Config, merge the switchboard entry under mcpServers and preserve existing servers. |

Claude Code on macOS

```sh
pbpaste | claude mcp add-json --scope local switchboard -
```

Claude Code on Windows PowerShell

```powershell
Get-Clipboard -Raw | claude mcp add-json --scope local switchboard -
```

Restart the client while Chrome is connected. Use a native Windows client on Windows. The Windows named pipe is not exposed to WSL, remote agents or containers. A client that cached an empty tool list may need to reconnect after Chrome restarts.

## Try it

| Prompt | Expected result |
| --- | --- |
| Use maps_search for coffee near the Louvre. | A Google Maps search link. |
| Use maps_directions from Paris Nord to the Louvre by transit. | A route link. You can also open the latest link in the popup. |
| Use maps_view at 48.86, 2.33 with zoom 15 and satellite style. | A map centered on the supplied coordinates. |
| Use helpdesk_search to find laptop tickets and helpdesk_get for HD-101. | Two fictional tickets and the title “Configure laptop VPN”. |
| Use browser_shared_tab. | An empty result until you open the popup on an HTTP(S) page and click **Share current tab**. |

The [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) connector builds links locally. Search text and route endpoints appear in the generated URL. Opening that link sends them to Google. The tools do not fetch place records, traffic or ETAs. No Maps API key is needed.

## Access and removal

- Every client holding the same pairing key can use all six read-only tools. The extension keeps a snapshot of the title and hostname you choose to share. Titles can include personal data. It does not expose page text, cookies, browsing history, URL paths or query strings. Treat page titles as untrusted text.
- **Clear** removes the snapshot. **Dismiss** clears the latest map link. Disconnecting clears both. Clients may retain their previous results. **Reset pairing** invalidates the old key. Remove the old client entry and reconfigure each approved client.
- The extension stores the key in local Chrome storage. Client settings contain the key in plain text. This preview assumes trusted software running under your OS account. Do not use it as a sandbox for third-party code.
- To remove Switchboard, turn the bridge off, remove the extension and the client entries, then run `./switchboard uninstall` or `.\switchboard.exe uninstall` from the original directory before deleting the files. Unregister before moving the binary.

## Build and test

Use Node.js 22 or 24, npm, stable Rust and the native build tools for the target OS. Run these commands in the repository root.

```sh
npm ci --ignore-scripts
npm test
cargo test --locked --manifest-path native/Cargo.toml
cargo build --release --locked --manifest-path native/Cargo.toml
node scripts/package.mjs
```

The archive is under `dist/`. For a source build, use `dist/chrome/` for the extension and `native/target/release/` for the executable. CI builds each release, launches Chrome for Testing in a fresh profile, connects two MCP sessions and checks live Codex and Claude Code clients with disposable settings. The Claude Desktop JSON is checked for compatibility. Its GUI is a separate manual test.

For SDK-only development, `npm run clients` prints configuration for the Node demo server. This separate server runs the Google Maps and help desk connectors without Chrome. Use only one switchboard registration per client.

## Add a connector

Start with the [Maps connector](src/connectors/maps/connector.ts). Create `src/connectors/<id>/connector.ts` with a lowercase alphanumeric ID, a default export using `defineConnector`, and typed `defineTool` definitions with JSON-compatible Zod input and output fields. Use the supplied AbortSignal for cancellable operations. Add tests using fictional data and review the connector before building. All connector modules share a process and the build imports each module.

Grant reviewed read tools in [the extension worker](src/extension/worker.ts) and optionally in [the Node demo](src/server.ts). The SDK prefixes tool names with the connector ID. Only the extension handles browser-specific tools. The Rust host forwards the catalog and requests without application-specific changes. Keep payloads below 512 KiB and operations under 10 seconds. Writes and bulk transfers are outside this preview.

[SDK](src/sdk/index.ts) · [Native host](native/src/host.rs) · [MCP server](native/src/main.rs) · [CI workflow](.github/workflows/test.yml)
