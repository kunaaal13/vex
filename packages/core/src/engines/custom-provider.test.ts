import { describe, expect, test } from "bun:test"

import { CustomProviderInput, parseCustomBaseUrl } from "./custom-provider"

describe("a custom endpoint's URL", () => {
  test("https is kept, with a trailing slash dropped", () => {
    expect(parseCustomBaseUrl(" https://api.example.com/v1/ ")).toEqual({
      ok: true,
      value: "https://api.example.com/v1",
    })
    expect(parseCustomBaseUrl("https://api.example.com")).toEqual({
      ok: true,
      value: "https://api.example.com",
    })
  })

  test("plain http is allowed only on loopback", () => {
    expect(parseCustomBaseUrl("http://127.0.0.1:1234/v1")).toEqual({
      ok: true,
      value: "http://127.0.0.1:1234/v1",
    })
    expect(parseCustomBaseUrl("http://localhost:11434/v1").ok).toBe(true)
    expect(parseCustomBaseUrl("http://api.example.com/v1")).toEqual({
      ok: false,
      message: "Plain http is allowed only for a local address",
    })
  })

  test("a key beside the URL has nowhere to hide: userinfo, query and fragment are refused", () => {
    expect(parseCustomBaseUrl("https://user:pass@api.example.com").ok).toBe(false)
    expect(parseCustomBaseUrl("https://api.example.com?key=1").ok).toBe(false)
    expect(parseCustomBaseUrl("https://api.example.com#x").ok).toBe(false)
  })

  test("anything that is not a URL is refused", () => {
    expect(parseCustomBaseUrl("").ok).toBe(false)
    expect(parseCustomBaseUrl("api.example.com").ok).toBe(false)
    expect(parseCustomBaseUrl("ftp://api.example.com").ok).toBe(false)
  })

  test("the stored shape is the checked URL, a model and a key", () => {
    expect(
      CustomProviderInput.parse({
        baseUrl: "https://api.example.com/v1/",
        model: "some-model",
        key: "sk-test-secret-value",
      }),
    ).toEqual({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      key: "sk-test-secret-value",
    })
    expect(
      CustomProviderInput.safeParse({
        baseUrl: "http://api.example.com",
        model: "m",
        key: "k".repeat(9),
      }).success,
    ).toBe(false)
  })
})
