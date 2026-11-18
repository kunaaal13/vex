import { describe, expect, it } from "bun:test"

import type { PendingConsent } from "@vex/core/protocol/permissions"

import {
  deterministicResolveConversation,
  readBareConfirmation,
  replyTarget,
  resolveConversationalMessage,
} from "./conversation"

const SAMPLE_CONSENT: PendingConsent = {
  id: "pc-1",
  threadId: 1,
  turnId: 1,
  toolName: "gmail__send_email",
  actionClass: "mcp:gmail",
  category: "external_communication",
  summary: "Send email to alice@example.com",
  detail: "Subject: Project timeline",
  argsHash: "abc123",
  status: "pending",
  createdAt: 1000,
  expiresAt: 100_000,
  settledAt: null,
  displayedSeq: null,
}

describe("resolveConversationalMessage", () => {
  it("approves or rejects pending proposals from natural replies across any channel", async () => {
    const yes = await resolveConversationalMessage({
      userMessage: "Yeah go ahead!",
      botName: "Maya",
      availableBotNames: ["Maya", "Sam"],
      pendingConsents: [SAMPLE_CONSENT],
      standingPermissions: [],
    })

    expect(yes.pendingAction).toBe("approve")

    const no = await resolveConversationalMessage({
      userMessage: "no, cancel",
      botName: "Maya",
      availableBotNames: ["Maya", "Sam"],
      pendingConsents: [SAMPLE_CONSENT],
      standingPermissions: [],
    })

    expect(no.pendingAction).toBe("reject")
  })

  it("marks changed targets as modify so the exact old proposal hash is never reused", async () => {
    const modified = await resolveConversationalMessage({
      userMessage: "actually send it to bob@example.com instead",
      botName: "Maya",
      availableBotNames: ["Maya"],
      pendingConsents: [SAMPLE_CONSENT],
      standingPermissions: [],
    })

    expect(modified.pendingAction).toBe("modify")
  })

  it("extracts team-wide standing rules by default and bot-specific rules when named", async () => {
    const teamRule = await resolveConversationalMessage({
      userMessage: "you can always send emails on my behalf",
      botName: "Maya",
      availableBotNames: ["Maya", "Sam"],
      pendingConsents: [],
      standingPermissions: [],
    })

    expect(teamRule.standingRule?.action).toBe("grant")
    expect(teamRule.standingRule?.effect).toBe("allow")
    expect(teamRule.standingRule?.scope).toBe("team")
    expect(teamRule.standingRule?.botName).toBeNull()
    expect(teamRule.standingRule?.category).toBe("external_communication")

    const botRule = await resolveConversationalMessage({
      userMessage: "let Sam always delete old temp files",
      botName: "Maya",
      availableBotNames: ["Maya", "Sam"],
      pendingConsents: [],
      standingPermissions: [],
    })

    expect(botRule.standingRule?.scope).toBe("bot")
    expect(botRule.standingRule?.botName).toBe("Sam")

    const neverRule = await resolveConversationalMessage({
      userMessage: "never buy anything without asking me first",
      botName: "Maya",
      availableBotNames: ["Maya"],
      pendingConsents: [],
      standingPermissions: [],
    })

    expect(neverRule.standingRule?.effect).toBe("deny")
    expect(neverRule.standingRule?.category).toBe("financial_or_commitment")
  })

  it("does not turn recurring schedule assignments into standing permissions", async () => {
    const scheduleMsg = await resolveConversationalMessage({
      userMessage: "check my email every morning at 8am and summarize it",
      botName: "Maya",
      availableBotNames: ["Maya"],
      pendingConsents: [],
      standingPermissions: [],
    })

    expect(scheduleMsg.standingRule).toBeNull()
  })
  it("commits nothing from a reply that is not a plain yes or no", () => {
    expect(readBareConfirmation("yes")).toBe("approve")
    expect(readBareConfirmation("Yes please!")).toBe("approve")
    expect(readBareConfirmation("go ahead")).toBe("approve")
    expect(readBareConfirmation("no")).toBe("reject")
    expect(readBareConfirmation("not now")).toBe("reject")
    expect(readBareConfirmation("hmm, maybe later")).toBe("none")
    expect(readBareConfirmation("yes, but do not send it without asking")).toBe("none")
    expect(readBareConfirmation("")).toBe("none")
  })

  it("binds a reply to the request its message displayed, and to nothing else", () => {
    const consents = [
      { id: "c-old", turnId: 3, displayedSeq: 30, argsHash: "hash-old" },
      { id: "c-new", turnId: 7, displayedSeq: 70, argsHash: "hash-new" },
    ]
    const proposals = [{ id: "p-old", turnId: 3, displayedSeq: 30, draftHash: "draft-old" }]

    expect(
      replyTarget({ reply: "approve", shown: { turnId: 7, seq: 70 }, consents, proposals }),
    ).toEqual({ consent: consents[1] })
    expect(
      replyTarget({ reply: "approve", shown: { turnId: 3, seq: 30 }, consents: [], proposals }),
    ).toEqual({ proposal: proposals[0] })
    expect(
      replyTarget({ reply: "approve", shown: { turnId: 3, seq: 31 }, consents: [], proposals }),
    ).toEqual({})
    expect(
      replyTarget({ reply: "reject", shown: { turnId: 3, seq: 30 }, consents, proposals }),
    ).toEqual({})
    expect(
      replyTarget({ reply: "approve", shown: { turnId: 99, seq: 990 }, consents, proposals }),
    ).toEqual({})
    expect(
      replyTarget({ reply: "none", shown: { turnId: 7, seq: 70 }, consents, proposals }),
    ).toEqual({})
    expect(replyTarget({ reply: "approve", shown: undefined, consents, proposals })).toEqual({})

    // A row nobody has displayed yet cannot be settled by a reply.
    expect(
      replyTarget({
        reply: "approve",
        shown: { turnId: 7, seq: 70 },
        consents: [{ id: "c-unshown", turnId: 7, displayedSeq: null }],
        proposals: [],
      }),
    ).toEqual({})
  })

  it("refuses a reply that two requests displayed in one message could both claim", () => {
    const twoConsents = [
      { id: "c-email", turnId: 5, displayedSeq: 50, argsHash: "hash-email" },
      { id: "c-deploy", turnId: 5, displayedSeq: 50, argsHash: "hash-deploy" },
    ]
    const ruleProposal = [{ id: "p-rule", turnId: 5, displayedSeq: 50, draftHash: "draft-rule" }]

    expect(
      replyTarget({
        reply: "approve",
        shown: { turnId: 5, seq: 50 },
        consents: twoConsents,
        proposals: [],
      }),
    ).toEqual({})
    expect(
      replyTarget({
        reply: "approve",
        shown: { turnId: 5, seq: 50 },
        consents: [twoConsents[0]!],
        proposals: ruleProposal,
      }),
    ).toEqual({})
  })

  it("reads a bare yes against a waiting rule, and never reads a mixed reply as approval", () => {
    const consent: PendingConsent = {
      id: "c1",
      threadId: 1,
      turnId: 1,
      toolName: "gmail__send_email",
      actionClass: "mcp:gmail",
      category: "external_communication",
      summary: "Send email to alice@example.com",
      detail: "Subject: Hi",
      argsHash: "h1",
      status: "pending",
      createdAt: 1,
      expiresAt: 10_000,
      settledAt: null,
      displayedSeq: null,
    }
    const base = { botName: "Maya", availableBotNames: ["Maya"], pendingConsents: [consent] }

    expect(deterministicResolveConversation({ ...base, userMessage: "yes" }).pendingAction).toBe(
      "approve",
    )
    expect(
      deterministicResolveConversation({
        ...base,
        userMessage: "yes, but do not send it without asking me first",
      }).pendingAction,
    ).not.toBe("approve")

    expect(
      deterministicResolveConversation({
        botName: "Maya",
        availableBotNames: ["Maya"],
        pendingConsents: [],
        pendingRulePolicy: "You can always email my accountant",
        userMessage: "yes",
      }).pendingAction,
    ).toBe("approve")
  })
})
