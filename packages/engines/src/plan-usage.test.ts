import { expect, test } from "bun:test"

import { claudePlanToken, codexPlanToken, parseClaudeUsage, parseCodexUsage } from "./plan-usage"

const now = Date.parse("2026-11-12T10:00:00Z")

test("plan tokens come from the CLIs' own login files", () => {
  expect(
    claudePlanToken(
      JSON.stringify({
        claudeAiOauth: { accessToken: "a", expiresAt: 5, subscriptionType: "max" },
      }),
    ),
  ).toEqual({ accessToken: "a", expiresAt: 5, plan: "max", accountId: null })
  expect(
    codexPlanToken(JSON.stringify({ tokens: { access_token: "b", account_id: "acc" } })),
  ).toEqual({ accessToken: "b", expiresAt: null, plan: null, accountId: "acc" })
  expect(codexPlanToken(JSON.stringify({ OPENAI_API_KEY: "sk" }))).toBeNull()
  expect(claudePlanToken("not json")).toBeNull()
})

test("parseClaudeUsage reads the session, week and per-model windows", () => {
  const windows = parseClaudeUsage(
    {
      five_hour: { utilization: 42, resets_at: "2026-11-12T12:00:00Z" },
      seven_day: { utilization: 130, resets_at: null },
      limits: [{ type: "weekly_scoped", model: "Opus", percent: 7, resets_at: null }],
    },
    now,
  )

  expect(windows).toEqual([
    { label: "5h", usedPercent: 42, resetsAt: Date.parse("2026-11-12T12:00:00Z") },
    { label: "Weekly", usedPercent: 100, resetsAt: null },
    { label: "Opus", usedPercent: 7, resetsAt: null },
  ])
})

test("parseCodexUsage reads the primary and secondary windows and the plan", () => {
  expect(
    parseCodexUsage(
      {
        plan_type: "plus",
        rate_limit: {
          primary_window: { used_percent: 10, reset_after_seconds: 60 },
          secondary_window: { used_percent: 55, reset_at: 1_800_000_000 },
        },
      },
      now,
    ),
  ).toEqual({
    plan: "plus",
    windows: [
      { label: "5h", usedPercent: 10, resetsAt: now + 60_000 },
      { label: "Weekly", usedPercent: 55, resetsAt: 1_800_000_000_000 },
    ],
  })
})

test("parseCodexUsage names a window by its length, not its slot", () => {
  const { windows } = parseCodexUsage(
    { rate_limit: { primary_window: { used_percent: 0, limit_window_seconds: 604_800 } } },
    now,
  )

  expect(windows.map((window) => window.label)).toEqual(["Weekly"])
})
