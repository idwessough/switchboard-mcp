import test from "node:test";
import assert from "node:assert/strict";
import { createRegistry } from "switchboard-mcp";
import maps from "../dist/connectors/maps/connector.js";

const registry = createRegistry([maps], {allowed: (_, permission) => permission === "read"});
const call = (action,input) => registry.call("maps_" + action,input,{signal:new AbortController().signal});

test("maps links encode addresses as data, including Unicode and query delimiters", async () => {
  const query = "Café & Co #2 + Montréal?api=0";
  const url = new URL((await call("search",{query})).url);
  assert.equal(url.origin + url.pathname, "https://www.google.com/maps/search/");
  assert.deepEqual(Object.fromEntries(url.searchParams), {api:"1",query});
  const directions = new URL((await call("directions",{destination:query,mode:"transit"})).url);
  assert.deepEqual(Object.fromEntries(directions.searchParams), {api:"1",destination:query,travelmode:"transit"});
  const view = new URL((await call("view",{latitude:48.86,longitude:2.33,zoom:0})).url);
  assert.equal(view.searchParams.get("center"),"48.86,2.33");
  assert.equal(view.searchParams.get("zoom"),"0");
});
test("rejects malformed or oversized Google Maps requests", async () => {
  await assert.rejects(call("view",{latitude:94,longitude:2}));
  await assert.rejects(call("search",{query:" "}));
  await assert.rejects(call("directions",{destination:"Paris",mode:"air"}));
  await assert.rejects(call("directions",{destination:"東".repeat(200),origin:"西".repeat(200)}));
});
