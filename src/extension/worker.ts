import { z } from "zod";
import { createRegistry } from "../sdk/index.js";
import { connectors } from "../catalog.generated.js";
import { browser, clearTab, shareTab, sharedHost } from "./browser.js";

import { disableLive, enableLive, isLive } from "./maps-session.js";
import { lists, clearLists, sharedLists, previewLists, shareLists } from "./lists.js";

const approved = new Set(["helpdesk_get", "helpdesk_search", "browser_shared_tab", "maps_lists", "maps_list_places", "maps_details", "maps_directions", "maps_search", "maps_view"]);
const extensions = connectors.map(c => c.id === "maps" ? {...c, tools:[...c.tools, ...lists.tools]} : c);
const registry = createRegistry([...extensions, browser], {
  allowed: (name, permission) => enabled && permission === "read" && approved.has(name),
});
const active = new Map<number, AbortController>();
let enabled = false;
let connectionError = "";
let port: chrome.runtime.Port | undefined;
let executable: string | undefined;
let key: string;
let latestMap: {url: string; label: string} | undefined;

function stop() {
  const previous = port;
  port = undefined;
  executable = undefined;
  latestMap = undefined;
  previous?.disconnect();
  for (const controller of active.values()) controller.abort();
  active.clear();
  clearTab();
  clearLists();
}

async function handle(link: chrome.runtime.Port, message: any) {
  if (link !== port || !enabled) return;
  if (message.ready === true && message.version === 1 && typeof message.executable === "string") {
    executable = message.executable;
    await chrome.alarms.clear("reconnect");
    return;
  }
  if (!executable) return;
  if (message.cancel) {
    active.get(message.cancel)?.abort();
    return;
  }
  const { id, request } = message;
  if (!Number.isSafeInteger(id) || active.has(id)) return;
  const controller = new AbortController();
  active.set(id, controller);
  let reply: object = { id, error: true };
  try {
    if (request.op === "list") {
      const tools = registry.list().map(tool => ({
        name: tool.name, description: tool.description,
        inputSchema: z.toJSONSchema(tool.inputSchema, { target: "draft-7", io: "input" }),
        outputSchema: z.toJSONSchema(tool.outputSchema, { target: "draft-7" }),
        annotations: { readOnlyHint: true, destructiveHint: false },
      }));
      reply = { id, tools };
    } else if (request.op === "call") {
      const result = await registry.call(request.name, request.input, { signal: controller.signal });
      if (request.name.startsWith("maps_") && !controller.signal.aborted &&
          typeof result.url === "string" && result.url.startsWith("https://www.google.com/maps/") &&
          typeof result.label === "string") {
        latestMap = { url: result.url, label: result.label };
      }
      reply = { id, result };
    }
    if (new TextEncoder().encode(JSON.stringify(reply)).length > 512 * 1024) reply = { id, error: true };
  } catch {
    reply = { id, error: true };
  } finally {
    if (active.get(id) === controller) active.delete(id);
  }
  if (link === port && enabled && !controller.signal.aborted) link.postMessage(reply);
}

function connect() {
  if (!enabled || port) return;
  const link = chrome.runtime.connectNative("io.switchboard.mcp");
  port = link;
  link.onMessage.addListener(message => { void handle(link, message); });
  link.onDisconnect.addListener(() => {
    connectionError = chrome.runtime.lastError?.message ?? "Host disconnected";
    if (port !== link) return;
    stop();
    if (enabled) void chrome.alarms.create("reconnect", { delayInMinutes: 0.5 });
  });
  link.postMessage({ version: 1, key });
}

async function initialize() {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const saved = await chrome.storage.local.get(["enabled", "key"]);
  enabled = saved.enabled === true;
  key = typeof saved.key === "string" ? saved.key : "";
  if (!/^[0-9a-f]{64}$/.test(key)) await rotate();
  if ((await chrome.storage.local.get("live")).live === true) await enableLive();
  connect();
}
chrome.permissions.onRemoved.addListener(({origins}) => {
  if (origins?.some(origin => origin.includes("www.google.com"))) {
    disableLive();
    clearLists();
    void chrome.storage.local.set({live:false});
  }
});
async function rotate() {
  key = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
  await chrome.storage.local.set({ key });
}

// Serialize popup actions so disabling always clears a pending share.
let queue = initialize();
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "reconnect") void queue.then(connect);
});
chrome.runtime.onStartup.addListener(() => { void queue.then(connect); });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") || sender.id !== chrome.runtime.id) return;
  queue = queue.then(async () => {
    switch (message.op) {
      case "enable":
        enabled = message.enabled === true;
        if (!enabled) stop();
        await chrome.storage.local.set({ enabled });
        connect();
        break;
      case "live":
        if (message.on === true) await enableLive();
        else disableLive();
        await chrome.storage.local.set({live:isLive()});
        break;
      case "preview":
        if (!executable) throw new Error();
        respond({snapshot:await previewLists(message.index === true)});
        return;
      case "publish":
        if (!executable || !Array.isArray(message.snapshot)) throw new Error();
        shareLists(message.snapshot);
        break;
      case "clearLists": clearLists(); break;
      case "retry": connect(); break;
      case "forget":
        stop();
        await rotate();
        connect();
        break;
      case "share":
        if (!executable) throw new Error();
        await shareTab();
        if (!executable) clearTab();
        break;
      case "dismiss": latestMap = undefined; break;
      case "clear": clearTab(); break;
      case "config":
        if (!enabled || !executable) throw new Error();
        respond({ executable, key });
        return;
    }
    respond({ enabled, connectionError, connected: !!executable, hostname: sharedHost(), map: latestMap, live:isLive(), shared:sharedLists().length });
  }).catch(() => respond({ error: true }));
  return true;
});
