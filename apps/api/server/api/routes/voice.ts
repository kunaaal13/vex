import { errorMessage } from "@vex/core/utils/errors"
import { transcribeAudio } from "@vex/server/attachments/transcribe"
import { Hono } from "hono"

import { readBody } from "../../transport/read-body"
import type { ApiEnv } from "../context"

/** Five minutes of 16 kHz mono 16-bit WAV, what the composer records, with room to spare. */
const MAX_AUDIO_BYTES = 12_000_000

/** Authenticated voice-note transcription. */
export const voice = new Hono<ApiEnv>()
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
