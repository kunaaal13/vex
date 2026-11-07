import { transcribeAudio } from "@kriyabot/attachments/transcribe"
import { identify } from "@kriyabot/auth/session"
import { errorMessage } from "@kriyabot/shared/errors"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"

/** Five minutes of 16 kHz mono 16-bit WAV, what the composer records, with room to spare. */
const MAX_BYTES = 12_000_000

/**
 * Voice notes from the composer: a WAV body in, `{ text }` out, transcribed by Whisper on Workers
 * AI. Signed-in only; the audio is not stored.
 */
export const Route = createFileRoute("/api/transcribe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const bytes = new Uint8Array(await request.arrayBuffer())

        if (bytes.length === 0) return Response.json({ error: "No audio." }, { status: 400 })

        if (bytes.length > MAX_BYTES) {
          return Response.json(
            { error: "That recording is too long. Keep it under five minutes." },
            { status: 413 },
          )
        }

        try {
          const text = await transcribeAudio(env.AI, bytes)

          return Response.json({ text })
        } catch (cause) {
          console.error("transcribe failed", errorMessage(cause, "unknown"))

          return Response.json({ error: "Could not transcribe that. Try again." }, { status: 502 })
        }
      },
    },
  },
})
