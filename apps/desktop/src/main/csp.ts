/**
 * The page's Content-Security-Policy. Scripts come only from the app (plus WebAssembly for code
 * highlighting); network goes to the app's own origin (`/api`, proxied) and Kriya's sockets.
 * Development adds what Vite's dev server needs: inline and eval'd scripts, and its HMR socket.
 */
export function pageCsp(input: { apiOrigin: string; dev: boolean }): string {
  const api = new URL(input.apiOrigin)
  const sockets = `${api.protocol === "https:" ? "wss" : "ws"}://${api.host}`
  const devScripts = input.dev ? " 'unsafe-inline' 'unsafe-eval'" : ""
  const devConnect = input.dev ? " ws://localhost:5173 http://localhost:5173" : ""

  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${devScripts}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${sockets}${devConnect}`,
    "frame-src 'self' blob: data: about:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ")
}
