import { expect, test } from "bun:test"

import { ReturnTo } from "./workos"

test("a same-origin path keeps every character a query may carry", () => {
  for (const path of [
    "/oauth/authorize?scope=read:bots&redirect_uri=http://127.0.0.1:3333/cb",
    "/connectors/oauth/callback?state=a.b&code=4%2F0A*x~y",
    "/settings/mcp?tab=connectors&who=a@b.c,(d);!$'",
    "/",
  ]) {
    expect(ReturnTo.safeParse(path).success).toBe(true)
  }
})

test("anything a browser could read as another origin is refused", () => {
  for (const path of [
    "//evil.test",
    "/\\evil.test",
    "/ok\\..\\evil",
    "https://evil.test",
    "evil.test",
    "/a b",
    "/a\nb",
    "",
  ]) {
    expect(ReturnTo.safeParse(path).success).toBe(false)
  }
})
