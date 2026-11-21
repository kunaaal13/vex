import { expect, test } from "bun:test"

import { errorMessage } from "@vex/core/shared/errors"

import { SandboxLogin } from "./login"

function loginWithOutput(chunks: string[], keepOpen = false) {
  let stopped = false
  let saved = false
  const encoder = new TextEncoder()
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const text of chunks) {
        controller.enqueue(encoder.encode(text))
      }

      if (!keepOpen) controller.close()
    },
  })
  const process: ExecProcess = {
    stdin: null,
    stdout,
    stderr: null,
    pid: 1,
    isPty: false,
    exitCode: Promise.resolve(0),
    output: async () => ({ stdout: new ArrayBuffer(0), stderr: new ArrayBuffer(0), exitCode: 0 }),
    kill: () => {
      stopped = true
    },
    resize: () => {},
  }
  const login = new SandboxLogin(
    {
      run: async () => "",
      container: async () => ({
        exec: async () => process,
        setInactivityTimeout: async () => {},
      }),
    },
    {
      get: async () => undefined,
      put: async () => {
        saved = true
      },
      delete: async () => true,
    },
    20,
  )

  return { login, stopped: () => stopped, saved: () => saved }
}

test("a CLI that exits before the sign-in prompt gets a safe retry message", async () => {
  const { login, stopped, saved } = loginWithOutput(["Opening your browser…"])
  const result = await login
    .startLogin("codex")
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(result).toBe("Sign-in did not start. Try again.")
  expect(stopped()).toBe(true)
  expect(saved()).toBe(false)
})

test("a device sign-in accepts a prompt split across consecutive output chunks", async () => {
  const { login, stopped, saved } = loginWithOutput([
    "Open https://example.com/device\n",
    "Code: TEST-",
    "CODE\n",
  ])
  const prompt = await login.startLogin("codex")

  expect(prompt.kind).toBe("device")
  expect(prompt.url).toBe("https://example.com/device")
  expect(prompt.code).toBe("TEST-CODE")
  expect(stopped()).toBe(false)
  expect(saved()).toBe(true)
})

test("an unresponsive provider CLI times out and is stopped without saving a login", async () => {
  const { login, stopped, saved } = loginWithOutput([], true)
  const result = await login
    .startLogin("codex")
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(result).toBe("Sign-in did not start. Try again.")
  expect(stopped()).toBe(true)
  expect(saved()).toBe(false)
})
