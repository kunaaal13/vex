import { describe, expect, test } from "bun:test"

import { credentialValues, REDACTED, SecretRedactor, secretVariants } from "./redact"

const KEY = "sk-ant-api03-abcdef1234567890"

/** Streams `chunks` through `redactor` and flushes, as the bot's log would see them. */
function streamed(redactor: SecretRedactor, chunks: readonly string[]): string {
  return chunks.map((chunk) => redactor.stream("text", chunk)).join("") + redactor.flush("text")
}

describe("secretVariants", () => {
  test("covers the raw, JSON, URL and base64 forms", () => {
    const forms = secretVariants('pa"ss word/+1')

    expect(forms).toContain('pa"ss word/+1')
    expect(forms).toContain('pa\\"ss word/+1')
    expect(forms).toContain("pa%22ss%20word%2F%2B1")
    expect(forms).toContain(btoa('pa"ss word/+1'))
  })

  test("a value too short to match safely has none", () => {
    expect(secretVariants("abc")).toEqual([])
  })
})

describe("SecretRedactor.text", () => {
  test("hides every form of every value", () => {
    const redactor = new SecretRedactor([KEY, "turn-token-xyz-0001"])

    expect(redactor.text(`key=${KEY}, token ${btoa("turn-token-xyz-0001")}`)).toBe(
      `key=${REDACTED}, token ${REDACTED}`,
    )
  })

  test("without values it changes nothing", () => {
    const redactor = new SecretRedactor()

    expect(redactor.active).toBe(false)
    expect(redactor.text(`key=${KEY}`)).toBe(`key=${KEY}`)
  })

  test("values added later count from then on", () => {
    const redactor = new SecretRedactor()

    redactor.add([KEY])
    expect(redactor.active).toBe(true)
    expect(redactor.text(KEY)).toBe(REDACTED)
  })

  test("a value inside a marker is not written back through it", () => {
    const redactor = new SecretRedactor([KEY, "redacted"])

    const clean = redactor.text(`key=${KEY} word=redacted`)

    expect(clean).not.toContain(KEY)
    expect(clean).not.toContain("redacted")
  })

  test("a value hidden inside the marker itself is not written back", () => {
    // "redacted" is MIN_SECRET_LENGTH long and sits inside the [redacted] marker. Its base64 form
    // is long enough to select that marker, so the guard must drop it, not reintroduce the secret.
    const value = "redacted"

    expect(new SecretRedactor([value]).text(`b64=${btoa(value)}`)).toBe("b64=")
  })

  test("a value equal to a whole marker is not written back", () => {
    const redactor = new SecretRedactor([KEY, "[redacted]"])

    expect(redactor.text(`key=${KEY} marker=[redacted]`)).toBe("key= marker=")
  })

  test("fragments joined by a replacement are hidden too", () => {
    const redactor = new SecretRedactor(["[hidden]", "aaaaaaaaaaaa"])

    expect(redactor.text("aaaa[hidden]aaaaaaaa")).toBe("")
  })

  test("hiding never expands the text", () => {
    const redactor = new SecretRedactor([KEY, "redacted", "[redacted]", "[hidden]", "aaaaaaaaaaaa"])

    for (const text of [
      `key=${KEY}`,
      "word=redacted",
      "marker=[hidden] and [redacted]",
      "aaaa[hidden]aaaaaaaa",
      `short=${KEY.slice(0, 9)}`,
    ]) {
      expect(redactor.text(text).length).toBeLessThanOrEqual(text.length)
    }
  })
})

describe("SecretRedactor.stream", () => {
  test("a value split across two chunks is still hidden", () => {
    const redactor = new SecretRedactor([KEY])

    expect(
      streamed(redactor, ["Your key is sk-ant-api03-abc", "def1234567890, keep it safe."]),
    ).toBe(`Your key is ${REDACTED}, keep it safe.`)
  })

  test("no part of a split value is sent before the rest arrives", () => {
    const redactor = new SecretRedactor([KEY])

    expect(redactor.stream("text", "key: sk-ant-")).toBe("key: ")
    expect(redactor.stream("text", "api03-abcdef1234567890!")).toBe(`${REDACTED}!`)
  })

  test("a held tail that is not a value comes out on the next chunk or the flush", () => {
    const redactor = new SecretRedactor([KEY])

    expect(redactor.stream("text", "see sk-")).toBe("see ")
    expect(redactor.stream("text", "learn docs.")).toBe("sk-learn docs.")
    expect(redactor.stream("text", "then sk-a")).toBe("then ")
    expect(redactor.flush("text")).toBe("sk-a")
  })

  test("a value split over many tiny chunks", () => {
    const redactor = new SecretRedactor([KEY])

    expect(streamed(redactor, ["[", ...KEY.split(""), "]"])).toBe(`[${REDACTED}]`)
  })

  test("streams are held apart by key", () => {
    const redactor = new SecretRedactor([KEY])

    expect(redactor.stream("text", "sk-ant")).toBe("")
    expect(redactor.stream("reasoning", "thinking")).toBe("thinking")
    expect(redactor.flush("text")).toBe("sk-ant")
  })
})

describe("credentialValues", () => {
  test("a login file gives its strings", () => {
    const file = JSON.stringify({ tokens: { access_token: "at-123", refresh_token: "rt-456" } })

    expect(credentialValues(file)).toEqual(["at-123", "rt-456"])
  })

  test("a bare token is the value itself", () => {
    expect(credentialValues("  sk-plain-token \n")).toEqual(["sk-plain-token"])
  })
})
