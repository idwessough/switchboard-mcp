import test from "node:test";
import assert from "node:assert/strict";
import { browser, clearTab, shareTab } from "../dist/extension/browser.js";
import { createRegistry } from "switchboard-mcp";

test("the browser tool returns only the explicitly shared snapshot", async t => {
  let tab = { title: "Budget", url: "https://example.test/private/path?code=secret#note" };
  let queries = 0;
  globalThis.chrome = { tabs: { query: async opts => {
    assert.deepEqual(opts, {active:true, currentWindow:true});
    queries++;
    return [tab];
  } } };
  t.after(() => { delete globalThis.chrome; clearTab(); });
  const registry = createRegistry([browser], { allowed: (_, access) => access === "read" });
  const call = () => registry.call("browser_shared_tab", {}, {signal:new AbortController().signal});
  assert.deepEqual(await call(), {tab:null});
  assert.equal(queries, 0);
  await shareTab();
  tab = {title:"New page",url:"https://another.test"};
  assert.deepEqual(await call(), {tab:{title:"Budget",hostname:"example.test"}});
  assert.equal(queries, 1);
  clearTab();
  assert.deepEqual(await call(), {tab:null});
  for (tab of [{url:"chrome://settings"}, {url:"file:///private.txt"}, {url:"https://example.test",incognito:true}, {}]) {
    await assert.rejects(shareTab());
    assert.deepEqual(await call(), {tab:null});
  }
});
