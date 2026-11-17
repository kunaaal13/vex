import {
  allowedMime,
  contentDisposition,
  contentMatches,
  INLINE_TYPES,
  safeFileName,
} from "@vex/core/attachments/kinds"
import { AttachmentId, MAX_ATTACHMENT_BYTES } from "@vex/core/protocol/attachments"
import { BotId } from "@vex/core/protocol/hub-socket"
import { errorMessage } from "@vex/core/shared/errors"
import { getAttachment, putAttachment } from "@vex/server/attachments/store"
import { transcribeAudio } from "@vex/server/attachments/transcribe"
import { createInvite } from "@vex/server/auth/invites"
import { Hono } from "hono"
import { z } from "zod"

import { readBody } from "../read-body"
import { type ApiEnv, userBot, validate } from "./context"

const TOO_LARGE = "That file is over 25 MB. Attach a smaller one."

/** Five minutes of 16 kHz mono 16-bit WAV, what the composer records, with room to spare. */
const MAX_AUDIO_BYTES = 12_000_000

/** A bare hostname: labels of letters, digits and hyphens, with a dot somewhere. */
const HOST = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** Raster types only: an SVG from a third party could carry script. */
const ICON_TYPES = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/jpeg",
  "image/gif",
  "image/webp",
])

const MAX_ICON_BYTES = 100_000
const DAY = 86_400

/** Where a site's icon comes from, best first. Google answers 404 for sites it has no icon for. */
const iconSources = (host: string) => [
  `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
  `https://icons.duckduckgo.com/ip3/${host}.ico`,
]

async function fetchIcon(source: string): Promise<Response | null> {
  const response = await fetch(source, { signal: AbortSignal.timeout(3000) }).catch(() => null)

  if (!response?.ok) return null

  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? ""

  if (!ICON_TYPES.has(type)) return null

  const bytes = await readBody(response.body, MAX_ICON_BYTES)

  if (!bytes || bytes.byteLength === 0) return null

  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      "Cache-Control": `private, max-age=${DAY}`,
      "X-Content-Type-Options": "nosniff",
    },
  })
}

/** What a notification button sends: Allow once or Deny, never Always (that needs the card). */
const NotificationAnswer = z.object({
  botId: BotId,
  cardId: z.string().min(1).max(200),
  decision: z.enum(["allow", "deny"]),
})

const CreateInviteInput = z.object({ email: z.email().optional() })

/** `/api`: uploads and downloads, voice notes, site icons, invites and notification answers. */
export const files = new Hono<ApiEnv>()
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
   * `?download=1`, downloads. No stored file can run script.
   */
  .get("/attachments/:id", async (c) => {
    const id = AttachmentId.safeParse(c.req.param("id"))

    if (!id.success) return c.text("Not found", 404)

    const stored = await getAttachment(c.env.BLOBS, c.get("user").id, id.data)

    if (!stored) return c.text("Not found", 404)

    const { ref, body } = stored
    const inline = INLINE_TYPES.has(ref.mime) && c.req.query("download") === undefined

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
  })
  /** Voice notes: a WAV body in, `{ text }` out, by Whisper on Workers AI. Not stored. */
  .post("/transcribe", async (c) => {
    const body = await readBody(c.req.raw.body, MAX_AUDIO_BYTES)

    if (!body) {
      return c.json({ error: "That recording is too long. Keep it under five minutes." }, 413)
    }

    const bytes = new Uint8Array(body)

    if (bytes.length === 0) return c.json({ error: "No audio." }, 400)

    try {
      return c.json({ text: await transcribeAudio(c.env.AI, bytes) })
    } catch (cause) {
      console.error("transcribe failed", errorMessage(cause, "unknown"))

      return c.json({ error: "Could not transcribe that. Try again." }, 502)
    }
  })
  /**
   * A website's favicon by hostname, for link chips in chat. Signed-in only, so it is no open
   * proxy; cached a week per host.
   */
  .get("/site-favicon", async (c) => {
    const host = c.req.query("domain")?.toLowerCase() ?? ""

    if (!HOST.test(host)) return c.text("Bad domain", 400)

    const cache = await caches.open("site-favicon")
    const key = new Request(`https://site-favicon.cache/${host}`)
    const cached = await cache.match(key)

    if (cached) return cached

    for (const source of iconSources(host)) {
      const icon = await fetchIcon(source)

      if (!icon) continue

      const stored = icon.clone()

      stored.headers.set("Cache-Control", `public, max-age=${7 * DAY}`)
      await cache.put(key, stored)

      return icon
    }

    return c.text("No icon", 404, { "Cache-Control": `private, max-age=${DAY}` })
  })
  /** Owners and admins mint invite codes. */
  .post("/invites", validate("json", CreateInviteInput), async (c) => {
    const { email } = c.req.valid("json")

    const invite: Parameters<typeof createInvite>[1] = { createdBy: c.get("user").id }

    if (email) invite.email = email

    const code = await createInvite(c.env.DB, invite)

    if (!code) return c.text("Forbidden", 403)

    return c.json({ code }, 201)
  })
  /** Allow or Deny pressed on an approval notification. A card already answered stays as it was. */
  .post("/cards/answer", validate("json", NotificationAnswer), async (c) => {
    const { botId, cardId, decision } = c.req.valid("json")
    const bot = await userBot(c.env, c.get("user"), botId)

    try {
      await bot.answer({ cardId, decision })
    } catch {
      // The card is gone (its chat was deleted): the notification opens the chat instead.
      return c.text("Not found", 404)
    }

    return c.body(null, 204)
  })
