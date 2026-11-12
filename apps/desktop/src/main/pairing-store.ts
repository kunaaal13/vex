import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { RunnerConfig } from "@kriyabot/runner/config"
import type { RunnerLog } from "@kriyabot/runner/log"
import { errorMessage } from "@kriyabot/shared/errors"
import { app, safeStorage } from "electron"

/** The pairing, encrypted with the OS keychain (`safeStorage`), in the app's data folder. */
function pairingFile(): string {
  return join(app.getPath("userData"), "runner-pairing.bin")
}

/**
 * Whether secrets can be stored safely. On Linux without a keyring, Electron falls back to a
 * fixed key (`basic_text`), which is no protection, so pairing is refused there.
 */
export function canStorePairing(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false

  if (process.platform === "linux") return safeStorage.getSelectedStorageBackend() !== "basic_text"

  return true
}

/** The saved pairing, or null when there is none or it cannot be read on this computer. */
export function readPairing(log: RunnerLog): RunnerConfig | null {
  const file = pairingFile()

  if (!existsSync(file) || !canStorePairing()) return null

  try {
    const json = safeStorage.decryptString(readFileSync(file))

    return RunnerConfig.parse(JSON.parse(json))
  } catch (cause) {
    log.error(`Could not read the saved pairing: ${errorMessage(cause, "unknown error")}`)

    return null
  }
}

/** Saves the pairing encrypted; throws when this computer has no safe place for it. */
export function savePairing(config: RunnerConfig): void {
  if (!canStorePairing()) {
    throw new Error("This computer has no keychain to keep the runner's key in. Set one up first.")
  }

  writeFileSync(pairingFile(), safeStorage.encryptString(JSON.stringify(config)), { mode: 0o600 })
}

/** Forgets the pairing. */
export function clearPairing(): void {
  rmSync(pairingFile(), { force: true })
}
