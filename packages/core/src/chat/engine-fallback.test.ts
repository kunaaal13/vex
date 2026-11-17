import { describe, expect, test } from "bun:test"

import type { EngineFailure } from "@vex/core/protocol/engine-status"
import type { EventRecord } from "@vex/core/protocol/event-log"

import {
  cooldownUntil,
  engineCandidates,
  FALLBACK_COOLDOWN_MS,
  fallbackReason,
  nextEngine,
  type NextEngineInput,
  reduceEngineSwitches,
  switchNote,
  windowExhausted,
} from "./engine-fallback"

const NOW = 1_800_000_000_000
const claude = { engineId: "claude-code", model: "default" }
const codex = { engineId: "codex", model: "default" }
const workersAi = { engineId: "workers-ai", model: "@cf/openai/gpt-oss-120b" }

function input(patch: Partial<NextEngineInput>): NextEngineInput {
  return {
    candidates: [claude, codex, workersAi],
    tried: [],
    failures: [],
    readiness: [],
    now: NOW,
    ...patch,
  }
}

function failure(patch: Partial<EngineFailure>): EngineFailure {
  return {
    engineId: "claude-code",
    model: "default",
    reason: "limit",
    at: NOW - 60_000,
    until: NOW + 60_000,
    ...patch,
  }
}

describe("engineCandidates", () => {
  test("main first, each fallback once", () => {
    expect(engineCandidates(claude, [codex, claude, codex, workersAi])).toEqual([
      claude,
      codex,
      workersAi,
    ])
  })

  test("another model of the same engine is its own candidate", () => {
    const opus = { engineId: "claude-code", model: "opus" }

    expect(engineCandidates(claude, [opus])).toEqual([claude, opus])
  })
})

describe("fallbackReason", () => {
  test("limits, credits, sign-ins and provider errors move the turn", () => {
    expect(fallbackReason("usage limit reached|1800000000", "rate", true)).toBe("limit")
    expect(fallbackReason("Your credit balance is too low", "unknown", false)).toBe("credits")
    expect(fallbackReason("insufficient_quota", "rate", true)).toBe("credits")
    expect(fallbackReason("401 unauthorized", "signin", false)).toBe("signin")
    expect(fallbackReason("invalid api key", "key", false)).toBe("signin")
    expect(fallbackReason("503 overloaded", "rate", false)).toBe("provider")
    expect(fallbackReason("fetch failed", "network", false)).toBe("provider")
  })

  test("other failures stay on the engine", () => {
    expect(fallbackReason("prompt is too long", "context", false)).toBeNull()
    expect(fallbackReason("something odd", "unknown", false)).toBeNull()
    expect(fallbackReason("runner is offline", "runner", false)).toBeNull()
    expect(fallbackReason("403 cloudflare", "blocked", false)).toBeNull()
  })
})

describe("cooldownUntil", () => {
  test("half an hour, or the named reset when later", () => {
    expect(cooldownUntil(NOW, null)).toBe(NOW + FALLBACK_COOLDOWN_MS)
    expect(cooldownUntil(NOW, NOW + 60_000)).toBe(NOW + FALLBACK_COOLDOWN_MS)
    expect(cooldownUntil(NOW, NOW + 3 * 3_600_000)).toBe(NOW + 3 * 3_600_000)
  })
})

describe("windowExhausted", () => {
  test("a used-up plan-wide window that has not reset", () => {
    const full = { label: "5h", usedPercent: 100, resetsAt: NOW + 60_000 }

    expect(windowExhausted([full], "default", NOW)).toBe(true)
    expect(windowExhausted([{ ...full, resetsAt: NOW - 1 }], "default", NOW)).toBe(false)
    expect(windowExhausted([{ ...full, usedPercent: 99 }], "default", NOW)).toBe(false)
    expect(windowExhausted([{ ...full, label: "Weekly", resetsAt: null }], "x", NOW)).toBe(true)
    expect(windowExhausted([{ ...full, label: "7d" }], "x", NOW)).toBe(true)
  })

  test("a model's own week only for that model", () => {
    const opus = { label: "Opus", usedPercent: 100, resetsAt: null }

    expect(windowExhausted([opus], "claude-opus-5", NOW)).toBe(true)
    expect(windowExhausted([opus], "claude-sonnet-5-5", NOW)).toBe(false)
  })
})

describe("nextEngine", () => {
  test("the main engine when it is fine", () => {
    expect(nextEngine(input({}))).toEqual({ choice: claude, passed: [] })
  })

  test("after a failure, the next fallback", () => {
    expect(nextEngine(input({ tried: [claude] }))).toEqual({ choice: codex, passed: [] })
  })

  test("skips an engine cooling down, with its reason", () => {
    const next = nextEngine(input({ failures: [failure({})] }))

    expect(next).toEqual({ choice: codex, passed: [{ choice: claude, reason: "limit" }] })
  })

  test("a cooled-down failure no longer counts", () => {
    expect(nextEngine(input({ failures: [failure({ until: NOW })] }))?.choice).toEqual(claude)
  })

  test("a provider error holds for its model only", () => {
    const opus = { engineId: "claude-code", model: "opus" }
    const failures = [failure({ reason: "provider", model: "default" })]

    expect(nextEngine(input({ candidates: [claude, opus], failures }))?.choice).toEqual(opus)
  })

  test("a limit holds for every model of the engine", () => {
    const opus = { engineId: "claude-code", model: "opus" }

    const next = nextEngine(
      input({ candidates: [claude, opus, codex], failures: [failure({ model: "default" })] }),
    )

    expect(next?.choice).toEqual(codex)
  })

  test("skips signed-out engines and used-up plans", () => {
    const readiness = [
      {
        engineId: "claude-code",
        ready: true,
        windows: [{ label: "5h", usedPercent: 100, resetsAt: null }],
      },
      { engineId: "codex", ready: false, windows: [] },
    ]

    expect(nextEngine(input({ readiness }))).toEqual({
      choice: workersAi,
      passed: [
        { choice: claude, reason: "window" },
        { choice: codex, reason: "signin" },
      ],
    })
  })

  test("the main engine runs anyway when every engine is out at the start", () => {
    const failures = [
      failure({}),
      failure({ engineId: "codex" }),
      failure({ engineId: "workers-ai", model: workersAi.model }),
    ]

    expect(nextEngine(input({ failures }))).toEqual({ choice: claude, passed: [] })
  })

  test("nothing left after the last one failed", () => {
    expect(nextEngine(input({ tried: [claude, codex, workersAi] }))).toBeNull()
    expect(
      nextEngine(
        input({
          tried: [claude],
          failures: [failure({ engineId: "codex" }), failure({ engineId: "workers-ai" })],
        }),
      ),
    ).toBeNull()
  })

  test("a bot with no fallbacks just runs its engine", () => {
    expect(nextEngine(input({ candidates: [claude] }))?.choice).toEqual(claude)
    expect(nextEngine(input({ candidates: [claude], tried: [claude] }))).toBeNull()
  })
})

describe("switchNote", () => {
  const from = { ...claude, label: "Claude Code" }

  test("names the new engine and why", () => {
    expect(switchNote({ from, to: { ...codex, label: "Codex" }, reason: "limit" })).toBe(
      "Switched to Codex · Claude Code hit its limit",
    )
    expect(switchNote({ from, to: { ...codex, label: "Codex" }, reason: "window" })).toBe(
      "Switched to Codex · Claude Code's plan window is used up",
    )
  })

  test("names the model within one engine", () => {
    const to = { engineId: "claude-code", model: "sonnet", label: "Claude Code" }

    expect(switchNote({ from, to, reason: "provider" })).toBe(
      "Switched to sonnet · Claude Code is not responding",
    )
  })
})

const record = (seq: number, event: EventRecord["event"]): EventRecord => ({
  seq,
  threadId: 1,
  turnId: 4,
  at: NOW,
  event,
})

describe("reduceEngineSwitches", () => {
  test("collects switches and ignores other events", () => {
    const afterText = reduceEngineSwitches([], record(1, { type: "text", delta: "hi" }))

    const switched = reduceEngineSwitches(
      afterText,
      record(2, {
        type: "engine_switch",
        from: { ...claude, label: "Claude Code" },
        to: { ...codex, label: "Codex" },
        reason: "credits",
      }),
    )

    expect(afterText).toEqual([])
    expect(switched).toEqual([
      { seq: 2, turnId: 4, note: "Switched to Codex · Claude Code is out of credits" },
    ])
  })
})
