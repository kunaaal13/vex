import { expect, test } from "bun:test"

import type { RunnerConfig } from "@vex/runner/config"

import { checkPairedOrigin, pairingForOrigin } from "./pairing-origin"

const paired = (url: string): RunnerConfig => ({
  url,
  userId: "u",
  runnerId: "r",
  secret: "s",
  name: "Mac",
})

test("checkPairedOrigin keeps the paired origin", () => {
  expect(checkPairedOrigin(paired("https://app.tryvex.cc"), "https://app.tryvex.cc")).toBe(
    "https://app.tryvex.cc",
  )
})

test("checkPairedOrigin moves the previous Vex address to the app domain only", () => {
  const old = paired("https://vex-api.kartik-9f9.workers.dev")

  expect(checkPairedOrigin(old, "https://app.tryvex.cc")).toBe("https://app.tryvex.cc")
  expect(() => checkPairedOrigin(old, "https://evil.example")).toThrow("another Vex server")
  expect(() => checkPairedOrigin(paired("https://app.tryvex.cc"), "https://evil.example")).toThrow(
    "another Vex server",
  )
})

test("pairingForOrigin saves a moved pairing, and leaves a matching one alone", () => {
  const saved: RunnerConfig[] = []
  const old = paired("https://vex-api.kartik-9f9.workers.dev")

  expect(
    pairingForOrigin(
      undefined,
      () => old,
      (config) => saved.push(config),
    ),
  ).toBe(old)
  expect(saved).toEqual([])

  const moved = pairingForOrigin(
    "https://app.tryvex.cc/x",
    () => old,
    (config) => saved.push(config),
  )

  expect(moved.url).toBe("https://app.tryvex.cc")
  expect(saved).toEqual([moved])
})
