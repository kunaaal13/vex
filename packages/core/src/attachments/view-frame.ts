import {
  type HtmlView,
  type ViewAppearance,
  type ViewContentMessage,
  VIEW_LIBRARIES,
  VIEW_METHODS,
  viewLibraryScript,
  viewPackageUrl,
} from "@vex/core/attachments/html-view-schema"

/**
 * The frame every `render_html` view is shown in: its content security policy, Vex's colours
 * and fonts as CSS variables on `:root`, a base sheet that puts the view straight on the chat
 * background and gives plain elements the chat's look, Chart.js defaults to match, and a small
 * script that reports the view's height to the chat, takes light/dark switches from it, and hands
 * link clicks up (a sandboxed frame cannot open them). Pure and browser-safe; the view's own
 * styles come later in the document, so they win over all of it.
 */

/** Colours a view reads, per appearance. `--chart-1` is Vex's accent. */
const COLORS = {
  light: {
    "--background": "#ffffff",
    "--foreground": "#0d0d0d",
    "--muted": "rgb(13 13 13 / 0.04)",
    "--muted-foreground": "rgb(13 13 13 / 0.6)",
    "--card": "#ffffff",
    "--card-foreground": "#0d0d0d",
    "--popover": "#ffffff",
    "--popover-foreground": "#0d0d0d",
    "--secondary": "rgb(13 13 13 / 0.03)",
    "--secondary-foreground": "#0d0d0d",
    "--border": "rgb(13 13 13 / 0.09)",
    "--ring": "#c74614",
    "--primary": "#0d0d0d",
    "--primary-foreground": "#ffffff",
    "--accent": "#c74614",
    "--accent-foreground": "#ffffff",
    "--accent-surface": "#faefea",
    "--accent-surface-foreground": "#9c3610",
    "--destructive": "#e02e2a",
    "--destructive-foreground": "#ffffff",
    "--destructive-surface": "#fdecec",
    "--warning": "#a14a04",
    "--warning-foreground": "#ffffff",
    "--warning-surface": "#fdf3e6",
    "--success": "#047a32",
    "--success-foreground": "#ffffff",
    "--info": "#1d4ed8",
    "--info-foreground": "#ffffff",
    "--code-background": "rgb(13 13 13 / 0.03)",
    "--code-foreground": "#0d0d0d",
    "--chart-1": "#c74614",
    "--chart-2": "#0d9488",
    "--chart-3": "#2563eb",
    "--chart-4": "#9333ea",
    "--chart-5": "#e11d48",
    "--chart-6": "#65a30d",
  },
  dark: {
    "--background": "#111111",
    "--foreground": "#fcfcfc",
    "--muted": "rgb(252 252 252 / 0.04)",
    "--muted-foreground": "rgb(252 252 252 / 0.58)",
    "--card": "#161616",
    "--card-foreground": "#fcfcfc",
    "--popover": "#171717",
    "--popover-foreground": "#fcfcfc",
    "--secondary": "rgb(252 252 252 / 0.03)",
    "--secondary-foreground": "#fcfcfc",
    "--border": "rgb(252 252 252 / 0.09)",
    "--ring": "#f58056",
    "--primary": "#fcfcfc",
    "--primary-foreground": "#111111",
    "--accent": "#f2612d",
    "--accent-foreground": "#111111",
    "--accent-surface": "#230e06",
    "--accent-surface-foreground": "#f58056",
    "--destructive": "#f05a56",
    "--destructive-foreground": "#111111",
    "--destructive-surface": "#2a0d0c",
    "--warning": "#f5b44a",
    "--warning-foreground": "#111111",
    "--warning-surface": "#2a1d06",
    "--success": "#34c46a",
    "--success-foreground": "#111111",
    "--info": "#60a5fa",
    "--info-foreground": "#111111",
    "--code-background": "rgb(252 252 252 / 0.04)",
    "--code-foreground": "#fcfcfc",
    "--chart-1": "#f2612d",
    "--chart-2": "#2dd4bf",
    "--chart-3": "#60a5fa",
    "--chart-4": "#c084fc",
    "--chart-5": "#fb7185",
    "--chart-6": "#a3e635",
  },
} as const

/** The font packages with the faces the chat uses; their sheets load their own font files. */
const FONT_PACKAGES = ["@fontsource-variable/geist@5.3.0", "@fontsource-variable/geist-mono@5.3.0"]

const FONT_SHEETS = FONT_PACKAGES.map((pkg) => `${viewPackageUrl(pkg)}index.css`)

/** CSP sources for the library packages (scripts) and the font packages (sheets and fonts). */
const LIBRARY_SOURCES = VIEW_LIBRARIES.map((library) => viewPackageUrl(library.pkg)).join(" ")
const FONT_SOURCES = FONT_PACKAGES.map(viewPackageUrl).join(" ")

/** The exact script URLs a view may load, one per library in `VIEW_LIBRARIES`. */
export const VIEW_LIBRARY_SCRIPTS = VIEW_LIBRARIES.map(viewLibraryScript)

const SHARED =
  '--radius:0.625rem;--font-sans:"Geist Variable",ui-sans-serif,system-ui,sans-serif;--font-mono:"Geist Mono Variable",ui-monospace,Menlo,monospace;'

const declarations = (appearance: keyof typeof COLORS) =>
  `color-scheme:${appearance};${Object.entries(COLORS[appearance])
    .map(([name, value]) => `${name}:${value};`)
    .join("")}`

/**
 * The policy every view runs under, as a `<meta>` (the frame's `sandbox="allow-scripts"` without
 * `allow-same-origin` already gives it an opaque origin, away from the app's cookies, storage and
 * DOM). It may run its own inline script and style, load scripts only from the pinned
 * `VIEW_LIBRARIES` package folders and sheets and fonts only from the chat's font packages; it may
 * not fetch, frame, submit forms or load outside images (no beacons). Chromium does not hold
 * WebRTC to `connect-src`: the view frame page takes it away (`VIEW_FRAME_HTML`).
 */
export const VIEW_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${LIBRARY_SOURCES}`,
  `style-src 'unsafe-inline' ${FONT_SOURCES}`,
  `font-src data: ${FONT_SOURCES}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

/** The attribute that forces light or dark; without it the OS decides. */
const THEME_ATTRIBUTE = "data-kriya-theme"

/**
 * The 8px gutter leaves room for focus rings and shadows at the frame's edge. Element defaults sit
 * in `:where()` (no specificity), so any rule the view writes wins; they give a view that styles
 * little the chat's compact type scale, tables and controls.
 */
const BASE_CSS =
  "html{box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none;font-variant-numeric:tabular-nums}" +
  "html::-webkit-scrollbar{display:none}*,*::before,*::after{box-sizing:inherit}body{margin:0}" +
  ":where(body>*+*,section>*+*,article>*+*){margin-top:16px}" +
  ":where(h1,h2,h3,h4){margin:0;font-weight:600;line-height:1.3;letter-spacing:-0.01em;text-wrap:balance}" +
  ":where(h1){font-size:18px}:where(h2){font-size:15px}:where(h3,h4){font-size:13px}" +
  ":where(h1,h2,h3,h4)+*{margin-top:6px}:where(p,ul,ol,figure){margin:0}:where(p+p){margin-top:6px}:where(small,figcaption,caption){color:var(--muted-foreground);font-size:12px}" +
  ":where(a){color:var(--accent);text-decoration:underline;text-underline-offset:2px;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent)}" +
  ":where(hr){border:0;border-top:1px solid var(--border);margin:16px 0}" +
  ":where(table){width:100%;border-collapse:collapse;font-size:12px}" +
  ":where(th){text-align:left;font-weight:500;color:var(--muted-foreground)}" +
  ":where(th,td){padding:6px 8px;border-bottom:1px solid var(--border)}:where(td){font-variant-numeric:tabular-nums}" +
  ":where(button,select,input){font:inherit;font-size:12px;color:inherit}" +
  ":where(button){height:28px;padding:0 10px;border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);background:var(--secondary);cursor:pointer}" +
  ":where(button+button){margin-left:6px}:where(button:hover){background:var(--muted)}:where(button[aria-pressed=true],button[aria-selected=true]){background:var(--accent-surface);color:var(--accent-surface-foreground);border-color:transparent}" +
  ":where(details>summary){cursor:pointer;color:var(--muted-foreground);font-size:12px}:where(details[open]>summary){margin-bottom:8px}" +
  ":where(canvas,svg,img){max-width:100%}" +
  "code,kbd,pre,samp{font-family:var(--font-mono);font-size:12px}" +
  ":where(pre){background:var(--code-background);padding:12px;border-radius:var(--radius);overflow:auto}" +
  ":where(:focus-visible){outline:2px solid var(--ring);outline-offset:-2px}"

const THEME_CSS =
  `:root{${SHARED}${declarations("light")}}` +
  `@media (prefers-color-scheme: dark){:root:not([${THEME_ATTRIBUTE}=light]){${declarations("dark")}}}` +
  `:root[${THEME_ATTRIBUTE}=dark]{${declarations("dark")}}` +
  BASE_CSS

/**
 * Chart.js defaults in the chat's look (font, muted ticks, hairline grid, small legend dots,
 * popover tooltips), applied the moment its UMD build assigns `window.Chart`, before the view's
 * own script makes a chart. A view that sets its own options still wins.
 */
const CHART_DEFAULTS = `var K;try{Object.defineProperty(window,"Chart",{configurable:true,get:function(){return K},set:function(c){K=c;try{var s=getComputedStyle(r),v=function(n){return s.getPropertyValue(n).trim()},d=c.defaults,p=d.plugins;d.font.family=v("--font-sans");d.font.size=12;d.color=v("--muted-foreground");d.borderColor=v("--border");d.maintainAspectRatio=false;d.elements.line.borderWidth=2;d.elements.line.tension=0.3;d.elements.point.radius=0;d.elements.point.hoverRadius=4;d.elements.bar.borderRadius=4;p.legend.labels.usePointStyle=true;p.legend.labels.boxWidth=6;p.legend.labels.boxHeight=6;p.legend.labels.padding=14;p.legend.align="start";d.layout.padding={top:4,bottom:4};d.scale.ticks.padding=8;d.scale.border.display=false;var t=p.tooltip;t.backgroundColor=v("--popover");t.titleColor=v("--foreground");t.bodyColor=v("--foreground");t.borderColor=v("--border");t.borderWidth=1;t.padding=8;t.cornerRadius=6;t.usePointStyle=true;t.boxWidth=6;t.boxHeight=6}catch(e){}}})}catch(e){}`

/** A method name as a JavaScript string literal, for the frame scripts. */
const method = (name: keyof typeof VIEW_METHODS) => JSON.stringify(VIEW_METHODS[name])

/**
 * Sets the appearance before paint and lets the host's background show through the frame;
 * listens for switches (`ui/notifications/host-context-changed`); posts the view's height on every resize
 * (`ui/notifications/size-changed`), turns http(s) link clicks into `ui/open-link` requests, and
 * passes on an Escape the view left alone, which the frame would otherwise keep.
 */
const frameScript = (appearance: ViewAppearance) =>
  `(function(){var r=document.documentElement;function set(t){if(t==="light"||t==="dark")r.setAttribute(${JSON.stringify(THEME_ATTRIBUTE)},t)}set(${JSON.stringify(appearance)});${CHART_DEFAULTS};if(window.parent===window)return;r.style.background="transparent";var P=window.parent,send=function(m){m.jsonrpc="2.0";P.postMessage(m,"*")};window.addEventListener("message",function(e){var d=e.data;if(e.source===P&&d&&d.method===${method("context")}&&d.params)set(d.params.theme)});var h=0,n=0,z=function(){var v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h||v<=0)return;h=v;send({method:${method("size")},params:{height:v}})};if(window.ResizeObserver){var o=new ResizeObserver(z);o.observe(r);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body)})}document.addEventListener("DOMContentLoaded",z);window.addEventListener("load",z);document.addEventListener("click",function(e){var l=e.target&&e.target.closest?e.target.closest("a[href]"):null,u;if(!l||!e.isTrusted)return;try{u=new URL(l.getAttribute("href"),document.baseURI)}catch(x){return}if(!/^https?:$/.test(u.protocol))return;e.preventDefault();send({id:"link-"+ ++n,method:${method("openLink")},params:{url:u.href}})},true);document.addEventListener("keydown",function(e){if(e.key==="Escape"&&e.isTrusted&&!e.defaultPrevented)send({method:${method("escape")}})})})();`

/** The frame sheet's id, also used as the load sentinel when previewing a view. */
export const VIEW_FRAME_STYLE_ID = "vex-frame"

/** The frame's head markup: policy first, so it covers everything after it. */
const frameMarkup = (appearance: ViewAppearance) =>
  [
    `<meta http-equiv="Content-Security-Policy" content="${VIEW_CSP}">`,
    ...FONT_SHEETS.map((href) => `<link rel="stylesheet" href="${href}">`),
    `<style id="${VIEW_FRAME_STYLE_ID}">${THEME_CSS}</style>`,
    `<script>${frameScript(appearance)}</script>`,
  ].join("")

/**
 * Blanks comments and raw-text elements (script, style, textarea, title …) without moving any
 * offsets, so a `<head>` written inside one is never taken for the real one.
 */
const blankInert = (html: string) =>
  html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|template)\b[\s\S]*?(?:<\/\1\s*>|$)/gi,
    (match) => " ".repeat(match.length),
  )

/** Where the frame goes: just inside `<head>`, else inside `<html>`, else after the doctype. */
function insertAt(html: string): number {
  const scan = blankInert(html)

  for (const pattern of [/<head(?:\s[^>]*)?>/i, /<html(?:\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const found = pattern.exec(scan)

    if (found) return found.index + found[0].length
  }

  return 0
}

/**
 * Where the desktop app serves the view frame page, on its own origin. A `srcdoc` frame would
 * inherit the app page's CSP, which blocks the view's CDN scripts and fonts.
 */
export const VIEW_FRAME_PATH = "/view-frame"

/**
 * Takes WebRTC away from a view, which could otherwise send data out through STUN/TURN (Chromium
 * does not hold it to `connect-src`). Runs before the view's HTML is written; `document.write`
 * keeps the same Window, and every removal is non-configurable, so the view cannot put them back.
 *
 * - Every `RTC*` / `webkitRTC*` global (and `WebTransport`) becomes a fixed `undefined`.
 * - A nested frame would bring a fresh realm with WebRTC in it (`frame-src` does not cover
 *   `srcdoc`, `javascript:` or `about:blank`), so a mutation observer removes every iframe, frame,
 *   object, embed and fenced frame the moment it is added: before its document loads.
 * - Shadow roots would hide frames from that observer, so `attachShadow`, `setHTMLUnsafe`,
 *   `parseHTMLUnsafe` and `XSLTProcessor` go, `document.write`/`open` go once the view is written,
 *   and declarative `shadowrootmode` attributes in the view are renamed.
 * - The observer calls only functions saved before the view runs, so patched prototypes cannot
 *   blind it.
 */
const NO_WEBRTC = `var w=window,D=Document.prototype,E=Element.prototype,N=NodeList.prototype,C=Function.prototype.call,u=C.bind(Function.prototype.bind),m=function(f){return u(C,f)},g=function(o,k){return m(Object.getOwnPropertyDescriptor(o,k).get)},open=m(D.open),write=m(D.write),close=m(D.close),remove=m(E.remove),all=m(E.querySelectorAll),test=m(RegExp.prototype.test),type=g(Node.prototype,"nodeType"),tag=g(E,"tagName"),added=g(MutationRecord.prototype,"addedNodes"),len=g(N,"length"),item=m(N.item),F=/^(IFRAME|FRAME|OBJECT|EMBED|FENCEDFRAME|PORTAL)$/i,S="iframe,frame,object,embed,fencedframe,portal",i,n;function off(o,k){try{Object.defineProperty(o,k,{value:undefined,writable:false,enumerable:false,configurable:false})}catch(x){}}n=Object.getOwnPropertyNames(w);for(i=0;i<n.length;i++)if(/^(webkit)?RTC|^WebTransport/.test(n[i]))off(w,n[i]);["write","writeln","open","close"].forEach(function(k){off(D,k)});off(Document,"parseHTMLUnsafe");off(E,"attachShadow");off(E,"setHTMLUnsafe");if(w.ShadowRoot)off(ShadowRoot.prototype,"setHTMLUnsafe");off(w,"XSLTProcessor");function cut(r){for(var a=0;a<r.length;a++){var l=added(r[a]);for(var b=0;b<len(l);b++){var x=item(l,b),q,c;if(type(x)!==1)continue;if(test(F,tag(x))){remove(x);continue}q=all(x,S);for(c=0;c<len(q);c++)remove(item(q,c))}}}`

/**
 * The view frame page, served under `VIEW_CSP`: it takes WebRTC and nested frames away
 * (`NO_WEBRTC`), tells the chat it is ready, then writes the one framed view the chat sends back
 * into itself. Only the parent's first `ui/notifications/sandbox-resource-ready` counts.
 */
export const VIEW_FRAME_HTML = `<!doctype html><meta charset="utf-8"><script>(function(){${NO_WEBRTC};var P=w.parent,done=false;w.addEventListener("message",function(e){var d=e.data;if(done||e.source!==P||!d||d.method!==${method("content")}||!d.params||typeof d.params.html!=="string")return;done=true;open(document);new MutationObserver(cut).observe(document,{childList:true,subtree:true});write(document,d.params.html.replace(/shadowrootmode/gi,"data-shadowrootmode"));close(document)});P.postMessage({jsonrpc:"2.0",method:${method("ready")}},"*")})();</script>`

/** A library `<script src>` on a public CDN, any version or file: jsDelivr, unpkg or cdnjs. */
const LIBRARY_SCRIPT =
  /(<script\b[^>]*?\bsrc\s*=\s*["'])https?:\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com|cdnjs\.cloudflare\.com\/ajax\/libs)\/(chart\.js|d3)(?:@[^/"'\s]*)?(?:\/[^"'\s]*)?(["'])/gi

/** The pinned script for a CDN package name (`chart.js`, `d3`), by `VIEW_LIBRARIES`. */
const PINNED_SCRIPT = new Map(
  VIEW_LIBRARIES.map((library) => [library.pkg.split("@")[0] ?? "", viewLibraryScript(library)]),
)

/**
 * Points a view's Chart.js or D3 `<script src>` at the pinned copy the frame's policy allows.
 * New views must already use those URLs (`prepareView`); this keeps views made before the pin
 * (`npm/chart.js`, `chart.js@4`, cdnjs or unpkg copies) drawing instead of loading nothing.
 */
export function pinLibraryScripts(html: string): string {
  return html.replace(LIBRARY_SCRIPT, (match, open: string, name: string, close: string) => {
    const pinned = PINNED_SCRIPT.get(name.toLowerCase())

    return pinned ? `${open}${pinned}${close}` : match
  })
}

/**
 * A view's HTML with Vex's frame (policy, theme in `appearance`, base sheet, Chart.js defaults,
 * height and link script) put at the top of its head, ready to send to the view frame page.
 */
export function frameView(source: string, appearance: ViewAppearance): string {
  const html = pinLibraryScripts(source)
  const at = insertAt(html)
  const charset = /<meta\s[^>]*charset/i.test(html.slice(0, 4096)) ? "" : '<meta charset="utf-8">'

  const viewport = /<meta\s[^>]*name\s*=\s*["']?viewport/i.test(html)
    ? ""
    : '<meta name="viewport" content="width=device-width, initial-scale=1">'

  return `${html.slice(0, at)}${charset}${viewport}${frameMarkup(appearance)}${html.slice(at)}`
}

/** Keeps serialized data inside the script element, including any closing tag in the view. */
const scriptData = (value: string | ViewContentMessage): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c")

/** A standalone HTML export with the same opaque frame and content limits as an in-app view. */
export function downloadableView(view: HtmlView, appearance: ViewAppearance): string {
  const content: ViewContentMessage = {
    jsonrpc: "2.0",
    method: VIEW_METHODS.content,
    params: { html: frameView(view.html, appearance) },
  }

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${VIEW_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vex view</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { background: ${COLORS[appearance]["--background"]}; color-scheme: ${appearance}; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  dialog { max-width: min(24rem, calc(100% - 3rem)); font: 1rem system-ui; overflow-wrap: anywhere; }
</style>
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Vex view"></iframe>
<dialog aria-labelledby="link-title">
  <strong id="link-title">Open external link?</strong>
  <p id="link-origin"></p>
  <button type="button" autofocus>Cancel</button>
  <a target="_blank" rel="noopener noreferrer">Open link</a>
</dialog>
<script>
  const frame = document.querySelector("iframe");
  const dialog = document.querySelector("dialog");
  const link = dialog.querySelector("a");
  const origin = document.getElementById("link-origin");
  const title = ${scriptData(view.title)};
  document.title = title;
  frame.title = title;
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  link.addEventListener("click", () => dialog.close());

  let ready = false;
  window.addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || event.origin !== "null") return;

    const message = event.data;
    if (message?.jsonrpc !== "2.0") return;

    if (!ready && message.method === ${method("ready")}) {
      ready = true;
      frame.contentWindow.postMessage(${scriptData(content)}, "*");
      return;
    }

    if (!ready || message.method !== ${method("openLink")} || dialog.open) return;
    if (document.activeElement !== frame || !navigator.userActivation.isActive) return;
    if (typeof message.params?.url !== "string") return;

    let url;
    try { url = new URL(message.params.url); } catch { return; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    if (url.username || url.password) return;

    // An iframe request can propose a destination. Only the outer page can open it.
    origin.textContent = url.origin;
    link.href = url.href;
    dialog.showModal();
  });

  frame.srcdoc = ${scriptData(VIEW_FRAME_HTML)};
</script>
</html>`
}

/**
 * The file name a downloaded view gets: its title with characters file systems refuse folded to
 * spaces, at most 120 characters, then `.html`.
 */
export function viewFileName(title: string): string {
  const name = Array.from(title, (char) => (char.charCodeAt(0) < 32 ? " " : char))
    .join("")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim()

  return `${name || "View"}.html`
}
