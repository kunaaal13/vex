import { hasKey, isString } from "@kriyabot/shared/guards"

/** Waveform history kept for the recorder bar (newest last). */
export const MAX_WAVEFORM_SAMPLES = 160

/** Recordings stop by themselves here, so a forgotten mic never runs on. */
export const MAX_SECONDS = 300

/** How often the waveform takes a level sample. */
export const SAMPLE_MS = 60

const TARGET_RATE = 16_000

/** One waveform bar: a running sample number (its key) and its loudness, 0 to 1. */
export interface WaveSample {
  id: number
  level: number
}

/** Where the composer's mic is: idle, asking for the mic, recording, or waiting for the text. */
export type VoiceState = "idle" | "starting" | "recording" | "transcribing"

/** `0:07`, `1:42`. */
export const durationLabel = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

/** 16-bit mono PCM WAV from float samples. */
function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)

  const view = new DataView(buffer)

  const write = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index))
    }
  }

  write(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  write(8, "WAVE")
  write(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, "data")
  view.setUint32(40, samples.length * 2, true)

  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample))

    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
  })

  return buffer
}

/** Browser recordings (webm/opus, mp4) → 16 kHz mono WAV, which Whisper reads everywhere. */
async function toWav(blob: Blob): Promise<ArrayBuffer> {
  const context = new AudioContext()

  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())

    const length = Math.ceil(decoded.duration * TARGET_RATE)

    const offline = new OfflineAudioContext(1, Math.max(1, length), TARGET_RATE)

    const source = offline.createBufferSource()

    source.buffer = decoded
    source.connect(offline.destination)
    source.start()

    const rendered = await offline.startRendering()

    return encodeWav(rendered.getChannelData(0), TARGET_RATE)
  } finally {
    void context.close()
  }
}

/** Sends a recording to the transcription endpoint and returns its text (empty when silent). */
export async function transcribe(blob: Blob): Promise<string> {
  const response = await fetch("/api/transcribe", {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: await toWav(blob),
  })

  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const message = hasKey(body, "error") && isString(body.error) ? body.error : null

    throw new Error(message ?? "Could not transcribe that. Try again.")
  }

  return hasKey(body, "text") && isString(body.text) ? body.text : ""
}
