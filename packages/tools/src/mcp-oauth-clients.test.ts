import { describe, expect, test } from "bun:test"

import { authorizationUrl, callbackOwnerKey, parseSignInState } from "./mcp-oauth-clients"

describe("authorizationUrl", () => {
  test("asks Google for the server's scopes, offline, with PKCE", () => {
    const url = new URL(
      authorizationUrl({
        issuer: "google",
        clientId: "client",
        redirectUri: "http://localhost:3000/connectors/oauth/callback",
        scopes: ["a", "b"],
        state: "n.s",
        codeChallenge: "challenge",
      }),
    )

    expect(url.origin).toBe("https://accounts.google.com")
    expect(url.searchParams.get("scope")).toBe("a b")
    expect(url.searchParams.get("access_type")).toBe("offline")
    expect(url.searchParams.get("prompt")).toBe("consent")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("state")).toBe("n.s")
  })
})

describe("parseSignInState", () => {
  test("reads the nonce and the server id", () => {
    expect(parseSignInState("abc123.google-0f3a")).toEqual({
      nonce: "abc123",
      serverId: "google-0f3a",
    })
  })

  test("rejects malformed states", () => {
    expect(parseSignInState(null)).toBeNull()
    expect(parseSignInState("only-nonce")).toBeNull()
    expect(parseSignInState(".server")).toBeNull()
    expect(parseSignInState("a.b.c")).toBeNull()
  })

  test("the owner key is namespaced", () => {
    expect(callbackOwnerKey("google-0f3a")).toBe("mcp-callback:google-0f3a")
  })
})
