import {
  allowedMime,
  contentDisposition,
  contentMatches,
  INLINE_TYPES,
  safeFileName,
} from "@vex/core/attachments/kinds"
import { AttachmentId, MAX_ATTACHMENT_BYTES } from "@vex/core/attachments/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { getAttachment, putAttachment } from "@vex/server/attachments/store"
import { Hono } from "hono"

import { readBody } from "../../transport/read-body"
import type { ApiEnv } from "../context"

const TOO_LARGE = "That file is over 25 MB. Attach a smaller one."

/** Authenticated attachment upload and download routes. */
export const attachments = new Hono<ApiEnv>()
  /**
   * Uploads one chat attachment: the raw file as the body, its type as `Content-Type` and its
   * name as `?name=`. Stored in R2 under the user's own prefix; returns the `AttachmentRef`.
   */
  .post("/attachments", async (c) => {
    const user = c.get("user")
    const declared = Number(c.req.header("Content-Length") ?? "0")

    if (declared > MAX_ATTACHMENT_BYTES) return c.json({ error: TOO_LARGE }, 413)

    const name = safeFileName(c.req.query("name") ?? "")
    const mime = allowedMime(c.req.header("Content-Type") ?? "", name)

    if (!mime) {
      return c.json(
        {
          error: `Vex cannot take ${name}. Attach an image, PDF, text, CSV, Markdown, JSON, spreadsheet, audio or video file.`,
        },
        415,
      )
    }

    const bytes = await readBody(c.req.raw.body, MAX_ATTACHMENT_BYTES)

    if (!bytes) return c.json({ error: TOO_LARGE }, 413)

    if (bytes.byteLength === 0) return c.json({ error: `${name} is empty.` }, 400)

    // The client's type is a claim: images, PDFs and text must look like what they say.
    const head = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8192))

    if (!contentMatches(mime, head)) {
      return c.json(
        { error: `${name} does not look like a ${mime} file. Check it and attach it again.` },
        415,
      )
    }

    try {
      return c.json(await putAttachment(c.env.BLOBS, user.id, { name, mime, bytes }), 201)
    } catch (cause) {
      console.error("attachment upload failed", errorMessage(cause, "unknown"))

      return c.json({ error: "Could not save that file. Try again." }, 502)
    }
  })
  /**
   * Serves an attachment to its owner only: the key is built from the signed-in user, so another
   * user's id is simply not found. Raster images show inline; everything else, or any file with
   * `?download=1`, downloads. No stored file can run script. A caller that already holds the
   * bytes, which it names by `ETag`, gets 304 without R2 streaming them again.
   */
  .get("/attachments/:id", async (c) => {
    const id = AttachmentId.safeParse(c.req.param("id"))

    if (!id.success) return c.text("Not found", 404)

    const stored = await getAttachment(c.env.BLOBS, c.get("user").id, id.data, c.req.raw.headers)

    if (!stored) return c.text("Not found", 404)

    const { ref, etag, body } = stored
    const inline = INLINE_TYPES.has(ref.mime) && c.req.query("download") === undefined
    // Ids never change content; private keeps shared caches out.
    const cacheControl = "private, max-age=31536000, immutable"

    if (!body) {
      return new Response(null, {
        status: 304,
        headers: { "Cache-Control": cacheControl, ETag: etag },
      })
    }

    return new Response(body.body, {
      headers: {
        // Downloads go out as plain bytes, whatever was stored.
        "Content-Type": inline ? ref.mime : "application/octet-stream",
        "Content-Length": String(ref.size),
        "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", ref.name),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": cacheControl,
        ETag: etag,
      },
    })
  })
