import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

// This checks the shared launcher under Node, not vendor ACP behavior, RunnerHub or Electron.
test("Node launches an adapter, exchanges web-stream bytes and stops it by closing stdin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vex-adapter-node-"))

  try {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "adapter.ts")],
      outdir: dir,
      naming: "adapter.mjs",
      target: "node",
      format: "esm",
    })

    expect(built.success).toBe(true)

    const moduleUrl = pathToFileURL(join(dir, "adapter.mjs")).href
    const fixture = `
      const { writeFileSync } = require("node:fs")
      process.on("SIGTERM", () => { writeFileSync("signalled", "1"); process.exit(1) })
      process.stdin.on("data", (data) => process.stdout.write(data))
      process.stdin.on("end", () => { writeFileSync("closed", "1"); process.exit(0) })
    `
    const smoke = `
      import assert from "node:assert/strict"
      import { existsSync } from "node:fs"
      import { spawnAdapter, stopAllAdapters } from ${JSON.stringify(moduleUrl)}

      assert.equal(typeof globalThis.Bun, "undefined")
      const errors = []
      const adapter = spawnAdapter(
        { command: process.execPath, args: ["-e", ${JSON.stringify(fixture)}], env: {} },
        process.cwd(),
        { info() {}, error(message) { errors.push(message) } },
      )
      const deadline = setTimeout(() => adapter.stop(), 3000)

      try {
        const writer = adapter.io.stdin.getWriter()
        const reader = adapter.io.stdout.getReader()
        await writer.write(new TextEncoder().encode("node-stream-ready"))
        writer.releaseLock()
        const { value, done } = await reader.read()
        assert.equal(done, false)
        assert.equal(new TextDecoder().decode(value), "node-stream-ready")
        reader.releaseLock()
      } finally {
        clearTimeout(deadline)
        adapter.stop()
        await stopAllAdapters()
      }

      assert.equal(existsSync("closed"), true)
      assert.equal(existsSync("signalled"), false)
      assert.deepEqual(errors, [])
      console.log("node-adapter-smoke: ok")
    `
    const result = spawnSync("node", ["--input-type=module", "-e", smoke], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10_000,
    })

    expect(result.error).toBeUndefined()
    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe("node-adapter-smoke: ok")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 15_000)
