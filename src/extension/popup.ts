const el = (id: string) => document.getElementById(id)!;
const enabled = el("enabled") as HTMLInputElement;
const send = (op: string, extra = {}) => chrome.runtime.sendMessage({ op, ...extra });

async function refresh(op = "status") {
  const state = await send(op, { enabled: enabled.checked });
  if (state.error) {
    el("notice").textContent = "Open a regular web page and click the toolbar icon again.";
    return;
  }
  enabled.checked = state.enabled;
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
void refresh();
setInterval(() => { void refresh(); }, 1200);
export {};
