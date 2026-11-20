import { describe, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/shared/errors"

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
})
