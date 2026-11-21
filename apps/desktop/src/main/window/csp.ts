/**
 * The page's Content-Security-Policy. Scripts come only from the app (plus WebAssembly for code
 * highlighting); network goes to the app's own origin (`/api`, proxied) and Vex's sockets.
 * Development adds what Vite's dev server needs: inline and eval'd scripts, and its hot-reload
 * socket, both on the port that server was given for this launch.
 */
export function pageCsp(input: { apiOrigin: string; devServer: string | null }): string {
  const api = new URL(input.apiOrigin)
  const sockets = `${api.protocol === "https:" ? "wss" : "ws"}://${api.host}`
  const dev = input.devServer ? devSources(input.devServer) : null

  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${dev?.scripts ?? ""}`,
    "style-src 'self' 'unsafe-inline'",
    // As the Worker's policy: the app's own images, data and blob. A model-authored image from
    // another site opens in the browser instead (`ChatImage`), so a reply cannot make the window
    // fetch from a host on its own.
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${sockets} https://us.i.posthog.com https://eu.i.posthog.com https://us-assets.i.posthog.com https://eu-assets.i.posthog.com${dev?.connect ?? ""}`,
    "frame-src 'self' blob: data: about:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ")
}

/** The dev server's own sources: its inline and eval'd scripts, and its page and hot-reload socket. */
function devSources(devServer: string): { scripts: string; connect: string } {
  const { hostname, port } = new URL(devServer)

  return {
    scripts: " 'unsafe-inline' 'unsafe-eval'",
    connect: ` ws://${hostname}:${port} http://${hostname}:${port}`,
  }
}
