import { describe, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"

import { runCommand } from "./run-command"

/** A Node one-liner run by this test's own runtime. */
const script = (source: string) => [process.execPath, "-e", source]

describe("runCommand", () => {
  test("resolves everything a command prints without a limit", async () => {
    expect(await runCommand(script("process.stdout.write('é'.repeat(3))"))).toBe("ééé")
  })

  test("stops a command that prints past the limit and resolves what it read", async () => {
    // It would print forever; only the limit ends it.
    const endless = script(
      "const chunk = 'x'.repeat(65536); const write = () => process.stdout.write(chunk, write); write()",
    )

    const out = await runCommand(endless, { maxBytes: 100_000 })

    expect(out.length).toBeGreaterThan(100_000)
    expect(out.length).toBeLessThan(10_000_000)
  })

  test("resolves short output under the limit, and rejects a failing command", async () => {
    expect(await runCommand(script("process.stdout.write('ok')"), { maxBytes: 10 })).toBe("ok")

    const failure = await runCommand(script("process.stderr.write('bad'); process.exit(3)"), {
      maxBytes: 10,
    }).then(
      () => null,
      (cause) => errorMessage(cause, "unknown"),
    )

    expect(failure).toContain("exited with 3: bad")
  })

  test("stops a command past its deadline, with the children it started", async () => {
    // The parent starts a child that would outlive it, then both hang.
    const hang = script(
      "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); setInterval(() => {}, 1000)",
    )
    const started = Date.now()
    const failure = await runCommand(hang, { timeoutMs: 300 }).then(
      () => null,
      (cause) => errorMessage(cause, "unknown"),
    )

    expect(failure).toContain("did not finish")
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  test("stops a command when its signal aborts", async () => {
    const stop = new AbortController()
    const running = runCommand(script("setInterval(() => {}, 1000)"), { signal: stop.signal })

    setTimeout(() => stop.abort(), 100)

    const failure = await running.then(
      () => null,
      (cause) => errorMessage(cause, "unknown"),
    )

    expect(failure).toContain("cancelled")
  })
})
