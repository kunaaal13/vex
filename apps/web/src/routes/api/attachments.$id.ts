import { contentDisposition, INLINE_TYPES } from "@kriyabot/attachments/kinds"
import { getAttachment } from "@kriyabot/attachments/store"
import { identify } from "@kriyabot/auth/session"
import { AttachmentId } from "@kriyabot/protocol/attachments"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

/**
 * Serves an attachment to its owner only: the key is built from the signed-in user, so another
 * user's id is simply not found. Raster images show inline (previews); everything else, or any
 * file with `?download=1`, downloads. No stored file can run script in the app's origin.
 */
export const Route = createFileRoute("/api/attachments/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const id = AttachmentId.safeParse(params.id)

        if (!id.success) return new Response("Not found", { status: 404 })

        const stored = await getAttachment(env.BLOBS, user.id, id.data)

        if (!stored) return new Response("Not found", { status: 404 })

        const { ref, body } = stored

        const download = new URL(request.url).searchParams.has("download")

        const inline = INLINE_TYPES.has(ref.mime) && !download

        return new Response(body.body, {
          headers: {
            // Downloads go out as plain bytes, whatever was stored.
            "Content-Type": inline ? ref.mime : "application/octet-stream",
            "Content-Length": String(body.size),
            "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", ref.name),
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            // Ids never change content; private keeps shared caches out.
            "Cache-Control": "private, max-age=31536000, immutable",
            ETag: body.httpEtag,
          },
        })
      },
    },
  },
})
