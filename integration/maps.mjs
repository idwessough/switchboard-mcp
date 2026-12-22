import assert from "node:assert/strict";

export async function testMaps(context,page,client,live) {
  const call = async (name,args={})=>{
    const response = await client.callTool({name, arguments:args});
    assert.ok(!response.isError, name+" failed");
    return response.structuredContent;
  };
  if (live) {
    const start = await context.newPage();
    await start.goto("https://www.google.com/maps/?hl=en",{waitUntil:"domcontentloaded"});
    if (new URL(start.url()).hostname === "consent.google.com") {
      await start.getByRole("button",{name:"Reject all"}).first().click();
      await start.waitForURL("https://www.google.com/maps/**",{waitUntil:"domcontentloaded"}).catch(()=>{});
      await start.locator('[role="main"], #searchboxinput, input[role=combobox]').first().waitFor({timeout:15000});
    }
    await start.close();
  } else {
    await context.route("https://www.google.com/maps/**", async route=>{
      const target = new URL(route.request().url());
      console.log("Rendering fixture",target.pathname);
      const sample = target.pathname.includes("/dir/") ?
        '<div class="MespJc"><div class="Fk3sm">18 min</div><div class="ivN21e">1.2 km</div><h1>via Test Street</h1></div>' :
        target.searchParams.get("query")?.startsWith("Louvre") ?
        '<h1>Example Museum</h1><span aria-label="4.3 stars 2,155 reviews"></span><button data-item-id="address" aria-label="Address: Museum Square"></button><a data-item-id="authority" aria-label="Website: example.test"></a><button data-item-id="phone:1" aria-label="Phone: 1234"></button>' :
        '<div role="feed"><div role="article"><a href="/maps/place/Demo" aria-label="Cafe">Cafe</a><span aria-label="4.2 stars">4.2</span><div>Coffee shop · Main Street</div></div></div>';
      await route.fulfill({ contentType:"text/html", body:'<div role="main">'+sample+'</div>' });
    });
  }
  await page.bringToFront();
  await page.locator("#live").check();
  await page.locator("#liveLabel.live").waitFor();
  const search = await call("maps_search",{query:"coffee near Louvre Paris",limit:3});
  const detail = await call("maps_details",{query:"Louvre Museum Paris"});
  const travel = await call("maps_directions",{origin:"Gare du Nord Paris",destination:"Louvre Paris",mode:"walking"});
  console.log("Maps response status",search.status,detail.status,travel.status);
  for (const data of [search,detail,travel]) assert.equal(data.status,"live");
  assert.ok(search.places[0]?.rating > 0);
  assert.ok(detail.business?.rating && detail.business.address && detail.business.website);
  assert.ok(travel.routes[0]?.duration);
  if (!live) {
    assert.equal(detail.business.reviewCount,2155);
    assert.equal(detail.business.phone,"1234");
    assert.equal(travel.routes[0].duration,"18 min");
  }
  console.log("Place search, details, ratings and travel times passed.");
  if (!live) {
    // Use rendered local fixtures instead of collecting a real account's private lists.
    const lists = await context.newPage();
    await lists.goto("https://www.google.com/maps/saved");
    const panel = async html => lists.setContent('<div role="main">'+html+'</div>');
    const click = id => page.evaluate(id=>document.getElementById(id).click(),id);
    const preview = async (id, name) => {
      await click(id);
      await page.waitForFunction(name=>document.querySelector("#preview").textContent.includes(name),name);
    };
    const publish = async () => {
      await click("publish");
      await page.waitForFunction(()=>document.querySelector("#preview").textContent.includes("15 minutes"));
    };
    await lists.bringToFront();
    await panel('<h1>Saved</h1><button class="SMP2wb"><h2>City walk</h2>3 places</button><button class="SMP2wb"><h2>Weekend</h2>2 places</button>');
    await preview("names","Weekend");
    assert.deepEqual((await call("maps_lists")).lists,[]);
    await publish();
    assert.deepEqual((await call("maps_lists")).lists.map(l=>l.title),["City walk","Weekend"]);
    await panel('<h1>City walk</h1><div role="listitem"><h2>Demo Café</h2><span aria-label="4,6 étoiles"></span><p>Secret notes</p></div>');
    await preview("places","Demo Café");
    const read = () => call("maps_list_places",{title:"City walk"});
    assert.equal((await read()).status,"not_shared");
    await publish();
    const shared = await read();
    assert.deepEqual(shared.places,[{name:"Demo Café",rating:4.6}]);
    assert.ok(!JSON.stringify(shared).includes("Secret"));
    await click("clearLists");
    await page.waitForFunction(()=>document.querySelector("#clearLists").hidden);
    assert.deepEqual((await call("maps_lists")).lists,[]);
    assert.equal((await read()).status,"not_shared");
    await lists.close();
    await page.bringToFront();
    console.log("Saved list preview, explicit sharing, private note exclusion and clearing passed.");
  }
}
