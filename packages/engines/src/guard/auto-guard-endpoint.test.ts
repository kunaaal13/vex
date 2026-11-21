import { describe, expect, it } from "bun:test"

import { createAutoGuardEndpoint } from "./auto-guard-endpoint"

describe("createAutoGuardEndpoint", () => {
  it("posts the prompt with the bearer token and returns the JSON answer", async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const endpoint = createAutoGuardEndpoint({
      url: "https://guard.example/review",
      token: "t-1",
      fetchFn: async (url, init) => {
        seen.push({ url, init })

        return Response.json({ pDeny: 0.1 })
      },
    })

    expect(await endpoint("check this")).toEqual({ pDeny: 0.1 })
    expect(seen[0]?.url).toBe("https://guard.example/review")
    expect(seen[0]?.init.method).toBe("POST")
    expect(seen[0]?.init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer t-1",
    })
    expect(seen[0]?.init.body).toBe(JSON.stringify({ inputs: "check this", text: "check this" }))
  })

  it("rejects a non-2xx answer so the gate records a failed review", async () => {
    const endpoint = createAutoGuardEndpoint({
      url: "https://guard.example/review",
      fetchFn: async () => new Response("down", { status: 503 }),
    })
    const failure = await endpoint("check this").then(
      () => null,
      (cause: unknown) => cause,
    )

    expect(failure).toBeInstanceOf(Error)
    expect(String(failure)).toContain("HTTP 503")
  })
})
