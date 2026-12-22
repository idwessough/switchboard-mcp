import { setMapsReader, type Operation, type PageData } from "../connectors/maps/live.js";
import { readPage } from "./maps-page.js";

export const mapsOrigin = "https://www.google.com/*";
let grant: AbortController | undefined;
let running = 0;
export function isLive() { return !!grant; }
export function disableLive() {
  grant?.abort();
  grant = undefined;
  setMapsReader();
}

export async function enableLive() {
  if (!await chrome.permissions.contains({ origins: [mapsOrigin] })) return false;
  grant ??= new AbortController();
  setMapsReader(readMaps);
  return true;
}

async function readMaps(op: Operation, href: string, cancelled: AbortSignal): Promise<PageData | null> {
  const url = new URL(href);
  if (!grant || running >= 2 || url.origin !== "https://www.google.com" ||
      !["/maps/search/", "/maps/dir/"].includes(url.pathname) || href.length > 2048) return null;
  const signal = AbortSignal.any([cancelled, grant.signal, AbortSignal.timeout(21000)]);
  url.searchParams.set("hl","en");
  let id: number | undefined;
  let taken = false;
  const activated = (event: {tabId:number}) => { if (id === event.tabId) taken = true; };
  running++;
  try {
    signal.throwIfAborted();
    const tab = await chrome.tabs.create({ active:false, url:"about:blank" });
    id = tab.id;
    if (!id || tab.incognito) return null;
    chrome.tabs.onActivated.addListener(activated);
    // Check profile and ownership before submitting a query.
    const empty = await chrome.tabs.get(id);
    if (taken || empty.active || empty.incognito || signal.aborted) return null;
    await chrome.tabs.update(id, {url:url.href});
    let previous: PageData | null = null;
    while (!signal.aborted && !taken) {
      await new Promise(resolve => setTimeout(resolve, 450));
      if (taken || signal.aborted) break;
      const current = await chrome.tabs.get(id);
      if (current.active || current.incognito) { taken = true; break; }
      if (!current.url?.startsWith("https://www.google.com/maps/")) {
        if (current.status === "complete") return null;
        continue;
      }
      const result = await chrome.scripting.executeScript({
        target: { tabId:id }, func:readPage, args:[op],
      }).catch(() => []);
      const data = result[0]?.result;
      if (data && !taken && !signal.aborted) {
        if (previous && JSON.stringify(previous) === JSON.stringify(data)) return data;
        previous = data;
      }
    }
    return null;
  } finally {
    running--;
    chrome.tabs.onActivated.removeListener(activated);
    if (id && !taken) {
      const current = await chrome.tabs.get(id).catch(() => null);
      if (current && !current.active) await chrome.tabs.remove(id).catch(() => {});
    }
  }
}
