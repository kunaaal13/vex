import { describe, expect, test } from "bun:test"

import { classifyUserError, readUserError, userErrorText } from "./user-errors"

const codex = { label: "Codex", subscription: true }
const openai = { label: "OpenAI", subscription: false }

describe("user errors", () => {
  test("each failure gets a kind, words and a fixed reference", () => {
    expect(classifyUserError("HTTP 401 Unauthorized", codex)).toMatchObject({
      kind: "signin",
      ref: "signin/http-401",
    })
    expect(classifyUserError("Incorrect API key provided", openai).kind).toBe("key")
    expect(classifyUserError("The runner is offline", codex).kind).toBe("runner")
    expect(classifyUserError("429 Too Many Requests", openai).kind).toBe("rate")
    expect(classifyUserError("fetch failed: ECONNRESET", openai).kind).toBe("network")
    expect(classifyUserError("prompt is too long: 210000 tokens", openai).kind).toBe("context")
  })

  test("a runner that restarted is the runner, whatever the other classifier says", () => {
    expect(classifyUserError("The runner restarted before the tool ran", codex).kind).toBe("runner")
  })

  test("unknown failures keep one clean line: no stack, paths or long ids", () => {
    const raw =
      "Error: boom at /Users/someone/project/src/file.ts deadbeefdeadbeefdeadbeef\n    at run (/x/y.ts:1:2)"

    const failure = classifyUserError(raw, openai)

    expect(failure.kind).toBe("unknown")
    expect(failure.message).toBe("The reply failed: Error: boom at … …")
  })

  test("the text reads back with the reply that came before it", () => {
    const failure = classifyUserError("socket hang up", codex)
    const text = `Half a reply.\n\nMore of it.\n\n${userErrorText(failure)}`

    expect(readUserError(text)).toEqual({ ...failure, reply: "Half a reply.\n\nMore of it." })
    expect(readUserError(userErrorText(failure))).toEqual({ ...failure, reply: "" })
    expect(readUserError("Old failure")).toEqual({
      kind: "unknown",
      message: "",
      ref: "",
      reply: "Old failure",
    })
  })
})
