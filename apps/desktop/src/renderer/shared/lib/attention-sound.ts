import { isUndefined } from "@vex/core/utils/guards"

const SOUND_KEY = "vex.attention-sound"
const NOTES = [
  [784, 0, 0.08],
  [1174.66, 0.075, 0.06],
] as const

let audio: AudioContext | undefined
let lastEvent = ""
let lastDing = 0

/** Reads the sound preference for this browser. */
export function attentionSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === "on"
  } catch {
    return false
  }
}

async function unlockAttentionSound(): Promise<boolean> {
  if (isUndefined(globalThis.AudioContext)) return false

  try {
    audio ??= new AudioContext()

    if (audio.state !== "running") await audio.resume()

    return audio.state === "running"
  } catch {
    return false
  }
}

/** Stores an opt-in and plays a preview from the user's gesture. */
export async function setAttentionSound(enabled: boolean): Promise<void> {
  if (enabled) {
    const ready = await unlockAttentionSound()

    if (!ready) throw new Error("This browser could not play the sound.")

    ding()
  }

  localStorage.setItem(SOUND_KEY, enabled ? "on" : "off")
}

/** Browsers require a new interaction after a reload before an app may play audio. */
export function prepareAttentionSound(): void {
  if (!attentionSoundEnabled()) return

  const unlock = () => {
    void (async () => {
      const ready = await unlockAttentionSound()

      if (!ready) return

      window.removeEventListener("pointerup", unlock)
      window.removeEventListener("keydown", unlock)
    })()
  }

  window.addEventListener("pointerup", unlock)
  window.addEventListener("keydown", unlock)
}

/** Play once in the active window, leaving background alert sound to the system. */
export function playAttentionSound(eventId: string): void {
  if (!attentionSoundEnabled() || !document.hasFocus() || document.visibilityState !== "visible")
    return

  if (audio?.state !== "running" || lastEvent === eventId || Date.now() - lastDing < 500) return

  lastEvent = eventId
  lastDing = Date.now()
  ding()
}

function ding(): void {
  if (audio?.state !== "running") return

  const now = audio.currentTime

  for (const [frequency, delay, volume] of NOTES) {
    const tone = audio.createOscillator()
    const level = audio.createGain()
    const start = now + delay
    const end = start + 0.24

    tone.frequency.value = frequency
    tone.connect(level).connect(audio.destination)
    level.gain.setValueAtTime(0.001, start)
    level.gain.exponentialRampToValueAtTime(volume, start + 0.018)
    level.gain.exponentialRampToValueAtTime(0.001, end)
    tone.start(start)
    tone.stop(end)
    tone.addEventListener(
      "ended",
      () => {
        tone.disconnect()
        level.disconnect()
      },
      { once: true },
    )
  }
}
