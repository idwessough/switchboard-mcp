import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Registry } from "./index.js";

export function createServer(registry: Registry) {
  const server = new McpServer({ name: "switchboard-mcp", version: "0.1.0" });
  for (const tool of registry.list()) {
    const readOnly = tool.permission === "read";
    server.registerTool(tool.name, {
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly },
    }, async (input, { signal }) => {
      try {
        const result = await registry.call(tool.name, input, { signal });
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch {
        // Never forward upstream response bodies, stack traces or credentials.
        const text = readOnly ? "Tool unavailable or request failed."
          : "Write unconfirmed. Verify the result before retrying.";
        return { isError: true, content: [{ type: "text", text }] };
      }
    });
  }
  return server;
}
