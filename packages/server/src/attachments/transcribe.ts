import { isString } from "@vex/core/shared/guards"

/** Speech to text on Workers AI. Effectful. */

/** Whisper on Workers AI: the composer's voice notes and attached audio both use it. */
export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo"

/** Base64 in slices: spreading a whole recording into `String.fromCharCode` overflows the stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = ""

  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  }

  return btoa(binary)
}

/** The words in an audio file (WAV, MP3, M4A, OGG, FLAC, WebM), trimmed; "" when there are none. */
export async function transcribeAudio(ai: Ai, bytes: Uint8Array): Promise<string> {
  const result = await ai.run(WHISPER_MODEL, { audio: toBase64(bytes), vad_filter: true })

  return isString(result.text) ? result.text.trim() : ""
}
