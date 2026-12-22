import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectors } from "./catalog.generated.js";
import { createRegistry } from "./sdk/index.js";
import { createServer } from "./sdk/mcp.js";

// New tools always need an explicit grant, including read-only tools.
const demo = new Set(["helpdesk_search", "helpdesk_get", "maps_details", "maps_directions", "maps_search", "maps_view"]);
const registry = createRegistry(connectors, {
  allowed: (name, permission) => permission === "read" && demo.has(name),
});
await createServer(registry).connect(new StdioServerTransport());
