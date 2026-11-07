import { z } from "zod"

/** The largest page `page_publish` stores: 512 KiB of HTML. */
export const MAX_PAGE_BYTES = 512 * 1024

/** The longest page title. */
export const MAX_PAGE_TITLE = 120

/** A published page's id: the last segment of its R2 key and of `/api/pages/<id>`. */
export const PageId = z.uuid()

export type PageId = z.infer<typeof PageId>

/**
 * A self-contained HTML page a bot published with `page_publish`, by reference: the HTML stays in
 * R2 (`u/<userId>/pages/<id>`) and is only ever served sandboxed, never in the app's origin.
 */
export const PageRef = z.object({
  id: PageId,
  title: z.string().min(1).max(MAX_PAGE_TITLE),
  size: z.int().nonnegative().max(MAX_PAGE_BYTES),
})

export type PageRef = z.infer<typeof PageRef>
