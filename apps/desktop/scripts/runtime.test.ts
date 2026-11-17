import { expect, test } from "bun:test"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { installDesktopRuntime, stageDesktopRuntime } from "./runtime"

const desktop = join(import.meta.dir, "..")

test("stages the locked adapters with the repository supply-chain policy", () => {
  const target = mkdtempSync(join(tmpdir(), "vex-runtime-test-"))

  try {
    stageDesktopRuntime(desktop, target)

    for (const file of ["package.json", "bun.lock"]) {
      expect(readFileSync(join(target, file), "utf8")).toBe(
        readFileSync(join(desktop, "runtime", file), "utf8"),
      )
    }

    expect(readFileSync(join(target, "bunfig.toml"), "utf8")).toBe(
      readFileSync(join(desktop, "../../bunfig.toml"), "utf8"),
    )
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})

for (const version of [null, "latest", "^0.107.0", "0.106.0"]) {
  test(`refuses a desktop adapter version that diverges from the runtime: ${version}`, () => {
    const root = mkdtempSync(join(tmpdir(), "vex-runtime-invalid-"))
    const fixture = join(root, "apps/desktop")
    const dependencies: Record<string, string> = {
      "@agentclientprotocol/codex-acp": "2.6.0",
    }

    if (version !== null) dependencies["@agentclientprotocol/claude-agent-acp"] = version

    try {
      mkdirSync(fixture, { recursive: true })
      cpSync(join(desktop, "runtime"), join(fixture, "runtime"), { recursive: true })
      cpSync(join(desktop, "../../bunfig.toml"), join(root, "bunfig.toml"))
      writeFileSync(join(fixture, "package.json"), JSON.stringify({ dependencies }))
      expect(() => stageDesktopRuntime(fixture, join(root, "staged"))).toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

test.skipIf(!process.env.VEX_TEST_RUNTIME_INSTALL)(
  "installs the staged lock without changing it, including both adapters",
  async () => {
    const target = mkdtempSync(join(tmpdir(), "vex-runtime-install-"))

    try {
      await installDesktopRuntime(desktop, target)
      expect(readFileSync(join(target, "bun.lock"), "utf8")).toBe(
        readFileSync(join(desktop, "runtime/bun.lock"), "utf8"),
      )

      for (const adapter of ["claude-agent-acp", "codex-acp"]) {
        const installed = Bun.file(
          join(target, "node_modules/@agentclientprotocol", adapter, "package.json"),
        )

        expect(await installed.exists()).toBe(true)
      }
    } finally {
      rmSync(target, { recursive: true, force: true })
    }
  },
  120_000,
)

test("refuses an adapter update until its transitive lockfile is regenerated", async () => {
  const root = mkdtempSync(join(tmpdir(), "vex-runtime-stale-"))
  const fixture = join(root, "apps/desktop")
  const dependencies = {
    "@agentclientprotocol/claude-agent-acp": "0.107.0",
    "@agentclientprotocol/codex-acp": "2.6.0",
  }

  try {
    mkdirSync(fixture, { recursive: true })
    cpSync(join(desktop, "runtime"), join(fixture, "runtime"), { recursive: true })
    cpSync(join(desktop, "../../bunfig.toml"), join(root, "bunfig.toml"))
    writeFileSync(join(fixture, "package.json"), JSON.stringify({ dependencies }))
    writeFileSync(
      join(fixture, "runtime/package.json"),
      JSON.stringify({ name: "vex-desktop-runtime", private: true, dependencies }),
    )
    const lockPath = join(fixture, "runtime/bun.lock")
    const staleLock = readFileSync(lockPath, "utf8").replace('"0.107.0"', '"0.0.0"')

    writeFileSync(lockPath, staleLock)
    const rejected = await installDesktopRuntime(fixture, join(root, "staged")).then(
      () => false,
      () => true,
    )

    expect(rejected).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("frozen installation refuses a missing transitive resolution", async () => {
  const root = mkdtempSync(join(tmpdir(), "vex-runtime-transitive-"))
  const fixture = join(root, "apps/desktop")

  try {
    mkdirSync(fixture, { recursive: true })
    cpSync(join(desktop, "runtime"), join(fixture, "runtime"), { recursive: true })
    cpSync(join(desktop, "package.json"), join(fixture, "package.json"))
    cpSync(join(desktop, "../../bunfig.toml"), join(root, "bunfig.toml"))

    const lockPath = join(fixture, "runtime/bun.lock")
    const incompleteLock = readFileSync(lockPath, "utf8").replace(/^    "diff":.*\n/m, "")

    writeFileSync(lockPath, incompleteLock)
    const rejected = await installDesktopRuntime(fixture, join(root, "staged")).then(
      () => false,
      () => true,
    )

    expect(rejected).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
