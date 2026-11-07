import { errorMessage } from "@kriyabot/shared/errors"
import { hasKey, isString } from "@kriyabot/shared/guards"
import { useCallback, useEffect, useRef, useState } from "react"

/** Waveform history kept for the recorder bar (newest last). */
export const MAX_WAVEFORM_SAMPLES = 160

/** Recordings stop by themselves here, so a forgotten mic never runs on. */
const MAX_SECONDS = 300

const SAMPLE_MS = 60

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

async function transcribe(blob: Blob): Promise<string> {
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

/** The recorder's live pieces, torn down together. */
interface Session {
  stream: MediaStream
  recorder: MediaRecorder
  audio: AudioContext
  timer: number
  chunks: Blob[]
  keep: boolean
  /** Waveform samples taken, which numbers the bars. */
  sampleCount: number
}

/**
 * The composer's voice notes: record from the mic with a live waveform, then hand the transcript
 * to `onText`. Discarding drops the audio without sending it anywhere.
 */
export function useVoiceRecorder(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle")
  const [levels, setLevels] = useState<WaveSample[]>([])
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const session = useRef<Session | null>(null)
  const textHandler = useRef(onText)

  useEffect(() => {
    textHandler.current = onText
  }, [onText])

  const teardown = useCallback(() => {
    const live = session.current

    if (!live) return

    window.clearInterval(live.timer)
    live.stream.getTracks().forEach((track) => track.stop())
    void live.audio.close()
    session.current = null
    setAnalyser(null)
  }, [])

  useEffect(() => teardown, [teardown])

  const finish = useCallback(
    (keep: boolean) => {
      const live = session.current

      if (!live) return

      live.keep = keep

      if (live.recorder.state !== "inactive") live.recorder.stop()

      teardown()
      setState(keep ? "transcribing" : "idle")

      if (!keep) setLevels([])
    },
    [teardown],
  )

  const deliver = useCallback(async (blob: Blob) => {
    try {
      const text = await transcribe(blob)

      if (text) textHandler.current(text)
    } catch (cause) {
      setError(errorMessage(cause, "Could not transcribe that. Try again."))
    } finally {
      setState("idle")
      setLevels([])
    }
  }, [])

  const start = useCallback(async () => {
    setError(null)
    setState("starting")

    let stream: MediaStream

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (cause) {
      setState("idle")
      setError(
        errorMessage(cause, "").includes("ermission")
          ? "Allow microphone access for this site in your browser, then try again."
          : "No microphone found. Plug one in or check your browser's mic setting.",
      )

      return
    }

    const audio = new AudioContext()
    const analyser = audio.createAnalyser()

    analyser.fftSize = 1024
    audio.createMediaStreamSource(stream).connect(analyser)

    const samples = new Uint8Array(analyser.fftSize)
    const recorder = new MediaRecorder(stream)
    const startedAt = Date.now()
    const live: Session = {
      stream,
      recorder,
      audio,
      chunks: [],
      keep: false,
      sampleCount: 0,
      timer: window.setInterval(() => {
        analyser.getByteTimeDomainData(samples)

        let sum = 0

        for (const sample of samples) sum += ((sample - 128) / 128) ** 2

        const level = Math.min(1, Math.sqrt(sum / samples.length) * 4)
        const elapsed = (Date.now() - startedAt) / 1000

        live.sampleCount += 1

        const sample = { id: live.sampleCount, level }

        setLevels((previous) => [...previous.slice(1 - MAX_WAVEFORM_SAMPLES), sample])
        setSeconds(elapsed)

        if (elapsed >= MAX_SECONDS) finish(true)
      }, SAMPLE_MS),
    }

    recorder.addEventListener("dataavailable", (event) => live.chunks.push(event.data))
    recorder.addEventListener("stop", () => {
      if (live.keep) void deliver(new Blob(live.chunks, { type: recorder.mimeType }))
    })

    session.current = live
    setAnalyser(analyser)
    recorder.start()
    setSeconds(0)
    setLevels([])
    setState("recording")
  }, [finish, deliver])

  return {
    state,
    /** The live mic analyser while recording, for visualisers; null otherwise. */
    analyser,
    levels,
    seconds,
    error,
    clearError: () => setError(null),
    start: () => void start(),
    /** Stop and transcribe. */
    stop: () => finish(true),
    /** Stop and throw the audio away. */
    discard: () => finish(false),
  }
}
