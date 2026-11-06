import { z } from "zod"

/** What the user needs to finish a CLI's device-code sign-in in their own browser. */
export const DeviceLogin = z.object({
  url: z.url(),
  code: z.string(),
  /** Epoch ms after which the code no longer works. */
  expiresAt: z.number(),
})

export type DeviceLogin = z.infer<typeof DeviceLogin>

/** How long a Codex device code lives (the CLI says "expires in 15 minutes"). */
export const DEVICE_CODE_TTL_MS = 15 * 60_000

/** ANSI colour codes (ESC [ … m) the CLI wraps the link and code in. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g")
const URL_PATTERN = /https:\/\/\S+/
const CODE_PATTERN = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/

/**
 * The link and one-time code from `codex login --device-auth` output so far, or null until both
 * have been printed.
 */
export function parseDeviceLogin(output: string, now: number): DeviceLogin | null {
  const text = output.replace(ANSI, "")
  const url = URL_PATTERN.exec(text)?.[0]
  const code = CODE_PATTERN.exec(text)?.[0]

  return url && code ? { url, code, expiresAt: now + DEVICE_CODE_TTL_MS } : null
}

/** The device-code sign-in command for a CLI engine. */
export function deviceLoginCommand(engineId: string): string[] {
  if (engineId !== "codex") throw new Error(`${engineId} has no device-code sign-in`)

  return ["codex", "login", "--device-auth"]
}
