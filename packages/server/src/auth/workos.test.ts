import { expect, test } from "bun:test"

import { missingWorkosSettings } from "./workos"

test("missingWorkosSettings names every setting sign-in cannot work without", () => {
  expect(
    missingWorkosSettings({ WORKOS_API_KEY: "", WORKOS_CLIENT_ID: "", WORKOS_COOKIE_PASSWORD: "" }),
  ).toEqual(["WORKOS_CLIENT_ID", "WORKOS_API_KEY", "WORKOS_COOKIE_PASSWORD"])
  expect(
    missingWorkosSettings({
      WORKOS_API_KEY: "sk_test",
      WORKOS_CLIENT_ID: "",
      WORKOS_COOKIE_PASSWORD: "short",
    }),
  ).toEqual(["WORKOS_CLIENT_ID", "WORKOS_COOKIE_PASSWORD"])
  expect(
    missingWorkosSettings({
      WORKOS_API_KEY: "sk_test",
      WORKOS_CLIENT_ID: "client_test",
      WORKOS_COOKIE_PASSWORD: "a".repeat(32),
    }),
  ).toEqual([])
})
