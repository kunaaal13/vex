import { afterEach, describe, expect, mock, test } from "bun:test"

import type { StandingRuleDraft } from "@vex/core/protocol/permissions"
import { SecretRedactor } from "@vex/core/vault/redact"
import { threadMessages } from "@vex/server/chat/history-store"
import {
  openPendingConsents,
  openRuleProposals,
  saveRuleProposal,
} from "@vex/server/chat/permission-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import type { BotHost } from "./host"
import type { TurnTools } from "./types"

// `agents` ships Cloudflare-only entry points, and this test needs no Durable Object: the hub is
// replaced by the one call a rule acceptance makes.
const savedRules: string[] = []

await mock.module("agents", () => ({
  getAgentByName: async () => ({
    applyStandingRuleDraft: async (input: { draft: StandingRuleDraft }) => {
      savedRules.push(input.draft.policy)

      return { saved: { id: "sr-new" }, revoked: [], refused: null, note: "" }
    },
  }),
}))

const { append } = await import("./conversation/events")
const { resolveConversationalPermissions, showPermissionMessages } =
  await import("./permission-conversation")

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const PROPOSED_RULE: StandingRuleDraft = {
  action: "grant",
  effect: "allow",
  scope: "team",
  botName: null,
  policy: "Always allow saving skills",
  category: "publishing_or_sharing",
}

const THREAD_ID = 1
const TURN_ID = 1
const BOT_ID = 1

/**
 * A BotAgent whose only live parts are the chat log and the permission tables. The hub answers with
 * a saved rule so an acceptance that should not happen would show up as one.
 */
function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 100)

  startTurn(storage, threadId, 100)

  const host = {
    name: "u1:1",
    storage,
    env: { USER_HUB: {} },
    state: {
      // An empty redactor shows the request as written; a truthy timer keeps the inbox push away.
      redactions: new Map([
        [TURN_ID, { threadId: THREAD_ID, redactor: new SecretRedactor(), ids: new Map() }],
      ]),
      reasoning: new Map(),
      text: new Map(),
      running: new Map(),
      inboxTimer: {},
    },
    sql: () => [],
    broadcast: () => undefined,
    waitUntil: () => undefined,
  } as unknown as BotHost

  const turn: TurnTools = {
    threadId,
    turnId: TURN_ID,
    botId: BOT_ID,
    botName: "Maya",
    userId: "u1",
    defs: new Map(),
    skills: new Map(),
    skillsRead: null,
    hops: 0,
    background: false,
    calls: [],
    declined: new Set(),
    trustedPrompt: "",
    untrustedObservations: [],
    standingPermissions: [],
    policyUnavailable: false,
    legacyDenied: new Set(),
    legacyAllowed: [],
    denialsThisTurn: 0,
    runnerCanGuard: false,
    byokTypeSafeKey: null,
    reviewerLookupFailed: false,
    askedConsent: false,
    evalLock: Promise.resolve(),
    pendingReads: new Set(),
    turnRuleAllows: new Map(),
    // A foreground turn that resolved a reply carries its note, which is what makes the gate show
    // the request it has waiting at the end of the reply.
    permissionNote: "note",
    gateNote: null,
    gatewayCalls: new Map(),
    stop: new AbortController(),
    cli: null,
    lastActivity: 100,
    lastEventType: null,
    setupNote: "",
    preApproved: null,
    checkId: null,
    readOnly: false,
  }

  return { host, storage, turn, threadId }
}

function reply(host: BotHost, userMessage: string) {
  return resolveConversationalPermissions(host, {
    botId: BOT_ID,
    botName: "Maya",
    availableBotNames: [],
    threadId: THREAD_ID,
    turnId: TURN_ID + 1,
    userMessage,
    standingPermissions: [],
    signal: new AbortController().signal,
  })
}

describe("a reply that answers a permission request", () => {
  test("a yes to a later message that merely repeats the question saves nothing", async () => {
    savedRules.length = 0
    const { host, storage, turn } = setup()

    saveRuleProposal(storage, {
      threadId: THREAD_ID,
      turnId: TURN_ID,
      botId: BOT_ID,
      draft: PROPOSED_RULE,
    })
    showPermissionMessages(host, turn)

    const ask = threadMessages(storage, THREAD_ID).at(-1)

    expect(ask?.role).toBe("assistant")

    // A later reply that quotes the same question is not the ask the person answered.
    append(host, THREAD_ID, startTurn(storage, THREAD_ID, 200), {
      type: "text",
      delta: `As I asked above: ${ask?.text ?? ""}`,
    })

    const resolved = await reply(host, "yes")

    expect(savedRules).toEqual([])
    expect(resolved.approved).toEqual([])
    expect(openRuleProposals(storage, THREAD_ID).map((row) => row.status)).toEqual(["pending"])
    expect(resolved.note).toContain("could not be tied to a proposal")
  })

  test("a yes to the message that asked saves the rule", async () => {
    savedRules.length = 0
    const { host, storage, turn } = setup()

    saveRuleProposal(storage, {
      threadId: THREAD_ID,
      turnId: TURN_ID,
      botId: BOT_ID,
      draft: PROPOSED_RULE,
    })
    showPermissionMessages(host, turn)

    const resolved = await reply(host, "yes")

    expect(savedRules).toEqual([PROPOSED_RULE.policy])
    expect(resolved.gateNote).toBe("Permission rule saved.")
    expect(openRuleProposals(storage, THREAD_ID)).toEqual([])
  })

  test("a bare answer that cannot be tied says in the chat what is still waiting", async () => {
    const { host, storage, turn } = setup()

    saveRuleProposal(storage, {
      threadId: THREAD_ID,
      turnId: TURN_ID,
      botId: BOT_ID,
      draft: PROPOSED_RULE,
    })
    showPermissionMessages(host, turn)

    // The chat moved on to another reply, so a bare "yes" to it is not the answer to this ask.
    append(host, THREAD_ID, startTurn(storage, THREAD_ID, 200), {
      type: "text",
      delta: "Done — anything else?",
    })

    const resolved = await reply(host, "yes")

    expect(openRuleProposals(storage, THREAD_ID).length).toBe(1)
    expect(openPendingConsents(storage, THREAD_ID)).toEqual([])
    // The person answered and nothing happened: the chat has to say so, not only the model.
    expect(resolved.gateNote).toContain("did not approve anything")
    expect(resolved.gateNote).toContain(PROPOSED_RULE.policy)
  })

  test("a bare answer with nothing waiting is ordinary conversation, so the chat adds nothing", async () => {
    const { host } = setup()

    const answered = await reply(host, "yes")
    const declined = await reply(host, "no thanks")

    expect(answered.approved).toEqual([])
    expect(answered.gateNote).toBeNull()
    expect(declined.gateNote).toBeNull()
  })
})
