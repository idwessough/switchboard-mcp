import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRegistry, defineTool, defineConnector } from "switchboard-mcp";
import { createServer } from "switchboard-mcp/mcp";

test("two independent stdio sessions discover schemas, validate and call tools", { timeout: 20000 }, async t => {
  await Promise.all(["first", "second"].map(async name => {
    const client = new Client({ name, version: "1.0" });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL("../dist/server.js", import.meta.url))],
      cwd: tmpdir(),
    }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["helpdesk_get", "helpdesk_search", "maps_details", "maps_directions", "maps_search", "maps_view"]);
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.outputSchema.type, "object");
    }
    const result = await client.callTool({ name: "helpdesk_search", arguments: { query: "LAPTOP", limit: 1 } });
    assert.equal(result.structuredContent.tickets.length, 1);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    const record = await client.callTool({ name: "helpdesk_get", arguments: { id: "HD-101" } });
    assert.deepEqual(record.structuredContent.ticket, result.structuredContent.tickets[0]);
    for (const args of [{ query: "  " }, { query: "a", limit: "1" }, { query: "a", extra: 1 }]) {
      assert.equal((await client.callTool({ name: "helpdesk_search", arguments: args })).isError, true);
    }
  }));
});

test("MCP hides private provider errors", async t => {
  const connector = defineConnector({
    id: "private", title: "Test",
    tools: [defineTool({
      name: "fail", description: "Test", input: {}, output: {}, permission: "read",
      execute() { throw new Error("sensitive provider response"); },
    })],
  });
  const server = createServer(createRegistry([connector], { allowed: () => true }));
  const client = new Client({ name: "test", version: "1.0" });
  const [a,b] = InMemoryTransport.createLinkedPair();
  t.after(() => client.close());
  await Promise.all([server.connect(a), client.connect(b)]);
  const result = await client.callTool({ name: "private_fail", arguments: {} });
  assert.equal(result.isError, true);
  assert.doesNotMatch(JSON.stringify(result), /sensitive provider/);
});
