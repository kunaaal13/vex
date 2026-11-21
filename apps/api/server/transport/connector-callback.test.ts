import { expect, test } from "bun:test"

import { mcpSignInCallback, type SignInCallbackDeps } from "./connector-callback"

const CALLBACK = "https://vex.test/connectors/oauth/callback?state=nonce.server-1&code=4%2Fcode"

function deps(browser: string | null, finished: string[] = []): SignInCallbackDeps {
  return {
    owner: async (serverId) => (serverId === "server-1" ? "owner" : null),
    browserUser: async () => browser,
    disabled: async () => false,
    finish: async (userId, answer) => {
      finished.push(`${userId}:${answer.code}`)
    },
  }
}

function callback(browser: string | null, finished: string[] = [], url = CALLBACK) {
  return mcpSignInCallback(
    new Request(url),
    new URL(url),
    "https://vex.test",
    deps(browser, finished),
  )
}

test("the account that started the sign-in receives the tokens", async () => {
  const finished: string[] = []
  const response = await callback("owner", finished)

  expect(response.headers.get("Location")).toBe("https://vex.test/server-connected")
  expect(finished).toEqual(["owner:4/code"])
})

test("a sign-in link opened by another account never reaches the starter's hub", async () => {
  const finished: string[] = []
  const response = await callback("victim", finished)

  expect(response.headers.get("Location")).toBe("https://vex.test/server-connected?error=account")
  expect(finished).toEqual([])
})

test("a browser with no Vex session signs in first and comes back with the same answer", async () => {
  const finished: string[] = []
  const response = await callback(null, finished)
  const html = await response.text()
  const link = /href="\/sign-in\?redirect=([^"]+)"/.exec(html)?.[1] ?? ""

  expect(response.status).toBe(401)
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
  expect(decodeURIComponent(link)).toBe(
    "/connectors/oauth/callback?state=nonce.server-1&code=4%2Fcode",
  )
  expect(finished).toEqual([])
})

test("an unknown or finished sign-in is refused before any identity check", async () => {
  const response = await callback(
    "owner",
    [],
    "https://vex.test/connectors/oauth/callback?state=nonce.gone&code=x",
  )

  expect(response.headers.get("Location")).toBe("https://vex.test/server-connected?error=expired")
})
