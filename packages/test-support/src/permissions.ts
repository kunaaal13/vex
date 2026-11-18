import type {
  ActionCategory,
  PendingConsent,
  StandingPermission,
} from "@vex/core/protocol/permissions"

/** One ask as the chat displayed it: matched to its proposal by `argsHash` and settled once. */
export function pendingConsent(overrides: Partial<PendingConsent> = {}): PendingConsent {
  return {
    id: "pc-1",
    threadId: 1,
    turnId: 1,
    toolName: "gmail__send_email",
    actionClass: "mcp:gmail",
    category: "external_communication",
    summary: "Send email to alice@example.com",
    detail: "Subject: Hi",
    argsHash: "hash-1",
    status: "pending",
    createdAt: 1_000,
    expiresAt: 61_000,
    settledAt: null,
    displayedSeq: null,
    ...overrides,
  }
}

/** One saved standing permission: a glob or a target the server can check an allow against. */
export function standingRule(overrides: Partial<StandingPermission> = {}): StandingPermission {
  return {
    id: "sr-1",
    scope: "team",
    botId: null,
    effect: "allow",
    policy: "Always allow sending routine email",
    category: "external_communication",
    toolPattern: null,
    targetGlob: null,
    source: "settings",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

/** A proposal as `savePendingConsent` takes it: before it has an id, a status or a deadline. */
export type ProposedConsent = {
  threadId: number
  turnId: number
  toolName: string
  actionClass: string
  category: ActionCategory
  summary: string
  detail: string
  argsHash: string
  argsJson: string
  now?: number
  ttlMs?: number
}

export function proposedConsent(overrides: Partial<ProposedConsent> = {}): ProposedConsent {
  return {
    threadId: 1,
    turnId: 1,
    toolName: "gmail__send_email",
    actionClass: "mcp:gmail",
    category: "external_communication",
    summary: "Send email to alice@example.com",
    detail: "Subject: Hi",
    argsHash: "hash-1",
    argsJson: "{}",
    now: 1_000,
    ...overrides,
  }
}
