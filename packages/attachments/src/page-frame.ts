import { PAGE_CDN } from "./pages"

/**
 * The frame every published page is served in: Kriya's colours and fonts as CSS variables on
 * `:root`, a base sheet that puts the page straight on the chat background, and a small script
 * that reports the page's height to the chat, takes light/dark switches from it, and hands link
 * clicks up (a sandboxed frame cannot open them). Pure; the page's own styles come later in the
 * document, so they win over all of it.
 */

/** Colours a page reads, per appearance. `--chart-1` is Kriya's accent. */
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

/** The same faces the chat uses, from the one CDN pages may load from. */
const FONT_SHEETS = [
  `${PAGE_CDN}/npm/@fontsource-variable/geist@5.3.0/index.css`,
  `${PAGE_CDN}/npm/@fontsource-variable/jetbrains-mono@5.3.0/index.css`,
]

const SHARED =
  '--radius:0.625rem;--font-sans:"Geist Variable",ui-sans-serif,system-ui,sans-serif;--font-mono:"JetBrains Mono Variable",ui-monospace,Menlo,monospace;'

const declarations = (appearance: keyof typeof COLORS) =>
  `color-scheme:${appearance};${Object.entries(COLORS[appearance])
    .map(([name, value]) => `${name}:${value};`)
    .join("")}`

/** The attribute the script sets when the chat forces light or dark; otherwise the OS decides. */
const THEME_ATTRIBUTE = "data-kriya-theme"

/** The 8px gutter leaves room for focus rings and shadows at the frame's edge. */
const BASE_CSS =
  "html{box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}" +
  "html::-webkit-scrollbar{display:none}*,*::before,*::after{box-sizing:inherit}body{margin:0}" +
  "code,kbd,pre,samp{font-family:var(--font-mono)}" +
  ":where(:focus-visible){outline:2px solid var(--ring);outline-offset:-2px}"

const THEME_CSS =
  `:root{${SHARED}${declarations("light")}}` +
  `@media (prefers-color-scheme: dark){:root:not([${THEME_ATTRIBUTE}=light]){${declarations("dark")}}}` +
  `:root[${THEME_ATTRIBUTE}=dark]{${declarations("dark")}}` +
  BASE_CSS

/**
 * Reads the chat's appearance from `#kriya-theme=` before paint, then listens for switches; when
 * framed, posts the page height on every resize and turns http(s) link clicks into requests to
 * the chat. Opened on its own, the page follows the OS and links behave normally.
 */
const FRAME_SCRIPT = `(function(){var r=document.documentElement,A=${JSON.stringify(THEME_ATTRIBUTE)};function set(t){if(t==="light"||t==="dark")r.setAttribute(A,t)}var m=/[#&]kriya-theme=(light|dark)/.exec(location.hash);if(m){set(m[1]);try{history.replaceState(history.state,"",location.pathname+location.search)}catch(e){}}if(window.parent===window)return;var P=window.parent;window.addEventListener("message",function(e){var d=e.data;if(e.source===P&&d&&d.kriya==="theme")set(d.appearance)});var h=0,z=function(){var v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h||v<=0)return;h=v;P.postMessage({kriya:"size",height:v},"*")};if(window.ResizeObserver){var o=new ResizeObserver(z);o.observe(r);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body)})}document.addEventListener("DOMContentLoaded",z);window.addEventListener("load",z);document.addEventListener("click",function(e){var l=e.target&&e.target.closest?e.target.closest("a[href]"):null,u;if(!l||!e.isTrusted)return;try{u=new URL(l.getAttribute("href"),document.baseURI)}catch(x){return}if(!/^https?:$/.test(u.protocol))return;e.preventDefault();P.postMessage({kriya:"link",url:u.href},"*")},true)})();`

const FRAME_MARKUP = [
  ...FONT_SHEETS.map((href) => `<link rel="stylesheet" href="${href}">`),
  `<style id="kriya-frame">${THEME_CSS}</style>`,
  `<script>${FRAME_SCRIPT}</script>`,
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

/** A page's HTML with Kriya's frame (theme, base sheet, height and link script) put in its head. */
export function framePage(html: string): string {
  const at = insertAt(html)
  const charset = /<meta\s[^>]*charset/i.test(html.slice(0, 4096)) ? "" : '<meta charset="utf-8">'
  const viewport = /<meta\s[^>]*name\s*=\s*["']?viewport/i.test(html)
    ? ""
    : '<meta name="viewport" content="width=device-width, initial-scale=1">'

  return `${html.slice(0, at)}${charset}${viewport}${FRAME_MARKUP}${html.slice(at)}`
}
