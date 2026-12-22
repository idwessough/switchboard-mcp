import type { Listing, Operation, PageData } from "../connectors/maps/live.js";

// Runs in Chrome's isolated world. Keep the entire reader self-contained.
// Never return raw page text, account UI, personal annotations or session state.
export function readPage(op: Operation): PageData | null {
  if (location.origin !== "https://www.google.com" || !location.pathname.startsWith("/maps/")) return null;
  const main = document.querySelector<HTMLElement>('[role="main"]');
  if (!main) return null;
  const clean = (s?: string | null) => s?.replace(/[\ue000-\uf8ff]/g, "").replace(/\s+/g," ").trim().slice(0,250) || undefined;
  const text = (e?: Element | null) => clean((e as HTMLElement)?.innerText);
  const rating = (el: Element) => {
    const label = el.querySelector('[aria-label*=" stars" i], [aria-label*=" star " i]')?.getAttribute("aria-label") ?? "";
    const score = label.match(/([0-5](?:[.,]\d+)?)\s+stars?\b/i);
    const count = label.match(/([\d,]+)\s+reviews?/i);
    return {
      rating: score ? Number(score[1]!.replace(",", ".")) : undefined,
      reviewCount: count ? Number(count[1]!.replaceAll(",", "")) : undefined,
    };
  };
  if (op === "directions") {
    const blocks = Array.from(main.querySelectorAll<HTMLElement>(".MespJc"));
    if (!blocks.length) {
      for (const h of main.querySelectorAll<HTMLElement>("h1")) {
        const row = h.closest<HTMLElement>('[id^="section-directions-trip"], .aIFjbc');
        if (row && !blocks.includes(row)) blocks.push(row);
      }
    }
    const routes = blocks.slice(0,5).flatMap(row => {
      const duration = text(row.querySelector(".Fk3sm")) ?? clean(row.innerText.split("\n").find(s => /\b(min|hr|hours?|days?)\b/.test(s)));
      if (!duration || !/\d/.test(duration)) return [];
      return [{ duration, distance:text(row.querySelector(".ivN21e")), summary:text(row.querySelector("h1")) }];
    });
    if (routes.length) return { routes };
  } else {
    const feed = main.querySelector('[role="feed"]');
    if (feed) {
      const places: Listing[] = [];
      for (const row of feed.querySelectorAll<HTMLElement>('[role="article"]')) {
        if (row.querySelector('[aria-label="Sponsored"]')) continue;
        const anchor = row.querySelector<HTMLAnchorElement>('a[href*="/maps/place/"]');
        const name = clean(anchor?.getAttribute("aria-label")) ?? text(row.querySelector(".fontHeadlineSmall"));
        if (!name || !anchor || anchor.origin !== location.origin) continue;
        const lines = row.innerText.split("\n").map(clean).filter((line): line is string => !!line);
        const info = lines.find(line => line.includes("·") && !/^(Open|Closed|Closes|Opens)/i.test(line));
        const parts = info?.split("·").map(s=>s.trim()).filter(Boolean);
        places.push({ name, ...rating(row), category:parts?.[0],
          address: parts && parts.length > 1 ? parts.at(-1) : undefined,
          hours: lines.find(line => /^(Open|Closed|Closes|Opens)\b/i.test(line)),
          url: anchor.origin + anchor.pathname });
        if (places.length === 10) break;
      }
      if (places.length) return { places };
    } else {
      const name = text(main.querySelector("h1"));
      const item = (id: string) => main.querySelector<HTMLElement>('[data-item-id^="' + id + '"]');
      const field = (id: string) => clean((item(id)?.getAttribute("aria-label") ?? "").replace(/^(Address|Phone|Website):\s*/i, ""));
      if (name && (item("address") || item("authority") || item("phone:") || main.querySelector("h1.DUwDvf"))) {
        const business = {
          name, ...rating(main.querySelector(".F7nice") ?? main),
          category:text(main.querySelector("button.DkEaL")), address:field("address"),
          phone:field("phone:"), website:field("authority"), hours:field("oh"),
          url:location.pathname.startsWith("/maps/place/") ? location.origin + location.pathname : undefined,
        };
        return op === "details" ? { business } : { places:[business] };
      }
    }
  }
  return /can't find|no results found|no routes found|could not calculate/i.test(main.innerText.slice(0,650)) ? { empty:true } : null;
}
