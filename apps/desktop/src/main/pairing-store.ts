import { RunnerConfig } from "@kriyabot/runner/config"
import type { RunnerLog } from "@kriyabot/runner/log"
import { errorMessage } from "@kriyabot/shared/errors"

import { clearSecret, readSecret, writeSecret } from "./secure-file"

/** The runner's pairing, kept as a secret file. */
const PAIRING = "runner-pairing"

/** The saved pairing, or null when there is none or it cannot be read on this computer. */
export function readPairing(log: RunnerLog): RunnerConfig | null {
  const saved = readSecret(PAIRING)

  if (!saved) return null

  try {
    return RunnerConfig.parse(JSON.parse(saved))
  } catch (cause) {
    log.error(`Could not read the saved pairing: ${errorMessage(cause, "unknown error")}`)

    return null
  }
}

/** Saves the pairing encrypted; throws when this computer has no safe place for it. */
export function savePairing(config: RunnerConfig): void {
  writeSecret(PAIRING, JSON.stringify(config))
}

/** Forgets the pairing. */
export function clearPairing(): void {
  clearSecret(PAIRING)
}
