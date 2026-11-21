import { expect, test } from "bun:test"

import { approvalUrl, parseStart } from "./device-pair"

const origin = "https://app.tryvex.cc"

/** A start answer as Vex sends it, with `override` on top. */
const start = (override: Record<string, unknown> = {}) => ({
  deviceCode: "d".repeat(43),
  userCode: "ABCD-EFGH",
  verificationUri: `${origin}/pair`,
  verificationUriComplete: `${origin}/pair?code=ABCD-EFGH`,
  expiresIn: 600,
  interval: 5,
  ...override,
})

test("parseStart keeps a well-formed answer, with the code in the complete link", () => {
  expect(parseStart(start(), origin)).toEqual({
    deviceCode: "d".repeat(43),
    userCode: "ABCD-EFGH",
    verification: `${origin}/pair`,
    complete: `${origin}/pair?code=ABCD-EFGH`,
    expiresIn: 600,
    interval: 5,
  })
})

test.each([
  ["a short device code", { deviceCode: "short" }, "device code"],
  ["a user code with ambiguous letters", { userCode: "ABCD-EFG1" }, "code to show"],
  ["a code that lasts too long", { expiresIn: 3600 }, "how long"],
  ["a poll interval too fast", { interval: 1 }, "how often"],
  [
    "a complete link with another code",
    { verificationUriComplete: `${origin}/pair?code=X` },
    "different pairing code",
  ],
  [
    "a verification link with a query",
    { verificationUri: `${origin}/pair?x=1` },
    "invalid pairing link",
  ],
])("parseStart refuses %s", (_name, override, message) => {
  expect(() => parseStart(start(override), origin)).toThrow(message)
})

test("parseStart refuses an answer that is not an object", () => {
  expect(() => parseStart(null, origin)).toThrow("device code")
})

test("approvalUrl accepts only this app's /pair page", () => {
  expect(approvalUrl(`${origin}/pair`, origin).href).toBe(`${origin}/pair`)
  expect(() => approvalUrl("https://evil.example/pair", origin)).toThrow("outside")
  expect(() => approvalUrl(`https://user:pw@app.tryvex.cc/pair`, origin)).toThrow("outside")
  expect(() => approvalUrl(`${origin}/settings`, origin)).toThrow("not /pair")
  expect(() => approvalUrl("not a url", origin)).toThrow("not a URL")
})
