import { chromium } from "playwright";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cp, readFile, mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const origin = "chrome-extension://hdllbfiiobhnfpicaopghimoapihekjk/";
const windows = process.platform === "win32";
const built = resolve("native/target", process.env.BUILD_MODE ?? "debug", windows ? "switchboard.exe" : "switchboard");
const dir = await mkdtemp(join(tmpdir(), "Switchboard smoke "));
const exe = join(dir,windows ? "switchboard.exe" : "switchboard");
await cp(built,exe);
const profile = join(dir, "Profile");
let extension = resolve("dist/chrome");
if (process.env.MAPS_TEST) {
  // Pre-grant the optional origin only in a disposable test copy. Production
  // Chrome requires a human to approve it, which headless Chrome cannot do.
  const test = join(dir, "Extension");
  await cp(extension, test, {recursive:true});
  const file = join(test,"manifest.json");
  const config = JSON.parse(await readFile(file, "utf8"));
  config.host_permissions = config.optional_host_permissions;
  delete config.optional_host_permissions;
  await writeFile(file,JSON.stringify(config));
  extension = test;
}
const name = "io.switchboard.mcp";
const manifest = JSON.stringify({ name, path: exe, description: "Test", type: "stdio", allowed_origins: [origin] });
const clients = [];
let context;
const attempt = async (fn, ms = 10000) => {
  const end = Date.now() + ms;
  while (true) {
    try { return await fn(); } catch (error) {
      if (Date.now() > end) throw error;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
};
async function client(key) {
  const c = new Client({ name: "smoke-test", version: "1.0" });
  clients.push(c);
  await c.connect(new StdioClientTransport({ cwd:windows ? process.cwd() : dir, command: exe, args: ["mcp"], env: { SWITCHBOARD_KEY: key } }));
  return c;
}
try {
  if (windows) {
    if (!process.env.GITHUB_ACTIONS) throw new Error("Run the Windows registration test on a clean CI runner.");
    execFileSync(exe, ["install"]);
  } else {
    const folder = join(profile,"NativeMessagingHosts");
    await mkdir(folder, {recursive:true});
    await writeFile(join(folder, name+".json"), manifest);
    const env = {...process.env, HOME:dir};
    execFileSync(exe, ["install"], {env,cwd:dir});
    execFileSync(exe, ["uninstall"], {env,cwd:dir});
  }
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_BIN || chromium.executablePath(),
    headless: true, channel: "chromium",
    args: [...(process.env.MAPS_TEST==="fixture" ? ["--host-resolver-rules=MAP www.google.com ~NOTFOUND"] : []),"--disable-extensions-except=" + extension, "--load-extension=" + extension, "--no-first-run"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(origin+"popup.html");
  await page.locator("#enabled").check();
  await page.locator("#status.live").waitFor({timeout:3000}).catch(async () => {
    console.error(await page.evaluate(async ()=>(await chrome.runtime.sendMessage({op:"status"})).connectionError));
    await page.locator("#retry").click();
  });
  await page.locator("#status.live").waitFor().catch(async error => {
    console.error(await page.locator("#state").textContent());
    console.error(await page.evaluate(() => new Promise(resolve => {
      const port = chrome.runtime.connectNative("io.switchboard.mcp");
      port.onDisconnect.addListener(()=>resolve(chrome.runtime.lastError?.message));
      setTimeout(()=>{ port.disconnect();resolve("Host reachable"); }, 800);
    })));
    throw error;
  });
  console.log("Chrome connected to the native host.");
  // Capture the exact config a user would copy, without touching the real clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {value: {
      writeText: async text => { window.savedConfig = text; },
    }});
  });
  const copy = async id => {
    await page.evaluate(() => { window.savedConfig = ""; });
    await page.locator("#" + id).click();
    await page.waitForFunction(() => !!window.savedConfig);
    return page.evaluate(() => window.savedConfig);
  };
  const code = await copy("code");
  const desktop = JSON.parse(await copy("claude")).mcpServers.switchboard;
  const codex = await copy("codex");
  const key = JSON.parse(code).env.SWITCHBOARD_KEY;
  assert.ok(key.length === 64 && desktop.env.SWITCHBOARD_KEY === key && codex.includes(key));
  assert.equal(await realpath(desktop.command),await realpath(exe));
  const a = await client(key);
  const b = await client(key);
  const names = async c => (await c.listTools()).tools.map(t=>t.name).sort();
  const expected = ["browser_shared_tab","helpdesk_get","helpdesk_search", "maps_details", "maps_directions", "maps_list_places", "maps_lists", "maps_search", "maps_view"];
  assert.deepEqual(await names(a),expected);
  assert.deepEqual(await names(b),expected);
  const map = await b.callTool({name:"maps_directions",arguments:{origin:"Paris Nord",destination:"Louvre",mode:"transit"}});
  const route = new URL(map.structuredContent.url);
  assert.equal(route.searchParams.get("travelmode"),"transit");
  await page.locator("#destination").waitFor();
  assert.equal(await page.locator("#destination").getAttribute("href"),route.href);
  await page.locator("#dismiss").click();
  await page.locator("#map").waitFor({state:"hidden"});
  const read = c => c.callTool({name:"helpdesk_get",arguments:{id:"HD-101"}});
  const calls = await Promise.all([read(a),read(b),a.callTool({name:"browser_shared_tab",arguments:{}})]);
  for (const r of calls.slice(0,2)) assert.equal(r.structuredContent?.ticket.title,"Configure laptop VPN");
  assert.deepEqual(calls[2].structuredContent,{tab:null});
  for (const bad of [{name:"helpdesk_get",arguments:{id:"HD-101", extra:true}},{name:"unknown",arguments:{}}]) {
    assert.equal((await a.callTool(bad)).isError,true);
  }
  console.log("Concurrent sessions, schemas, denied calls and empty snapshot passed.");
  if (process.env.MAPS_TEST) {
    const {testMaps} = await import("./maps.mjs");
    await testMaps(context,page,a,process.env.MAPS_TEST==="live");
  }
  if (process.env.CLIENT_TESTS) {
    const {checkClients} = await import("./clients.mjs");
    await checkClients(dir,code,codex);
  }
  await page.locator("#enabled").uncheck();
  await attempt(async () => assert.equal((await read(a)).isError,true));
  await page.locator("#enabled").check();
  await attempt(async () => assert.deepEqual(await names(a), expected));
  page.once("dialog", dialog=>dialog.accept());
  await page.locator("#forget").click();
  await attempt(async () => assert.equal((await read(b)).isError,true));
  await page.locator("#status.live").waitFor();
  const next = JSON.parse(await copy("code")).env.SWITCHBOARD_KEY;
  assert.ok(key !== next);
  const fresh = await client(next);
  await attempt(async () => assert.deepEqual(await names(fresh),expected));
  console.log("Disconnect, reconnect and pairing reset passed.");
  if (process.env.POPUP_PREVIEW) {
    await page.setViewportSize({width:348,height:510});
    await page.screenshot({path:process.env.POPUP_PREVIEW});
  }
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
  await context?.close();
  if (windows && process.env.GITHUB_ACTIONS) execFileSync(exe,["uninstall"]);
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:300});
}
