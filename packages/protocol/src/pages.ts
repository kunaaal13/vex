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

/**
 * Bumped whenever the frame the server wraps every page in (`framePage`) changes. Page URLs carry
 * it (`?v=`), so browsers that cached a page under the old frame fetch it again.
 */
export const PAGE_FRAME_VERSION = 2

/** The light or dark look the chat passes into a framed page. */
export const PageAppearance = z.enum(["light", "dark"])

export type PageAppearance = z.infer<typeof PageAppearance>

/** What a framed page posts to the chat: its content height, or a link the user clicked. */
export const PageFrameMessage = z.discriminatedUnion("kriya", [
  z.object({ kriya: z.literal("size"), height: z.number().positive().finite() }),
  z.object({ kriya: z.literal("link"), url: z.url({ protocol: /^https?$/ }) }),
])

export type PageFrameMessage = z.infer<typeof PageFrameMessage>

/** What the chat posts to a framed page when the user switches between light and dark. */
export interface PageThemeMessage {
  kriya: "theme"
  appearance: PageAppearance
}
