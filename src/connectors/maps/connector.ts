import { z } from "zod";
import { defineConnector, defineTool } from "../../sdk/index.js";

const place = z.string().trim().min(1).max(200).describe("Place name, address or latitude,longitude");
const output = { url: z.string().url().max(2048), label: z.string() };

function link(action: "search" | "dir" | "@", params: Record<string, string>, label: string) {
  const url = new URL("https://www.google.com/maps/" + action + (action === "@" ? "" : "/"));
  url.search = new URLSearchParams({ api: "1", ...params }).toString();
  return { url: url.href, label };
}

export default defineConnector({
  id: "maps",
  title: "Google Maps",
  tools: [
    defineTool({
      name: "search",
      description: "Create a Google Maps place search link. Returns a link to open, without live listings or ratings.",
      permission: "read",
      input: { query: place },
      output,
      execute: ({ query }) => link("search", { query }, query),
    }),
    defineTool({
      name: "directions",
      description: "Create a Google Maps route link. If the origin is omitted, Maps selects it when opened. No ETA or traffic data.",
      permission: "read",
      input: {
        origin: place.optional(), destination: place,
        mode: z.enum(["driving", "walking", "bicycling", "transit"]).optional(),
      },
      output,
      execute({ origin, destination, mode }) {
        return link("dir", {
          destination, ...(origin && { origin }), ...(mode && { travelmode: mode }),
        }, (origin ?? "Start") + " → " + destination);
      },
    }),
    defineTool({
      name: "view",
      description: "Create a Google Maps link centered on coordinates with a chosen zoom and map style.",
      permission: "read",
      input: {
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        zoom: z.number().int().min(0).max(21).optional(),
        style: z.enum(["roadmap", "satellite", "terrain"]).optional(),
      },
      output,
      execute({ latitude, longitude, zoom, style }) {
        const center = latitude + "," + longitude;
        return link("@", { map_action: "map", center, zoom: String(zoom ?? 14), basemap: style ?? "roadmap" }, center);
      },
    }),
  ],
});
