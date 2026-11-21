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

  test("only https is accepted: a key travels no other way", () => {
    expect(parseCustomBaseUrl("http://api.example.com/v1")).toEqual({
      ok: false,
      message: "Use an https URL: a key travels no other way",
    })
    expect(parseCustomBaseUrl("http://127.0.0.1:1234/v1")).toEqual({
      ok: false,
      message: "Use an https URL: a key travels no other way",
    })
  })

  test("an address on a local network is refused, whatever form it takes", () => {
    for (const url of [
      "https://127.0.0.1/v1",
      "https://127.1/v1",
      "https://localhost/v1",
      "https://[::1]/v1",
      "https://10.0.0.5/v1",
      "https://172.16.4.2/v1",
      "https://192.168.1.10/v1",
      "https://169.254.1.1/v1",
      "https://100.64.0.1/v1",
      "https://[fd00::1]/v1",
      // A decimal literal the URL parser reads as 127.0.0.1.
      "https://2130706433/v1",
      "https://api.internal/v1",
      "https://box.local/v1",
      "https://intranet/v1",
      // The shared private-host check: compatible-form loopback, the IETF block, trailing dots.
      "https://[::127.0.0.1]/v1",
      "https://192.0.0.8/v1",
      "https://metadata.google.internal./v1",
      "https://224.0.0.1/v1",
    ]) {
      expect({ url, check: parseCustomBaseUrl(url) }).toEqual({
        url,
        check: { ok: false, message: "That address is on a local network, not on the internet" },
      })
    }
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
