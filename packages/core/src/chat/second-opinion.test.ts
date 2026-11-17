import { describe, expect, test } from "bun:test"

import { lookOf } from "@vex/core/protocol/bot-avatars"
import { MAX_GUEST_BRIEF, type MessageSpeaker } from "@vex/core/protocol/second-opinion"

import { transcriptForCli } from "./context"
import type { ChatMessage } from "./messages"
import {
  canContinue,
  conclusionsPrompt,
  CUT_OFF,
  fallbackConclusions,
  guestBrief,
  guestModelLabel,
  MAX_OPINION_ROUNDS,
  nextOpinion,
  OPENING,
  type OpinionState,
  REVIEW_LAST_ANSWER,
  speakerLabel,
  spokenText,
} from "./second-opinion"

const avatar = lookOf("blue-rectangle")

const GUEST: MessageSpeaker = {
  kind: "guest",
  botId: 2,
  name: "Ada",
  avatar,
  model: "Codex · gpt-5.5",
  round: 1,
  question: "Is the migration safe?",
}

let seq = 0

function message(role: ChatMessage["role"], text: string, speaker?: MessageSpeaker): ChatMessage {
  seq += 1

  const made: ChatMessage = {
    threadId: 1,
    turnId: seq,
    role,
    text,
    status: "done",
    firstSeq: seq,
    lastSeq: seq,
  }

  if (speaker) made.speaker = speaker

  return made
}

const state = (patch: Partial<OpinionState>): OpinionState => ({ ...OPENING, ...patch })

describe("nextOpinion", () => {
  test("a round: the guest answers, the host responds, then it waits for the user", () => {
    const answered = nextOpinion(OPENING, { type: "guest_answered" })

    expect(answered).toEqual({ phase: "host", round: 1, failed: null })
    expect(nextOpinion(answered!, { type: "host_answered" })).toEqual({
      phase: "waiting",
      round: 1,
      failed: null,
    })
  })

  test("Continue starts the next round until the cap, then only Close is left", () => {
    expect(nextOpinion(state({ phase: "waiting", round: 1 }), { type: "continue" })).toEqual({
      phase: "guest",
      round: 2,
      failed: null,
    })

    const last = state({ phase: "waiting", round: MAX_OPINION_ROUNDS })

    expect(nextOpinion(last, { type: "continue" })).toBeNull()
    expect(canContinue(last)).toBe(false)
    expect(nextOpinion(last, { type: "close" })?.phase).toBe("closing")
  })

  test("a failed answer waits, and Continue asks the same round again", () => {
    const failed = nextOpinion(state({ round: 2 }), { type: "guest_failed", reason: "busy" })

    expect(failed).toEqual({ phase: "waiting", round: 2, failed: "busy" })
    expect(nextOpinion(failed!, { type: "continue" })).toEqual({
      phase: "guest",
      round: 2,
      failed: null,
    })
  })

  test("a failed last round can still be asked again", () => {
    expect(canContinue(state({ phase: "waiting", round: MAX_OPINION_ROUNDS, failed: "x" }))).toBe(
      true,
    )
  })

  test("events out of turn do nothing", () => {
    expect(nextOpinion(OPENING, { type: "host_answered" })).toBeNull()
    expect(nextOpinion(OPENING, { type: "continue" })).toBeNull()
    expect(nextOpinion(state({ phase: "host" }), { type: "guest_answered" })).toBeNull()
    expect(nextOpinion(state({ phase: "waiting" }), { type: "concluded" })).toBeNull()
    expect(nextOpinion(state({ phase: "closed" }), { type: "close" })).toBeNull()
    expect(nextOpinion(state({ phase: "closing" }), { type: "close" })).toBeNull()
  })

  test("Close works from any open phase and ends after the conclusions", () => {
    for (const phase of ["guest", "host", "waiting"] as const) {
      expect(nextOpinion(state({ phase, failed: "x" }), { type: "close" })).toEqual({
        phase: "closing",
        round: 1,
        failed: null,
      })
    }

    expect(nextOpinion(state({ phase: "closing" }), { type: "concluded" })?.phase).toBe("closed")
  })

  test("a restart loses a guest answer in flight but keeps the host's reply", () => {
    expect(nextOpinion(OPENING, { type: "restarted" })).toEqual({
      phase: "waiting",
      round: 1,
      failed: CUT_OFF,
    })
    expect(nextOpinion(state({ phase: "host" }), { type: "restarted" })?.phase).toBe("waiting")
    expect(nextOpinion(state({ phase: "waiting" }), { type: "restarted" })).toBeNull()
  })
})

describe("guestBrief", () => {
  test("round 1 carries the chat and the question, or a review of the last answer", () => {
    const brief = guestBrief({
      hostName: "Max",
      guestName: "Ada",
      round: 1,
      question: "Is the migration safe?",
      transcript: "User: add a column\n\nMax: done",
      since: [],
    })

    expect(brief).toContain("Max: done")
    expect(brief).toContain("Is the migration safe?")
    expect(brief).toContain("read-only")

    const review = guestBrief({
      hostName: "Max",
      guestName: "Ada",
      round: 1,
      question: "  ",
      transcript: "",
      since: [],
    })

    expect(review).toContain(REVIEW_LAST_ANSWER)
  })

  test("a long chat keeps its newest part within the budget", () => {
    const brief = guestBrief({
      hostName: "Max",
      guestName: "Ada",
      round: 1,
      question: "q".repeat(5_000),
      transcript: `OPENING ${"x".repeat(60_000)} NEWEST`,
      since: [],
    })

    expect(brief.length).toBeLessThanOrEqual(MAX_GUEST_BRIEF)
    expect(brief).toContain("NEWEST")
    expect(brief).not.toContain("OPENING")
  })

  test("later rounds carry what was said since, named, newest kept", () => {
    const since = [
      message("assistant", `old ${"y".repeat(5_900)}`),
      ...Array.from({ length: 8 }, (_, index) =>
        message("user", `note ${index} ${"z".repeat(5_000)}`),
      ),
      message("assistant", "I still prefer a backfill."),
    ]

    const brief = guestBrief({
      hostName: "Max",
      guestName: "Ada",
      round: 2,
      question: "",
      transcript: "",
      since,
    })

    expect(brief.length).toBeLessThanOrEqual(MAX_GUEST_BRIEF)
    expect(brief).toContain(`round 2 of ${MAX_OPINION_ROUNDS}`)
    expect(brief).toContain("Max: I still prefer a backfill.")
    expect(brief).toContain("User: note 7")
    expect(brief).not.toContain("old ")
  })
})

describe("how the host reads a guest", () => {
  test("a guest's answer is marked as another assistant's view", () => {
    const text = spokenText(message("user", "Add an index first.", GUEST))

    expect(text).toContain("Second opinion from Ada (Codex · gpt-5.5), round 1")
    expect(text).toContain("not the user's")
    expect(text).toContain("Is the migration safe?")
    expect(text.endsWith("Add an index first.")).toBe(true)
  })

  test("conclusions read as information; the user's words stay as they are", () => {
    expect(spokenText(message("user", "- Agree", { kind: "conclusions", name: "Ada" }))).toContain(
      "Conclusions of the second opinion with Ada",
    )
    expect(spokenText(message("user", "hello"))).toBe("hello")
  })

  test("transcripts name the guest and the host", () => {
    const history = [
      message("user", "Plan the migration"),
      message("assistant", "Here is the plan."),
      message("user", "Add an index first.", GUEST),
      message("assistant", "Agreed."),
    ]

    const transcript = transcriptForCli(history, [], null, { assistant: "Max", readMore: false })

    expect(transcript).toContain("Max: Here is the plan.")
    expect(transcript).toContain("Ada (second opinion): Add an index first.")
    expect(transcript).not.toContain("history_read")
    expect(speakerLabel(history[0]!, "Max")).toBe("User")
  })
})

describe("conclusions", () => {
  test("nothing to conclude when the guest never answered", () => {
    expect(conclusionsPrompt("Max", "Ada", [message("assistant", "hi")])).toBeNull()
  })

  test("the prompt carries the exchange; the fallback is the host's last word", () => {
    const exchange = [
      message("user", "Index first.", GUEST),
      message("assistant", "Agreed, I'll add it."),
    ]

    expect(conclusionsPrompt("Max", "Ada", exchange)).toContain(
      "Ada (second opinion): Index first.",
    )
    expect(fallbackConclusions("Max", exchange)).toBe("Max's last word: Agreed, I'll add it.")
  })

  test("model labels drop the CLI's default model", () => {
    expect(guestModelLabel("Codex", "default")).toBe("Codex")
    expect(guestModelLabel("Anthropic", "claude-opus-5")).toBe("Anthropic · claude-opus-5")
  })
})
