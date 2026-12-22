import { spawn, spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";

export async function checkClients(dir, code, codex) {
  // Windows locks a process's working directory until all child processes exit.
  // Keep the keys in the disposable config directory, not the working directory.
  const cwd = process.platform === "win32" ? process.cwd() : dir;
  const key = JSON.parse(code).env?.SWITCHBOARD_KEY;
  const env = {
    ...process.env,
    CODEX_HOME: join(dir, "codex"), CLAUDE_CONFIG_DIR: join(dir, "claude"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  await mkdir(env.CODEX_HOME);
  await mkdir(env.CLAUDE_CONFIG_DIR);
  const npm = process.env.CLIENT_TESTS === "npm";
  const claude = npm ? resolve(".clients/node_modules/@anthropic-ai/claude-code/bin/claude.exe") : "claude";
  const run = (args, input) => {
    const result = spawnSync(claude,args,{cwd,env,input,encoding:"utf8",timeout:35000});
    if (result.error) throw result.error;
    if (result.status !== 0) {
      const error = key ? result.stderr.replaceAll(key,"[redacted]") : result.stderr;
      throw new Error("Claude " + args[1] + " failed: " + error.slice(0,300));
    }
    return result.stdout;
  };
  run(["mcp","add-json","--scope","local","switchboard","-"], code);
  const result = run(["mcp","get","switchboard"]);
  assert.ok(result.includes("Connected"),"Claude did not report Connected");
  console.log("Claude Code connected.");

  await writeFile(join(env.CODEX_HOME, "config.toml"), codex, {mode:0o600});
  const args = ["app-server","--stdio"];
  if (npm) args.unshift(resolve(".clients/node_modules/@openai/codex/bin/codex.js"));
  const child = spawn(npm ? process.execPath : "codex",args,{env,cwd,stdio:["pipe","pipe","ignore"]});
  let id = 0;
  const pending = new Map();
  createInterface({input:child.stdout}).on("line",line=>{
    const msg = JSON.parse(line);
    if (!pending.has(msg.id)) return;
    const {resolve,reject,timer} = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(timer);
    if (msg.error) reject(new Error("Codex RPC error " + msg.error.code));
    else resolve(msg.result);
  });
  const send = payload => child.stdin.write(JSON.stringify(payload)+"\n");
  const request = (method,params) => new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(new Error("Codex timeout: " + method)),30000);
    pending.set(++id,{resolve,reject,timer});
    send({id,method,params});
  });
  try {
    await request("initialize",{clientInfo:{name:"switchboard_test",title:"Test",version:"0.2.0"},capabilities:{experimentalApi:true}});
    send({method:"initialized"});
    const {thread} = await request("thread/start",{ephemeral:true,cwd});
    if (!key) {
      const call = (tool, args) => request("mcpServer/tool/call", {threadId:thread.id,server:"switchboard",tool,arguments:args});
      const result = await call("maps_search",{query:"Paris"});
      assert.equal(result.structuredContent?.status, "link_only");
      const route = await call("maps_directions",{origin:"A",destination:"B",mode:"walking"});
      assert.equal(new URL(route.structuredContent.url).searchParams.get("travelmode"), "walking");
      console.log("Codex called standalone Maps tools.");
      return;
    }
    const reply = await request("mcpServer/tool/call",{threadId:thread.id,server:"switchboard",tool:"helpdesk_get",arguments:{id:"HD-101"}});
    assert.equal(reply.structuredContent?.ticket?.title,"Configure laptop VPN");
    const route = await request("mcpServer/tool/call",{threadId:thread.id,server:"switchboard",tool:"maps_directions",arguments:{origin:"Gare du Nord Paris",destination:"Louvre Paris",mode:"walking"}});
    assert.equal(new URL(route.structuredContent.url).searchParams.get("travelmode"), "walking");
    if (process.env.MAPS_TEST) {
      assert.ok(route.structuredContent.routes[0]?.duration);
      const places = await request("mcpServer/tool/call",{threadId:thread.id,server:"switchboard",tool:"maps_search",arguments:{query:"coffee near Louvre Paris"}});
      assert.ok(places.structuredContent.places[0]?.rating > 0);
      console.log("Codex received ratings and route durations.");
    }
    console.log("Codex called helpdesk_get and maps_directions through Chrome.");
  } finally {
    child.stdin.end();
    for (const {timer} of pending.values()) clearTimeout(timer);
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once("exit",resolve);
      setTimeout(()=>child.kill(),2000).unref();
    });
  }
}
