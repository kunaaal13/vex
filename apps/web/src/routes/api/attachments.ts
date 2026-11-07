import { allowedMime, contentMatches, safeFileName } from "@kriyabot/attachments/kinds"
import { putAttachment } from "@kriyabot/attachments/store"
import { identify } from "@kriyabot/auth/session"
import { MAX_ATTACHMENT_BYTES } from "@kriyabot/protocol/attachments"
import { errorMessage } from "@kriyabot/shared/errors"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

const TOO_LARGE = "That file is over 25 MB. Attach a smaller one."

/**
 * Uploads one chat attachment: the raw file as the body, its type as `Content-Type` and its name
 * as `?name=`. Signed-in only; stored in R2 under the user's own prefix. Returns the
 * `AttachmentRef` (`{ id, name, mime, size }`) to send with the message.
 */
export const Route = createFileRoute("/api/attachments")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const declared = Number(request.headers.get("Content-Length") ?? "0")

        if (declared > MAX_ATTACHMENT_BYTES) {
          return Response.json({ error: TOO_LARGE }, { status: 413 })
        }

        const name = safeFileName(new URL(request.url).searchParams.get("name") ?? "")
        const mime = allowedMime(request.headers.get("Content-Type") ?? "", name)

        if (!mime) {
          return Response.json(
            {
              error: `Kriyabot cannot take ${name}. Attach an image, PDF, text, CSV, Markdown, JSON, spreadsheet, audio or video file.`,
            },
            { status: 415 },
          )
        }

        const bytes = await request.arrayBuffer()

        if (bytes.byteLength === 0) {
          return Response.json({ error: `${name} is empty.` }, { status: 400 })
        }

        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          return Response.json({ error: TOO_LARGE }, { status: 413 })
        }

        // The browser's type is a claim: images, PDFs and text must look like what they say.
        if (!contentMatches(mime, new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8192)))) {
          return Response.json(
            { error: `${name} does not look like a ${mime} file. Check it and attach it again.` },
            { status: 415 },
          )
        }

        try {
          const ref = await putAttachment(env.BLOBS, user.id, { name, mime, bytes })

          return Response.json(ref, { status: 201 })
        } catch (cause) {
          console.error("attachment upload failed", errorMessage(cause, "unknown"))

          return Response.json({ error: "Could not save that file. Try again." }, { status: 502 })
        }
      },
    },
  },
})
