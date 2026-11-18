import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { DEV_SECRET_MARKER, createSecretStore, type Keychain } from "./secret-store"

/** A keychain that records every call, so a test can prove one never happened. */
function countingKeychain(available = true): {
  keychain: Keychain
  calls: string[]
  sealed: Map<string, string>
} {
  const calls: string[] = []
  const sealed = new Map<string, string>()

  return {
    calls,
    sealed,
    keychain: {
      available: () => {
        calls.push("available")

        return available
      },
      encrypt: (value) => {
        calls.push("encrypt")
        const key = `sealed-${sealed.size}`

        sealed.set(key, value)

        return new TextEncoder().encode(key)
      },
      decrypt: (bytes) => {
        calls.push("decrypt")
        const value = sealed.get(new TextDecoder().decode(bytes))

        if (value === undefined) throw new Error("unknown keychain entry")

        return value
      },
    },
  }
}

function dataFolder(): string {
  return mkdtempSync(join(tmpdir(), "vex-secret-store-"))
}

test("a fresh install asks the keychain for nothing", () => {
  const directory = dataFolder()
  const { keychain, calls } = countingKeychain()

  try {
    const store = createSecretStore({ packaged: true, directory: () => directory, keychain })

    expect(store.read("session-token")).toBeNull()
    expect(store.read("runner-pairing")).toBeNull()
    expect(calls).toEqual([])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a development build keeps secrets in a marked file and never reaches the keychain", () => {
  const directory = dataFolder()
  const { keychain, calls } = countingKeychain()

  try {
    const store = createSecretStore({ packaged: false, directory: () => directory, keychain })

    store.write("session-token", "dev-token")

    const file = join(directory, "session-token.bin")

    expect(readFileSync(file, "utf8")).toBe(`${DEV_SECRET_MARKER}dev-token`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(store.read("session-token")).toBe("dev-token")
    expect(store.canStore()).toBe(true)
    expect(calls).toEqual([])

    store.clear("session-token")
    expect(store.read("session-token")).toBeNull()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a packaged build seals secrets with the keychain and reads them back", () => {
  const directory = dataFolder()
  const { keychain, calls } = countingKeychain()

  try {
    const store = createSecretStore({ packaged: true, directory: () => directory, keychain })

    store.write("session-token", "real-token")

    expect(readFileSync(join(directory, "session-token.bin"), "utf8")).toBe("sealed-0")
    expect(store.read("session-token")).toBe("real-token")
    expect(store.canStore()).toBe(true)
    expect(calls).toEqual(["available", "encrypt", "decrypt", "available"])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a packaged build refuses a development secret without asking the keychain", () => {
  const directory = dataFolder()
  const { keychain, calls } = countingKeychain()

  try {
    writeFileSync(join(directory, "session-token.bin"), `${DEV_SECRET_MARKER}dev-token`)

    const store = createSecretStore({ packaged: true, directory: () => directory, keychain })

    expect(store.read("session-token")).toBeNull()
    expect(calls).toEqual([])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a development build never reads a sealed secret", () => {
  const directory = dataFolder()
  const { keychain, calls } = countingKeychain()

  try {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, "session-token.bin"), new TextEncoder().encode("sealed-0"))

    const store = createSecretStore({ packaged: false, directory: () => directory, keychain })

    expect(store.read("session-token")).toBeNull()
    expect(calls).toEqual([])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test("a packaged build without a keychain refuses to write, and a sealed secret it cannot open reads as absent", () => {
  const directory = dataFolder()
  const { keychain } = countingKeychain(false)

  try {
    const store = createSecretStore({ packaged: true, directory: () => directory, keychain })

    expect(store.canStore()).toBe(false)
    expect(() => store.write("session-token", "real-token")).toThrow()
    expect(store.read("session-token")).toBeNull()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
