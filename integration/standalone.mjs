import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { checkClients } from "./clients.mjs";

if (process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
  throw new Error("Run the client integration tests on GitHub-hosted runners.");
}
delete process.env.GOOGLE_MAPS_API_KEY;
const command = resolve("standalone/target/release",process.platform === "win32" ? "switchboard-api.exe" : "switchboard-api");
const client = new Client({name:"standalone-test",version:"0.1.0"});
try {
  await client.connect(new StdioClientTransport({command}));
  const {tools} = await client.listTools();
  assert.deepEqual(tools.map(t=>t.name).sort(), ["maps_details","maps_directions","maps_search","maps_view"]);
  for (const [name,args] of Object.entries({
    maps_search:{query:"Coffee & tea"}, maps_details:{query:"Louvre Paris",place_id:"ABC"},
    maps_directions:{origin:"A",destination:"B",mode:"transit"}, maps_view:{latitude:0,longitude:0},
  })) {
    const reply = await client.callTool({name,arguments:args});
    assert.equal(reply.structuredContent?.status,"link_only");
    assert.equal(new URL(reply.structuredContent.url).origin,"https://www.google.com");
  }
  assert.equal((await client.callTool({name:"maps_search",arguments:{query:" "}})).isError,true);
  console.log("All four standalone tools passed over stdio.");
} finally {
  await client.close();
}
const dir = await mkdtemp(join(tmpdir(),"Switchboard API "));
try {
  await checkClients(dir,JSON.stringify({command,args:[]}), '[mcp_servers.switchboard]\ncommand = '+JSON.stringify(command)+'\n');
} finally {
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
}
