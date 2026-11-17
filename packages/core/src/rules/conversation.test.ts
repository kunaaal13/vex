import { describe, expect, it } from "bun:test"

import type { PendingConsent } from "@vex/core/protocol/permissions"

import {
  conversationalCommit,
  deterministicResolveConversation,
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
  it("lets a reply commit one waiting thing and nothing when two are open", () => {
    expect(
      conversationalCommit({ pendingAction: "approve", openConsents: 1, openProposals: 0 }),
    ).toBe("consent")
    expect(
      conversationalCommit({ pendingAction: "approve", openConsents: 0, openProposals: 1 }),
    ).toBe("rule")
    expect(
      conversationalCommit({ pendingAction: "approve", openConsents: 2, openProposals: 0 }),
    ).toBe("ask")
    expect(
      conversationalCommit({ pendingAction: "approve", openConsents: 1, openProposals: 1 }),
    ).toBe("ask")
    expect(
      conversationalCommit({ pendingAction: "reject", openConsents: 1, openProposals: 0 }),
    ).toBe("none")
    expect(
      conversationalCommit({ pendingAction: "approve", openConsents: 0, openProposals: 0 }),
    ).toBe("none")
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
