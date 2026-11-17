import { TEMPLATE_CATEGORIES } from "@vex/core/templates/template-schema"
import { z } from "zod"

/** Shareable gallery browsing state; malformed optional filters fall back to the full catalog. */
export const GallerySearch = z.object({
  category: z
    .enum(["All", ...TEMPLATE_CATEGORIES])
    .catch("All")
    .default("All"),
  q: z.string().max(300).catch("").default(""),
  template: z.string().max(200).optional().catch(undefined),
})
