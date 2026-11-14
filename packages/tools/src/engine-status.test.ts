import { describe, expect, test } from "bun:test"

import type { EngineStatus } from "@kriyabot/protocol/engine-status"

import { engineStatusText } from "./engine-status"

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

const STATUSES: EngineStatus[] = [
  {
    engineId: "workers-ai",
    label: "Workers AI",
    kind: "api",
    signedIn: true,
    plan: null,
    failures: [],
  },
  {
    engineId: "claude-code",
    label: "Claude Code",
    kind: "cli",
    signedIn: true,
    plan: {
      engineId: "claude-code",
      status: "ok",
      plan: "max",
      windows: [
        { label: "5h", usedPercent: 82, resetsAt: NOW + 2 * HOUR + 10 * 60_000 },
        { label: "Weekly", usedPercent: 40, resetsAt: NOW + 3 * 24 * HOUR + 4 * HOUR },
      ],
      lines: [],
      checkedAt: NOW,
    },
    failures: [],
  },
  {
    engineId: "codex",
    label: "Codex",
    kind: "cli",
    signedIn: false,
    plan: null,
    failures: [],
  },
  {
    engineId: "openai",
    label: "OpenAI",
    kind: "api",
    signedIn: true,
    plan: null,
    failures: [
      {
        engineId: "openai",
        model: "gpt-5.5",
        reason: "provider",
        at: NOW,
        until: NOW + 30 * 60_000,
      },
    ],
  },
]

describe("engineStatusText", () => {
  test("one line per engine, then the bot's own engines", () => {
    const text = engineStatusText(
      STATUSES,
      {
        main: { engineId: "claude-code", model: "default" },
        fallbacks: [{ engineId: "openai", model: "gpt-5.5" }],
      },
      NOW,
    )

    expect(text).toBe(
      [
        "The user's engines:",
        "- Workers AI (workers-ai): ready, no key needed",
        "- Claude Code (claude-code): signed in; max plan; 5h: 18% left, resets in 2h 10m; Weekly: 60% left, resets in 3d 4h",
        "- Codex (codex): not signed in in Kriya",
        "- OpenAI (openai): API key saved; failed at the provider (gpt-5.5); skipped for 30m",
        "",
        "You run on Claude Code (default).",
        "When it fails with a limit, missing credits, a sign-in or a provider error, the turn moves to: OpenAI (gpt-5.5).",
      ].join("\n"),
    )
  })

  test("says when there are no fallbacks", () => {
    const text = engineStatusText(
      STATUSES,
      { main: { engineId: "workers-ai", model: "x" }, fallbacks: [] },
      NOW,
    )

    expect(text.endsWith("You run on Workers AI (x).\nYou have no fallback engines.")).toBe(true)
  })
})
