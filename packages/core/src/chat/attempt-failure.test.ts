import { expect, test } from "bun:test"

import { classifyAttemptFailure } from "./attempt-failure"

const engine = { label: "Claude Code", subscription: true }
const now = 1_800_000_000_000

test("credit exhaustion keeps its fallback reason even when terminal handling sees a quota limit", () => {
  const failure = classifyAttemptFailure("insufficient_quota", engine, now)

  expect(failure).toEqual({
    presentation: { kind: "limit", limit: { resetsAt: now + 3_600_000, estimated: true } },
    fallback: "credits",
  })
})

test("edge blocks veto fallback even when terminal handling finds a usage limit", () => {
  expect(classifyAttemptFailure("403 Cloudflare usage limit reached", engine, now)).toEqual({
    presentation: { kind: "limit", limit: { resetsAt: now + 3_600_000, estimated: true } },
    fallback: null,
  })
})

test("edge blocks without limits keep their retry disposition", () => {
  expect(classifyAttemptFailure("403 Cloudflare attention required", engine, now)).toEqual({
    presentation: { kind: "edge" },
    fallback: null,
  })
})

test("a known reset is preserved and an expired reset is estimated", () => {
  expect(classifyAttemptFailure("usage limit reached|1800007200", engine, now)).toEqual({
    presentation: { kind: "limit", limit: { resetsAt: 1_800_007_200_000, estimated: false } },
    fallback: "limit",
  })
  expect(classifyAttemptFailure("usage limit reached|1700000000", engine, now)).toEqual({
    presentation: { kind: "limit", limit: { resetsAt: now + 3_600_000, estimated: true } },
    fallback: "limit",
  })
})

test("authentication distinguishes subscription sign-in from an API key without changing fallback", () => {
  const subscription = classifyAttemptFailure("401 unauthorized", engine, now)
  const api = classifyAttemptFailure(
    "401 unauthorized",
    { label: "OpenAI", subscription: false },
    now,
  )

  expect(subscription).toEqual({
    presentation: {
      kind: "error",
      error: {
        kind: "signin",
        message: "Your Claude Code sign-in expired or was refused. Sign in again, then try again.",
        ref: "signin/http-401",
      },
    },
    fallback: "signin",
  })
  expect(api).toEqual({
    presentation: {
      kind: "error",
      error: {
        kind: "key",
        message: "OpenAI refused the API key. Check the key, then try again.",
        ref: "key/http-401",
      },
    },
    fallback: "signin",
  })
})

test.each([
  { raw: "runner is offline", kind: "runner", fallback: null },
  { raw: "prompt is too long", kind: "context", fallback: null },
  { raw: "something odd", kind: "unknown", fallback: null },
  { raw: "503 overloaded", kind: "rate", fallback: "provider" },
  { raw: "fetch failed", kind: "network", fallback: "provider" },
  { raw: "credit balance is too low", kind: "unknown", fallback: "credits" },
])("$raw keeps its user classification and fallback eligibility", ({ raw, kind, fallback }) => {
  const failure = classifyAttemptFailure(raw, engine, now)

  expect(failure.presentation.kind).toBe("error")

  if (failure.presentation.kind === "error") expect(failure.presentation.error.kind).toBe(kind)

  expect(failure.fallback).toBe(fallback)
})
