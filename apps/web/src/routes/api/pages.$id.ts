import { getPage } from "@kriyabot/attachments/page-store"
import { PAGE_CSP } from "@kriyabot/attachments/pages"
import { identify } from "@kriyabot/auth/session"
import { PageId } from "@kriyabot/protocol/pages"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

/**
 * Serves a page a bot published to its owner only (the key is built from the signed-in user).
 * The HTML always goes out under `PAGE_CSP`: a sandbox without `allow-same-origin`, so its script
 * runs in an opaque origin and never reaches the app's cookies, storage or pages, whether it is
 * framed in the chat or opened on its own.
 */
export const Route = createFileRoute("/api/pages/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const id = PageId.safeParse(params.id)

        if (!id.success) return new Response("Not found", { status: 404 })

        const stored = await getPage(env.BLOBS, user.id, id.data)

        if (!stored) return new Response("Not found", { status: 404 })

        return new Response(stored.body.body, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": String(stored.body.size),
            "Content-Security-Policy": PAGE_CSP,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy": "same-origin",
            // Ids never change content; private keeps shared caches out.
            "Cache-Control": "private, max-age=31536000, immutable",
            ETag: stored.body.httpEtag,
          },
        })
      },
    },
  },
})
