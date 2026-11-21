import { expect, test } from "bun:test"

import type { LoginPrompt } from "@vex/core/engines/cli-login"
import { errorMessage } from "@vex/core/shared/errors"

import { type DeviceLoginAttempt, SandboxLogin } from "./login"

function loginWithOutput(chunks: string[], keepOpen = false) {
  let stopped = false
  let stored: { engineId: string; prompt: LoginPrompt; attempt?: DeviceLoginAttempt } | undefined
  let launches = 0
  let readyFile: string | null = null
  const encoder = new TextEncoder()

  function inContainer(): ExecProcess {
    const stdout = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const text of chunks) {
          controller.enqueue(encoder.encode(text))
        }

        if (!keepOpen) controller.close()
      },
    })

    return {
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
  }

  const login = new SandboxLogin(
    {
      run: async (cmd) => {
        if (cmd[0] === "cat") {
          if (readyFile === null) throw new Error("Not ready")

          return readyFile
        }

        if (cmd[0] === "rm") readyFile = null

        return ""
      },
      container: async () => ({
        exec: async () => {
          launches += 1

          return inContainer()
        },
        setInactivityTimeout: async () => {},
      }),
    },
    {
      get: async () => stored,
      put: async (_key, value) => {
        stored = value
      },
      delete: async () => {
        stored = undefined

        return true
      },
    },
    20,
  )

  return {
    login,
    stopped: () => stopped,
    saved: () => stored !== undefined,
    launches: () => launches,
    completeWith: (file: string) => {
      readyFile = file
    },
  }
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

test("two windows starting device sign-in share one prompt and launch", async () => {
  const { login, launches, saved } = loginWithOutput([
    "Open https://example.com/device and enter TEST-CODE\n",
  ])
  const [first, second] = await Promise.all([login.startLogin("codex"), login.startLogin("codex")])

  expect(first.code).toBe("TEST-CODE")
  expect(second).toEqual(first)
  expect(launches()).toBe(1)
  expect(saved()).toBe(true)
})

test("a shared launch failure leaves a fresh sign-in free to start", async () => {
  const { login, launches } = loginWithOutput(["Opening your browser…"])
  const shared = await Promise.allSettled([login.startLogin("codex"), login.startLogin("codex")])

  expect(shared.map((result) => result.status)).toEqual(["rejected", "rejected"])
  expect(launches()).toBe(1)

  const retry = await login
    .startLogin("codex")
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(retry).toBe("Sign-in did not start. Try again.")
  expect(launches()).toBe(2)
})

test("collection keeps a completed sign-in until the hub acknowledges that attempt", async () => {
  const { login, completeWith } = loginWithOutput([
    "Open https://example.com/device and enter TEST-CODE\n",
  ])

  await login.startLogin("codex", 7)
  completeWith("synthetic provider result")

  const first = await login.collectLogin()

  expect(first.loginFile).toBe("synthetic provider result")
  expect(first.attempt?.revision).toBe(7)
  expect(await login.collectLogin()).toEqual(first)

  if (!first.attempt) throw new Error("Expected a sign-in attempt")

  await login.finishLogin(first.attempt.id)
  await login.finishLogin(first.attempt.id)

  const replay = await login.collectLogin()

  expect(replay.loginFile).toBeNull()
  expect(replay.attempt).toEqual(first.attempt)

  await login.startLogin("codex", 7)

  const newLogin = await login.collectLogin()

  expect(newLogin.attempt?.id).not.toBe(first.attempt.id)
})
