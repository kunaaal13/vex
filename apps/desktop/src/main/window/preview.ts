import {
  MAX_PREVIEW_CONSOLE,
  MAX_PREVIEW_LINE,
  PREVIEW_WIDTHS,
  type PreviewConsoleLine,
  PreviewLayout,
  type ViewAppearance,
  VIEW_METHODS,
  type ViewPreview,
} from "@vex/core/attachments/html-view-schema"
import { frameView, VIEW_FRAME_PATH, VIEW_FRAME_STYLE_ID } from "@vex/core/attachments/view-frame"
import { BrowserWindow, type WebContents, type WebFrameMain } from "electron"
import { z } from "zod"

import { PAGE_ORIGIN } from "./urls"

/** How long a view has to load its libraries and finish its first layout. */
const LOAD_MS = 10_000

/** How long charts get to draw after load (Chart.js animates for about a second). */
const SETTLE_MS = 1_000

/** How long a layout gets to settle after the frame changes width. */
const RESIZE_MS = 400

/** How long one script in the hidden window may run before the check gives up. */
const SCRIPT_MS = 3_000

/**
 * The hidden window's own page: one frame on the app's view frame page, sandboxed exactly as the
 * chat's, and a `start(html)` that sends it the framed view once the frame is ready. It is a
 * `data:` page, so it has no origin of the app's and nothing to reach.
 */
const HOST_PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="f" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${PAGE_ORIGIN}${VIEW_FRAME_PATH}" style="display:block;border:0;width:${PREVIEW_WIDTHS[0]}px;height:200px"></iframe><script>(function(){var f=document.getElementById("f"),ready=false,html=null;function go(){if(!ready||html===null)return;f.contentWindow.postMessage({jsonrpc:"2.0",method:${JSON.stringify(VIEW_METHODS.content)},params:{html:html}},"*");html=null}window.addEventListener("message",function(e){var d=e.data;if(e.source===f.contentWindow&&d&&d.method===${JSON.stringify(VIEW_METHODS.ready)}){ready=true;go()}});window.start=function(h){html=h;go()};window.size=function(w){f.style.width=w+"px"}})();</script>`

/**
 * Measures the view from inside its frame: content height as the chat's frame script takes it,
 * whether it is wider than the frame, and canvases with not one painted pixel (WebGL ones are
 * skipped).
 */
const MEASURE = `(function(){var r=document.documentElement,blank=0;document.querySelectorAll("canvas").forEach(function(c){if(!c.width||!c.height){blank++;return}try{var x=c.getContext("2d");if(!x)return;var p=x.getImageData(0,0,c.width,c.height).data;for(var i=3;i<p.length;i+=4)if(p[i]!==0)return;blank++}catch(e){}});return{width:Math.round(r.clientWidth),height:Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height),overflows:r.scrollWidth>r.clientWidth+1,blankCanvases:blank}})()`

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs `code` in `frame` and parses what it returns with `schema`, giving up after `SCRIPT_MS`
 * (a view's script may hang its page, or change what a measuring script returns).
 */
async function read<T>(frame: WebFrameMain, code: string, schema: z.ZodType<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The view stopped responding")), SCRIPT_MS)
  })

  try {
    return schema.parse(await Promise.race([frame.executeJavaScript(code), timeout]))
  } finally {
    clearTimeout(timer)
  }
}

/** Runs one of the host page's own calls (`start`, `size`), which return nothing. */
async function call(frame: WebFrameMain, code: string): Promise<void> {
  await read(frame, `(${code}, null)`, z.null())
}

/** The view's frame once its document is written and loaded, or an error after `LOAD_MS`. */
async function loadedFrame(contents: WebContents): Promise<WebFrameMain> {
  const deadline = Date.now() + LOAD_MS

  while (Date.now() < deadline) {
    const frame = contents.mainFrame.frames[0]

    // The frame page's own document is complete at once; the view carries Vex's frame sheet.
    const state = frame
      ? await read(
          frame,
          `document.readyState+":"+!!document.getElementById(${JSON.stringify(VIEW_FRAME_STYLE_ID)})`,
          z.string(),
        )
      : null

    if (frame && state === "complete:true") return frame

    await wait(100)
  }

  throw new Error("The view did not finish loading in 10 seconds")
}

/** Keeps the hidden window to its one page: no navigation, popups or webviews. */
function confine(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-navigate", (event) => event.preventDefault())
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && event.url !== `${PAGE_ORIGIN}${VIEW_FRAME_PATH}`) {
      event.preventDefault()
    }
  })
  contents.on("will-attach-webview", (event) => event.preventDefault())
}

/** Loads one view in a fresh hidden window and measures it at each preview width. */
async function check(html: string, appearance: ViewAppearance): Promise<ViewPreview> {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // Charts animate on animation frames, which a throttled hidden window would not run.
      backgroundThrottling: false,
    },
  })

  const lines: PreviewConsoleLine[] = []

  // Only the view's own lines, up to the measuring, which reads canvases and logs about it.
  let listening = true

  confine(win.webContents)
  win.webContents.on("console-message", (event) => {
    const fromView = event.frame !== win.webContents.mainFrame

    if (!listening || !fromView || lines.length >= MAX_PREVIEW_CONSOLE) return

    const text = event.message.slice(0, MAX_PREVIEW_LINE)

    // Chromium logs one blocked fetch several times over.
    if (lines.some((line) => line.text === text)) return

    lines.push({ level: event.level, text })
  })

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HOST_PAGE)}`)
    await call(win.webContents.mainFrame, `start(${JSON.stringify(frameView(html, appearance))})`)

    const frame = await loadedFrame(win.webContents)
    const layouts: PreviewLayout[] = []

    await wait(SETTLE_MS)

    listening = false

    for (const width of PREVIEW_WIDTHS) {
      await call(win.webContents.mainFrame, `size(${width})`)
      await wait(RESIZE_MS)

      const measured = await read(frame, MEASURE, PreviewLayout)

      layouts.push({ ...measured, width })
    }

    return { layouts, console: lines }
  } finally {
    win.destroy()
  }
}

/** One check at a time, so a burst of previews never opens a window each. */
let queue: Promise<unknown> = Promise.resolve()

/**
 * Loads a bot's view in a hidden window, in the same frame page, sandbox and policy as the chat,
 * and reports how it laid out at each of `PREVIEW_WIDTHS` and what it logged. For `html_preview`,
 * through the built-in runner.
 */
export function previewView(html: string, appearance: ViewAppearance): Promise<ViewPreview> {
  const next = queue.then(() => check(html, appearance))

  queue = next.catch(() => undefined)

  return next
}
