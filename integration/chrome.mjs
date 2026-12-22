import { chromium } from "playwright";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const origin = "chrome-extension://hdllbfiiobhnfpicaopghimoapihekjk/";
const windows = process.platform === "win32";
const exe = resolve("native/target", process.env.BUILD_MODE ?? "debug", windows ? "switchboard.exe" : "switchboard");
const dir = await mkdtemp(join(tmpdir(), "Switchboard smoke "));
const profile = join(dir, "Profile");
const extension = resolve("dist/chrome");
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
  await c.connect(new StdioClientTransport({ command: exe, args: ["mcp"], env: { SWITCHBOARD_KEY: key } }));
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
    execFileSync(exe, ["install"], {env});
    execFileSync(exe, ["uninstall"], {env});
  }
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_BIN || chromium.executablePath(),
    headless: true, channel: "chromium",
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension, "--no-first-run"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(origin+"popup.html");
  await page.locator("#enabled").check();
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
  const key = await page.evaluate(async () => (await chrome.storage.local.get("key")).key);
  const a = await client(key);
  const b = await client(key);
  const names = async c => (await c.listTools()).tools.map(t=>t.name).sort();
  const expected = ["browser_shared_tab","helpdesk_get","helpdesk_search"];
  assert.deepEqual(await names(a),expected);
  assert.deepEqual(await names(b),expected);
  const read = c => c.callTool({name:"helpdesk_get",arguments:{id:"HD-101"}});
  const calls = await Promise.all([read(a),read(b),a.callTool({name:"browser_shared_tab",arguments:{}})]);
  for (const r of calls.slice(0,2)) assert.equal(r.structuredContent?.ticket.title,"Configure laptop VPN");
  assert.deepEqual(calls[2].structuredContent,{tab:null});
  for (const bad of [{name:"helpdesk_get",arguments:{id:"HD-101", extra:true}},{name:"unknown",arguments:{}}]) {
    assert.equal((await a.callTool(bad)).isError,true);
  }
  console.log("Concurrent sessions, schemas, denied calls and empty snapshot passed.");
  if (process.env.CLIENT_TESTS) {
    const {checkClients} = await import("./clients.mjs");
    await checkClients(dir,exe,key);
  }
  await page.locator("#enabled").uncheck();
  await attempt(async () => assert.equal((await read(a)).isError,true));
  await page.locator("#enabled").check();
  await attempt(async () => assert.deepEqual(await names(a), expected));
  page.once("dialog", dialog=>dialog.accept());
  await page.locator("#forget").click();
  await attempt(async () => assert.equal((await read(b)).isError,true));
  const next = await page.evaluate(async () => (await chrome.storage.local.get("key")).key);
  assert.ok(key !== next);
  const fresh = await client(next);
  await page.locator("#status.live").waitFor();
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
  await rm(dir,{recursive:true,force:true,maxRetries:5});
}
