const el = (id: string) => document.getElementById(id)!;
const live = el("live") as HTMLInputElement;
const enabled = el("enabled") as HTMLInputElement;
const send = (op: string, extra = {}) => chrome.runtime.sendMessage({ op, ...extra });

async function refresh(op = "status") {
  const state = await send(op, { enabled: enabled.checked });
  if (state.error) {
    el("notice").textContent = "Open a regular web page and click the toolbar icon again.";
    return;
  }
  enabled.checked = state.enabled;
  if (!live.disabled) live.checked = state.live;
  el("liveLabel").classList.toggle("live",state.live);
  el("clearLists").hidden = !state.shared;
  el("count").textContent = state.shared ? "(" + state.shared + " shared)" : "";
  enabled.disabled = false;
  el("state").textContent = state.connected ? "Connected" : state.enabled ? "Host unavailable" : "Off";
  el("status").classList.toggle("live", state.connected);
  el("setup").hidden = !state.enabled || state.connected;
  el("connected").hidden = !state.connected;
  el("map").hidden = !state.map;
  const link = el("destination") as HTMLAnchorElement;
  link.textContent = state.map?.label ?? "";
  if (state.map) link.href = state.map.url;
  else link.removeAttribute("href");
  el("shared").textContent = state.hostname ?? "No tab shared";
  el("clear").hidden = !state.hostname;
  el("forget").hidden = !state.enabled;
}
enabled.onchange = () => { void refresh("enable"); };
for (const op of ["retry", "share", "clear", "dismiss", "forget"]) {
  el(op).onclick = () => {
    if (op === "forget" && !confirm("Disconnect paired clients and replace the pairing key?")) return;
    el("notice").textContent = "";
    void refresh(op);
  };
}
for (const client of ["codex", "code", "claude"]) {
  el(client).onclick = async () => {
    const { executable, key } = await send("config");
    if (!key) return;
    const config = { command: executable, args: ["mcp"], env: { SWITCHBOARD_KEY: key } };
    const text = client === "codex" ?
      '[mcp_servers.switchboard]\ncommand = ' + JSON.stringify(executable) +
      '\nargs = ["mcp"]\nenv = { SWITCHBOARD_KEY = "' + key + '" }' :
      client === "code" ? JSON.stringify({ type: "stdio", ...config }) :
      JSON.stringify({ mcpServers: { switchboard: config } }, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      el("notice").textContent = "Copied private configuration. Keep it out of source control.";
    } catch { el("notice").textContent = "Clipboard unavailable. Reopen this popup and retry."; }
  };
}
live.onchange = async () => {
  live.disabled = true;
  try {
    const access = { origins:["https://www.google.com/*"] };
    if (live.checked) {
      if (await chrome.permissions.request(access)) await send("live",{on:true});
    } else {
      await send("live",{on:false});
      await chrome.permissions.remove(access);
    }
  } finally { live.disabled=false; await refresh(); }
};
let snapshot: {title:string; places:{name:string;rating?:number}[]}[] = [];
for (const id of ["names","places"]) {
  el(id).onclick = async () => {
    el("publish").hidden = true;
    const state = await send("preview",{index:id==="names"});
    snapshot = state.snapshot ?? [];
    el("preview").textContent = snapshot.length ? snapshot.map(l =>
      [l.title, ...l.places.map(p=>p.name + (p.rating ? " ★ " + p.rating : ""))].join("\n")).join("\n")
      : "Open Saved or a list in Google Maps, wait for the rows to load, then retry from the toolbar.";
    el("publish").hidden = !snapshot.length;
  };
}
for (const op of ["publish","clearLists"]) {
  el(op).onclick = async () => {
    const state = await send(op,op==="publish"?{snapshot}:{});
    snapshot = [];
    el("preview").textContent = state.error ? "Unable to update." : op==="publish" ? "Shared for 15 minutes." : "Sharing cleared.";
    el("publish").hidden=true;
    await refresh();
  };
}
void refresh();
setInterval(() => { void refresh(); }, 1200);
export {};
