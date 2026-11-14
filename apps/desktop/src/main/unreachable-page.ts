/**
 * The page shown when the window's own page cannot load (in development, the dev server is not
 * running): Kriya's mark, a drag strip under the macOS traffic lights, and a retry. Pure: returns
 * a `data:` URL.
 */
export function unreachablePageUrl(retryUrl: string): string {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Kriya</title>
<style>
:root{color-scheme:light dark;--background:#fff;--foreground:#171717;--muted:#6b6b6b;--border:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--background:#101010;--foreground:#ededed;--muted:#a0a0a0;--border:#2a2a2a}}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px 16px;box-sizing:border-box;
background:var(--background);color:var(--foreground);font:15px/1.5 system-ui,-apple-system,sans-serif;user-select:none}
.drag{position:fixed;inset:0 0 auto;height:44px;-webkit-app-region:drag}
main{display:grid;justify-items:center;gap:12px;max-width:22rem;text-align:center}
h1{margin:8px 0 0;font-size:22px;line-height:1.2;letter-spacing:-.02em}
p{margin:0;color:var(--muted);font-size:14px}
a{margin-top:8px;padding:8px 16px;border:1px solid var(--border);border-radius:8px;color:inherit;text-decoration:none;font-size:14px}
a:active{transform:scale(.97)}
</style>
</head>
<body>
<div class="drag"></div>
<main>
<svg width="64" height="64" viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6804f"/><stop offset="1" stop-color="#e2551f"/></linearGradient></defs><rect x="6" y="6" width="88" height="88" rx="24" fill="url(#k)"/><path d="M31 31 L50 69 L69 31" fill="none" stroke="#0e1013" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/></svg>
<h1>Can't open Kriya</h1>
<p>The window could not load. Try again in a moment.</p>
<a href="${retryUrl}">Try again</a>
</main>
</body>
</html>`

  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}
