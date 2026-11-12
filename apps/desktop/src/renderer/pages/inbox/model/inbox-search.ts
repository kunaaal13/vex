import { z } from "zod"

/** Inbox browsing filters, preserved by refresh and browser history. */
export const InboxSearch = z.object({
  filter: z.enum(["all", "needs", "working", "replies", "commitments"]).catch("all").default("all"),
  closed: z.boolean().catch(false).default(false),
  commitment: z.string().max(200).optional().catch(undefined),
})
