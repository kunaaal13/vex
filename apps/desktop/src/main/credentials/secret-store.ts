import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** The OS keychain, as this module needs it. Nothing here runs until a secret is read or written. */
export type Keychain = {
  available: () => boolean
  encrypt: (value: string) => Uint8Array
  decrypt: (sealed: Uint8Array) => string
}

export type SecretStore = {
  canStore: () => boolean
  read: (name: string) => string | null
  write: (name: string, value: string) => void
  clear: (name: string) => void
}

/**
 * Leading bytes of a development build's secret file. A packaged build refuses to read one, and
 * only a development build writes one, so a dev secret can never be mistaken for a real one and
 * macOS is never asked for the keychain a development build cannot keep.
 */
export const DEV_SECRET_MARKER = "vex-development-secret\n"

/**
 * Where the app keeps its secrets. A packaged build seals them with the OS keychain; a development
 * build keeps them in a marked local file, because macOS will not remember a grant for an ad-hoc
 * signed bundle and would ask on every launch. Both stores read only when a file is there, so a
 * fresh install touches nothing.
 */
export function createSecretStore(options: {
  packaged: boolean
  /** Read on each call: the data folder is chosen after this module is imported. */
  directory: () => string
  keychain: Keychain
}): SecretStore {
  const file = (name: string) => join(options.directory(), `${name}.bin`)

  return {
    canStore: () => (options.packaged ? options.keychain.available() : true),

    read(name) {
      const path = file(name)

      if (!existsSync(path)) return null

      const saved = readFileSync(path)

      if (options.packaged) {
        // A development file, or one sealed under another keychain: absent, and never a keychain read.
        if (saved.subarray(0, DEV_SECRET_MARKER.length).toString() === DEV_SECRET_MARKER)
          return null

        try {
          return options.keychain.decrypt(saved)
        } catch {
          return null
        }
      }

      const text = saved.toString()

      return text.startsWith(DEV_SECRET_MARKER) ? text.slice(DEV_SECRET_MARKER.length) : null
    },

    write(name, value) {
      if (!options.packaged) {
        writeFileSync(file(name), DEV_SECRET_MARKER + value, { mode: 0o600 })

        return
      }

      if (!options.keychain.available()) {
        throw new Error("This computer has no keychain to keep Vex's keys in. Set one up first.")
      }

      writeFileSync(file(name), options.keychain.encrypt(value), { mode: 0o600 })
    },

    clear(name) {
      rmSync(file(name), { force: true })
    },
  }
}
