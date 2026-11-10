import { errorMessage } from "@kriyabot/shared/errors"
import { useCallback, useEffect, useRef, useState } from "react"

import {
  MAX_SECONDS,
  MAX_WAVEFORM_SAMPLES,
  SAMPLE_MS,
  transcribe,
  type VoiceState,
  type WaveSample,
} from "@/shared/lib/voice-recorder"

import { useLatest } from "./use-latest"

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

  const textHandler = useLatest(onText)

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

  const deliver = useCallback(
    async (blob: Blob) => {
      try {
        const text = await transcribe(blob)

        if (text) textHandler.current(text)
      } catch (cause) {
        setError(errorMessage(cause, "Could not transcribe that. Try again."))
      } finally {
        setState("idle")
        setLevels([])
      }
    },
    [textHandler],
  )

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
