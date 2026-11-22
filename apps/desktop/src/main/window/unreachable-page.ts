import { vexMarkSvg } from "@vex/core/brand/mark"

import { PAGE_ORIGIN } from "./urls"

/** What the failure page says: what actually went wrong. */
export interface UnreachablePage {
  /** What failed, in one line under the heading. */
  detail: string
}

/**
 * The page shown when the window's own page cannot load (in development, the dev server is not
 * running): Vex's mark, a drag strip under the macOS traffic lights, the reason, and a retry.
 */
export function unreachablePageUrl(page: UnreachablePage): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(unreachablePageHtml(page))}`
}

/** The same page as a document, for a request the protocol handler has to answer with a page. */
export function unreachablePageHtml({ detail }: UnreachablePage): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vex</title>
<style>
/* The app's own page tone (app/styles/index.css), so the fallback is not a different product. */
:root{color-scheme:light dark;--background:#f7f7f7;--foreground:#2e2e2e;--muted:#5a5a5a;--border:#d3d3d3}
@media (prefers-color-scheme:dark){:root{--background:#0a0a0a;--foreground:#f2f2f2;--muted:#9a9a9a;--border:#2b2b2b}}
body{margin:0;min-height:100svh;display:grid;place-items:center;padding:32px 16px;box-sizing:border-box;
background:var(--background);color:var(--foreground);font:13px/1.5 system-ui,-apple-system,sans-serif}
.drag{position:fixed;inset:0 0 auto;height:44px;-webkit-app-region:drag}
main{display:grid;justify-items:center;gap:12px;max-width:24rem;text-align:center}
h1{margin:8px 0 0;font-size:1.25rem;line-height:1.4;font-weight:500}
p{margin:0;color:var(--muted);font-size:13px;overflow-wrap:anywhere}
a{margin-top:8px;padding:6px 12px;border:1px solid var(--border);border-radius:8px;color:inherit;text-decoration:none;font-size:13px}
a:focus-visible{outline:2px solid var(--foreground);outline-offset:1px}
::selection{background:var(--foreground);color:var(--background)}
</style>
</head>
<body>
<div class="drag"></div>
<main>
${vexMarkSvg(64)}
<h1>Can't open Vex</h1>
<p>${escapeText(detail)}</p>
<a href="${PAGE_ORIGIN}/">Try again</a>
</main>
</body>
</html>`
}

/** Keeps a reason that came from elsewhere (an error, a URL) inside the document as text. */
function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}
