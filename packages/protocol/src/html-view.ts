import { z } from "zod"

/** The largest HTML view `render_html` takes: 512 KiB. */
export const MAX_VIEW_BYTES = 512 * 1024

/** The longest view title. */
export const MAX_VIEW_TITLE = 120

/** The CDN views load libraries and fonts from: npm packages on jsDelivr. */
export const VIEW_CDN = "https://cdn.jsdelivr.net"

/** A library a view may load: its name, its npm package at an exact version, and its browser build. */
export interface ViewLibrary {
  name: string
  pkg: string
  file: string
}

/**
 * The libraries a `render_html` view may load, pinned. The tool description offers exactly these
 * and the view's content security policy allows exactly their package folders, so both come from
 * this one list.
 */
export const VIEW_LIBRARIES = [
  { name: "Chart.js", pkg: "chart.js@4.5.1", file: "dist/chart.umd.min.js" },
  { name: "D3", pkg: "d3@7.9.0", file: "dist/d3.min.js" },
] as const satisfies readonly ViewLibrary[]

/** The CDN folder of an npm package at an exact version (`name@version`), ending in `/`. */
export const viewPackageUrl = (pkg: string): string => `${VIEW_CDN}/npm/${pkg}/`

/** The URL a view's `<script src>` loads a library from. */
export const viewLibraryScript = (library: ViewLibrary): string =>
  `${viewPackageUrl(library.pkg)}${library.file}`

/**
 * A self-contained HTML view a bot rendered with `render_html` (a chart, table or small
 * dashboard). It lives on the call's `tool_end` event, so it goes when the chat goes, and is only
 * ever shown in a sandboxed frame (the app's view frame page, opaque origin), never in the app's
 * origin.
 */
export const HtmlView = z.object({
  title: z.string().min(1).max(MAX_VIEW_TITLE),
  html: z.string().min(1),
})

export type HtmlView = z.infer<typeof HtmlView>

/** The light or dark look the chat passes into a view. */
export const ViewAppearance = z.enum(["light", "dark"])

export type ViewAppearance = z.infer<typeof ViewAppearance>

/**
 * The MCP Apps (`io.modelcontextprotocol/ui`) methods the view frame speaks, as JSON-RPC 2.0, so a
 * bot's view and an MCP server's `ui://` app can share one bridge.
 */
export const VIEW_METHODS = {
  /** Frame → chat: the frame page is listening for the view. */
  ready: "ui/notifications/sandbox-proxy-ready",
  /** Chat → frame: the framed view to write, once. */
  content: "ui/notifications/sandbox-resource-ready",
  /** Frame → chat: the view's content height changed. */
  size: "ui/notifications/size-changed",
  /** Frame → chat (a request): open an http(s) link the user clicked. */
  openLink: "ui/open-link",
  /** Chat → frame: the user switched between light and dark. */
  context: "ui/notifications/host-context-changed",
  /** Frame → chat: the user pressed Escape inside the view. Ours, not MCP Apps'. */
  escape: "kriya/notifications/escape",
} as const

const JsonRpc = z.literal("2.0")

/**
 * What a view frame posts to the chat: that it is ready for the view's HTML, the content height,
 * a link the user clicked, or an Escape press.
 */
export const ViewFrameMessage = z.discriminatedUnion("method", [
  z.object({ jsonrpc: JsonRpc, method: z.literal(VIEW_METHODS.ready) }),
  z.object({ jsonrpc: JsonRpc, method: z.literal(VIEW_METHODS.escape) }),
  z.object({
    jsonrpc: JsonRpc,
    method: z.literal(VIEW_METHODS.size),
    params: z.object({ height: z.number().positive().finite() }),
  }),
  z.object({
    jsonrpc: JsonRpc,
    id: z.union([z.string().max(64), z.number().int()]),
    method: z.literal(VIEW_METHODS.openLink),
    params: z.object({ url: z.url({ protocol: /^https?$/ }) }),
  }),
])

export type ViewFrameMessage = z.infer<typeof ViewFrameMessage>

/** What the chat posts to a ready view frame: the framed view to write into it, once. */
export interface ViewContentMessage {
  jsonrpc: "2.0"
  method: typeof VIEW_METHODS.content
  params: { html: string }
}

/** What the chat posts to a view when the user switches between light and dark. */
export interface ViewThemeMessage {
  jsonrpc: "2.0"
  method: typeof VIEW_METHODS.context
  params: { theme: ViewAppearance }
}

/** The chat's answer to a view's `ui/open-link` request. */
export interface ViewResultMessage {
  jsonrpc: "2.0"
  id: string | number
  result: Record<string, never>
}

/** The widths a preview checks a view at: a phone, then the chat column on a desktop. */
export const PREVIEW_WIDTHS = [360, 728] as const

/** The most console lines a preview keeps, and how long each may be. */
export const MAX_PREVIEW_CONSOLE = 20
export const MAX_PREVIEW_LINE = 500

/** A console line the view logged while it was checked (CSP blocks and uncaught errors included). */
export const PreviewConsoleLine = z.object({
  level: z.enum(["error", "warning", "info", "debug"]),
  text: z.string().max(MAX_PREVIEW_LINE),
})

export type PreviewConsoleLine = z.infer<typeof PreviewConsoleLine>

/** How the view laid out at one width. */
export const PreviewLayout = z.object({
  width: z.int().positive(),
  /** Its content height in CSS pixels. */
  height: z.int().min(0),
  /** Content wider than the frame, so it scrolls sideways. */
  overflows: z.boolean(),
  /** Chart canvases that drew nothing. */
  blankCanvases: z.int().min(0),
})

export type PreviewLayout = z.infer<typeof PreviewLayout>

/**
 * What the desktop app saw when it loaded a view in a hidden window before the bot rendered it:
 * the layout at each of `PREVIEW_WIDTHS`, and what the view logged.
 */
export const ViewPreview = z.object({
  layouts: z.array(PreviewLayout).max(PREVIEW_WIDTHS.length),
  console: z.array(PreviewConsoleLine).max(MAX_PREVIEW_CONSOLE),
})

export type ViewPreview = z.infer<typeof ViewPreview>

/** `RunnerHub.previewView`: the view's HTML and the look to check it in. */
export const PreviewViewInput = z.object({
  html: z.string().min(1).max(MAX_VIEW_BYTES),
  appearance: ViewAppearance,
})

export type PreviewViewInput = z.infer<typeof PreviewViewInput>
