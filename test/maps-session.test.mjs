import test from "node:test";
import assert from "node:assert/strict";
import { createRegistry } from "switchboard-mcp";
import maps from "../dist/connectors/maps/connector.js";
import { setMapsReader } from "../dist/connectors/maps/live.js";
import { clearLists, lists, shareLists } from "../dist/extension/lists.js";

const registry = createRegistry([{...maps, tools:[...maps.tools,...lists.tools]}],{allowed:(_,access)=>access==="read"});
const call = (name,input={}) => registry.call("maps_"+name,input,{signal:new AbortController().signal});

test("saved lists stay private until shared and expire after 15 minutes", async t=>{
  const now = Date.now();
  t.mock.method(Date,"now",()=>now);
  t.after(clearLists);
  assert.deepEqual((await call("lists")).lists,[]);
  shareLists([{title:"Favorites",places:[{name:"Example",rating:4.2}]}]);
  assert.deepEqual((await call("lists")).lists,[{title:"Favorites",sharedPlaces:1}]);
  assert.equal((await call("list_places",{title:"Other"})).status,"not_shared");
  assert.equal((await call("list_places",{title:"Favorites"})).places[0].rating,4.2);
  Date.now.mock.mockImplementation(()=>now + 901000);
  assert.deepEqual((await call("lists")).lists,[]);
  assert.equal((await call("list_places",{title:"Favorites"})).status,"not_shared");
});

test("private notes and arbitrary extra properties are refused",()=>{
  assert.throws(()=>shareLists([{title:"Places",places:[{name:"Demo",note:"hidden"}]}]));
});
test("link only mode, ambiguous results and provider failures stay distinct",async t=>{
  t.after(()=>setMapsReader());
  const query = "Demo";
  assert.equal((await call("search",{query})).status,"link_only");
  let requests = 0;
  setMapsReader(async ()=>{requests++; return {places:[{name:"Demo A"},{name:"Demo B"}]};});
  const result = await call("details",{query});
  assert.equal(result.business,null);
  assert.equal(result.candidates.length,2);
  assert.equal((await call("directions",{destination:query})).status,"link_only");
  assert.equal(requests,1);
  setMapsReader(async ()=>{throw Error("private diagnostic");});
  const failed = await call("search",{query});
  assert.equal(failed.status,"unavailable");
  assert.ok(!JSON.stringify(failed).includes("private diagnostic"));
  setMapsReader(async ()=>({empty:true}));
  assert.equal((await call("search",{query})).status,"no_results");
});
