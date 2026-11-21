import { expect, test } from "bun:test"

import { mergePath, parseShellEnv, SHELL_ENV_MARKER, SHELL_ENV_NAMES } from "./shell-env-output"

test("parseShellEnv reads values between markers and skips noise and unset names", () => {
  const values = SHELL_ENV_NAMES.map((name) =>
    name === "PATH" ? "/opt/homebrew/bin:/usr/bin" : "",
  )

  const output = `rc noise\n${values.map((value) => `${SHELL_ENV_MARKER}${value}\n${SHELL_ENV_MARKER}\n`).join("")}`

  expect(parseShellEnv(output)).toEqual({ PATH: "/opt/homebrew/bin:/usr/bin" })
})

test("mergePath puts the shell's entries first and drops duplicates", () => {
  expect(mergePath("/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin")).toBe(
    "/opt/homebrew/bin:/usr/bin:/bin",
  )
})

test("mergePath drops relative and empty entries", () => {
  expect(mergePath(".:/opt/bin::node_modules/.bin", "bin:/usr/bin")).toBe("/opt/bin:/usr/bin")
})
