import { app, safeStorage } from "electron"

import { createSecretStore } from "./secret-store"

/**
 * The app's secrets, wired to this computer: the OS keychain in a packaged build, a marked local
 * file in development. Nothing is read or written here until a secret is.
 */
const store = createSecretStore({
  packaged: app.isPackaged,
  directory: () => app.getPath("userData"),
  keychain: {
    // On Linux without a keyring Electron falls back to a fixed key (`basic_text`), which is no
    // protection, so secrets are refused there.
    available: () =>
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
    encrypt: (value) => safeStorage.encryptString(value),
    decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed)),
  },
})

/** Whether secrets can be stored safely on this computer. */
export const canStoreSecrets = store.canStore

/** The secret saved under `name`, or null when there is none or it cannot be read here. */
export const readSecret = store.read

/** Saves a secret encrypted; throws when this computer has no safe place for it. */
export const writeSecret = store.write

/** Forgets a secret. */
export const clearSecret = store.clear
