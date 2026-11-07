import { z } from "zod"

/** The largest HTML view `render_html` takes: 512 KiB. */
export const MAX_VIEW_BYTES = 512 * 1024

/** The longest view title. */
export const MAX_VIEW_TITLE = 120

/**
 * A self-contained HTML view a bot rendered with `render_html` (a chart, table or small
 * dashboard). It lives on the call's `tool_end` event, so it goes when the chat goes, and is only
 * ever shown in a sandboxed frame (`srcdoc`, opaque origin), never in the app's origin.
 */
export const HtmlView = z.object({
  title: z.string().min(1).max(MAX_VIEW_TITLE),
  html: z.string().min(1),
})

export type HtmlView = z.infer<typeof HtmlView>

/** The light or dark look the chat passes into a view. */
export const ViewAppearance = z.enum(["light", "dark"])

export type ViewAppearance = z.infer<typeof ViewAppearance>

/** What a view posts to the chat: its content height, or a link the user clicked. */
export const ViewFrameMessage = z.discriminatedUnion("kriya", [
  z.object({ kriya: z.literal("size"), height: z.number().positive().finite() }),
  z.object({ kriya: z.literal("link"), url: z.url({ protocol: /^https?$/ }) }),
])

export type ViewFrameMessage = z.infer<typeof ViewFrameMessage>

/** What the chat posts to a view when the user switches between light and dark. */
export interface ViewThemeMessage {
  kriya: "theme"
  appearance: ViewAppearance
}
