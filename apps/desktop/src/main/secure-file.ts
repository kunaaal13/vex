import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { app, safeStorage } from "electron"

/** A secret file in the app's data folder, encrypted with the OS keychain (`safeStorage`). */
function secureFile(name: string): string {
  return join(app.getPath("userData"), `${name}.bin`)
}

/**
 * Whether secrets can be stored safely. On Linux without a keyring, Electron falls back to a
 * fixed key (`basic_text`), which is no protection, so secrets are refused there.
 */
export function canStoreSecrets(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false

  if (process.platform === "linux") return safeStorage.getSelectedStorageBackend() !== "basic_text"

  return true
}

/** The secret saved under `name`, or null when there is none or it cannot be read here. */
export function readSecret(name: string): string | null {
  const file = secureFile(name)

  if (!existsSync(file) || !canStoreSecrets()) return null

  try {
    return safeStorage.decryptString(readFileSync(file))
  } catch {
    // Saved under another keychain (a copied profile): treat as absent.
    return null
  }
}

/** Saves a secret encrypted; throws when this computer has no safe place for it. */
export function writeSecret(name: string, value: string): void {
  if (!canStoreSecrets()) {
    throw new Error("This computer has no keychain to keep Kriyabot's keys in. Set one up first.")
  }

  writeFileSync(secureFile(name), safeStorage.encryptString(value), { mode: 0o600 })
}

/** Forgets a secret. */
export function clearSecret(name: string): void {
  rmSync(secureFile(name), { force: true })
}
