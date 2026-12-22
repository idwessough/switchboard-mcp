import { z } from "zod";
import { defineConnector, defineTool } from "../../sdk/index.js";

const ticket = z.strictObject({
  id: z.string(),
  title: z.string(),
  status: z.enum(["open", "closed"]),
});

// Fictional data only. Replace this with a scoped application client for a real connector.
const tickets: z.infer<typeof ticket>[] = [
  { id: "HD-101", title: "Configure laptop VPN", status: "open" },
  { id: "HD-102", title: "Replace meeting room display", status: "closed" },
  { id: "HD-103", title: "Enroll laptop in device management", status: "open" },
];

export default defineConnector({
  id: "helpdesk",
  title: "Demo help desk",
  tools: [
    defineTool({
      name: "search",
      description: "Search fictional help desk tickets by title or ID.",
      permission: "read",
      input: { query: z.string().trim().min(1).max(100), limit: z.number().int().min(1).max(20).optional() },
      output: { tickets: z.array(ticket) },
      execute({ query, limit }) {
        const term = query.toLowerCase();
        const matches = tickets.filter(t => (t.id + " " + t.title).toLowerCase().includes(term));
        return { tickets: matches.slice(0, limit ?? 10) };
      },
    }),
    defineTool({
      name: "get",
      description: "Look up a fictional help desk ticket by ID, such as HD-101.",
      permission: "read",
      input: { id: z.string().regex(/^HD-[0-9]+$/) },
      output: { ticket: ticket.nullable() },
      execute({ id }) {
        return { ticket: tickets.find(t => t.id === id) ?? null };
      },
    }),
  ],
});
