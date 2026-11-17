/** What the failure page says: where retrying goes, and what actually went wrong. */
export interface UnreachablePage {
  /** The address the "Try again" link loads. */
  retryUrl: string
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
export function unreachablePageHtml({ retryUrl, detail }: UnreachablePage): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Vex</title>
<style>
:root{color-scheme:light dark;--background:#fff;--foreground:#171717;--muted:#6b6b6b;--border:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--background:#101010;--foreground:#ededed;--muted:#a0a0a0;--border:#2a2a2a}}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px 16px;box-sizing:border-box;
background:var(--background);color:var(--foreground);font:15px/1.5 system-ui,-apple-system,sans-serif;user-select:none}
.drag{position:fixed;inset:0 0 auto;height:44px;-webkit-app-region:drag}
main{display:grid;justify-items:center;gap:12px;max-width:24rem;text-align:center}
h1{margin:8px 0 0;font-size:22px;line-height:1.2;letter-spacing:-.02em}
p{margin:0;color:var(--muted);font-size:14px;overflow-wrap:anywhere}
a{margin-top:8px;padding:8px 16px;border:1px solid var(--border);border-radius:8px;color:inherit;text-decoration:none;font-size:14px}
a:active{transform:scale(.97)}
</style>
</head>
<body>
<div class="drag"></div>
<main>
<svg width="64" height="64" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="k" gradientUnits="userSpaceOnUse" x1="38.4" y1="256" x2="192" y2="0"><stop stop-color="#c74614"/><stop offset=".5" stop-color="#f2612d"/><stop offset="1" stop-color="#f58056"/></linearGradient></defs><path fill="url(#k)" fill-rule="evenodd" d="M48 98C40 66 54 34 78 30C100 26 114 44 116 62C126 36 152 24 174 34C196 44 202 68 198 94L218 78C232 68 244 86 232 102L204 134C202 156 194 172 182 184L194 204.78C202 218 184 226 172 216L152 196H106L88 216C78 228 58 218 66 204L76 184C56 170 44 150 44 128C26 132 14 118 18 102C22 90 36 90 48 98ZM92 98A16 16 0 1 0 92 130A16 16 0 1 0 92 98ZM152 94A16 16 0 1 0 152 126A16 16 0 1 0 152 94Z"/></svg>
<h1>Can't open Vex</h1>
<p>${escapeText(detail)}</p>
<a href="${escapeText(retryUrl)}">Try again</a>
</main>
</body>
</html>`
}

/** Keeps a reason that came from elsewhere (an error, a URL) inside the document as text. */
function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}
