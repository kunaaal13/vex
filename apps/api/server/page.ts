import { vexMarkSvg } from "@vex/core/brand/mark"

/** HTML-escapes a value that goes into a page. */
export function escape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

/**
 * One small page in Vex's look: the mark, a title, and the given body. `openLink` sends the
 * browser on to that link once the page shows (the desktop app's scheme).
 */
export function page(
  title: string,
  body: string,
  status: 200 | 400 | 401 | 403 | 404 | 429 | 503 = 200,
  openLink?: string,
): Response {
  const refresh = openLink ? `<meta http-equiv="refresh" content="0;url=${escape(openLink)}">` : ""

  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refresh}
<title>${escape(title)} · Vex</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
  /* The desktop app's own tokens (apps/desktop/src/renderer/app/styles/index.css), so a page in
     the browser is the same sheet as the window it sends you back to. */
  :root { color-scheme: light dark; --bg: #f7f7f7; --fg: #2e2e2e; --muted: #5a5a5a; --border: #d3d3d3; --primary: #2e2e2e; --on-primary: #f7f7f7; --danger: #b42318; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0a0a0a; --fg: #f2f2f2; --muted: #9a9a9a; --border: #2b2b2b; --primary: #f2f2f2; --on-primary: #0a0a0a; --danger: #f2706b; } }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 32px 16px; box-sizing: border-box; background: var(--bg); color: var(--fg); font: 13px/1.5 system-ui, -apple-system, sans-serif; }
  main { width: 100%; max-width: 22rem; display: grid; gap: 12px; justify-items: center; text-align: center; }
  h1 { margin: 8px 0 0; font-size: 1.25rem; line-height: 1.4; font-weight: 500; }
  p { margin: 0; color: var(--muted); font-size: 13px; }
  form { width: 100%; display: grid; gap: 8px; }
  input { box-sizing: border-box; width: 100%; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; font-size: 13px; }
  .button { display: inline-block; margin-top: 8px; padding: 6px 12px; border: 0; border-radius: 8px; background: var(--primary); color: var(--on-primary); font: inherit; font-size: 13px; text-decoration: none; cursor: pointer; text-align: center; }
  .link { color: inherit; font-size: 13px; text-underline-offset: 4px; }
  :is(a, button):focus-visible { outline: 2px solid var(--fg); outline-offset: 1px; }
  input:focus-visible { outline: 2px solid var(--fg); outline-offset: -2px; }
  ::selection { background: var(--fg); color: var(--bg); }
  @media (max-width: 639px) { input { font-size: 16px; } }
</style>
<main>
${vexMarkSvg(56)}
${body}
</main>
</html>`

  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  })
}
