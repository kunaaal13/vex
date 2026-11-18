import { expect, test } from "bun:test"

import { appIdentity } from "./app-identity"

test("a packaged build is named Vex, so the keychain entry it uses is not the old Kriyabot one", () => {
  expect(appIdentity(true)).toBe("Vex")
})

test("a development build keeps its own identity", () => {
  expect(appIdentity(false)).toBe("Vex Dev")
})
