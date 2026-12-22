import { fileURLToPath } from "node:url";
import { access } from "node:fs/promises";

const entry = fileURLToPath(new URL("../dist/server.js", import.meta.url));
await access(entry);
const config = { command: process.execPath, args: [entry] };
console.log("Codex config.toml\n[mcp_servers.switchboard]");
console.log("command = " + JSON.stringify(config.command));
console.log("args = " + JSON.stringify(config.args));
console.log("\nClaude Code or Claude Desktop JSON");
console.log(JSON.stringify({ mcpServers: { switchboard: config } }, null, 2));
