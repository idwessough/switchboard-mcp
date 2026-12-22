import { z } from "zod";

export const listing = z.strictObject({
  name: z.string().max(250),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  category: z.string().optional(),
  address: z.string().optional(),
  hours: z.string().optional(),
  phone: z.string().optional(),
  website: z.string().optional(),
  url: z.string().optional(),
});
export const route = z.strictObject({
  duration: z.string(), distance: z.string().optional(), summary: z.string().optional(),
});
export const live = {
  source: z.literal("Google Maps"),
  status: z.enum(["live","link_only","no_results","unavailable"]),
  message: z.string().optional(),
  retrievedAt: z.string().optional(),
};
export type Listing = z.infer<typeof listing>;
export type Route = z.infer<typeof route>;
export type Operation = "search" | "details" | "directions";
export type PageData = { business?: Listing; places?: Listing[]; routes?: Route[]; empty?: boolean };
type Reader = (op: Operation, url: string, signal: AbortSignal) => Promise<PageData | null>;
let reader: Reader | undefined;
export function setMapsReader(next?: Reader) { reader = next; }

export async function lookup(op: Operation, url: string, signal: AbortSignal, shouldRead = true) {
  const source = "Google Maps" as const;
  if (!reader || !shouldRead) return { source, status: "link_only" as const,
    message: shouldRead ? "Enable Live Maps in the Switchboard Chrome popup to read results." : "Link only. Supply an explicit origin for route times." };
  let data;
  try { data = await reader(op, url, signal); }
  catch { signal.throwIfAborted(); }
  signal.throwIfAborted();
  if (!data) return {source, status:"unavailable" as const,
    message:"Open Google Maps in the paired profile, check site access and any consent prompt, then retry. The page may have changed."};
  if (data.empty) return {source, status:"no_results" as const};
  return {source, status:"live" as const, retrievedAt:new Date().toISOString(), data};
}
