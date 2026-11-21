import { afterEach, describe, expect, test } from "bun:test"

import type { AddStandingPermissionInput } from "@vex/core/protocol/permissions"
import { standingRuleCovers } from "@vex/core/protocol/permissions"
import type { ToolDef } from "@vex/core/tools/schema"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { proposedConsent } from "@vex/test-support/permissions"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  consumePendingConsent,
  expireStaleConsents,
  legacyBlockedActionClasses,
  MAX_AUDITS_KEPT,
  openPendingConsents,
  openRuleProposals,
  pendingConsentsOf,
  recentPermissionAudits,
  recordDisplayedAsk,
  recordPermissionAudit,
  savePendingConsent,
  saveRuleProposal,
  SETTLED_ASK_RETENTION_MS,
  settlePendingConsentsWithArgs,
  settleRuleProposal,
} from "./consent-store"
import {
  deleteStandingPermission,
  revokeMatchingStandingAllow,
  saveStandingPermission,
  standingPermissionsOf,
  updateStandingPermission,
} from "./standing-permission-store"
import { createThread } from "./thread-store"

const GMAIL_SEND: ToolDef = {
  name: "gmail__send_email",
  description: "Send an email",
  inputSchema: {},
  effect: "write",
  actionClass: "mcp:gmail",
  origin: { kind: "mcp", serverId: "gmail", toolName: "send_email" },
}

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setupUserHub() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)
  storage.sql.exec(
    `INSERT INTO bots (id, name, role, engine_id, model, avatar, created_at)
       VALUES (1, 'Maya', 'Assistant', 'workers-ai', 'llama', 'orb', 100)`,
  )
  storage.sql.exec(
    `INSERT INTO bots (id, name, role, engine_id, model, avatar, created_at)
       VALUES (2, 'Sam', 'Researcher', 'workers-ai', 'llama', 'orb', 100)`,
  )

  return storage
}

function setupBotAgent() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const threadId = createThread(storage, 100)

  return { storage, threadId }
}

describe("standing_permissions store", () => {
  test("creates, filters by team + bot, updates, revokes, and deletes rules", () => {
    const storage = setupUserHub()
    const teamRule = saveStandingPermission(
      storage,
      {
        scope: "team",
        botId: null,
        effect: "allow",
        policy: "Always allow sending email to bob@example.com",
        source: "conversation",
      },
      1000,
    )
    const botRule = saveStandingPermission(
      storage,
      {
        scope: "bot",
        botId: 2,
        effect: "deny",
        policy: "Never delete files without asking",
        source: "settings",
      },
      2000,
    )

    expect(standingPermissionsOf(storage).length).toBe(2)
    expect(standingPermissionsOf(storage, 1).map((rule) => rule.id)).toEqual([teamRule.id])
    expect(standingPermissionsOf(storage, 2).map((rule) => rule.id)).toEqual([
      botRule.id,
      teamRule.id,
    ])

    const updated = updateStandingPermission(storage, { id: botRule.id, enabled: false }, 3000)

    expect(updated?.enabled).toBe(false)

    const revoked = revokeMatchingStandingAllow(storage, {
      botId: 1,
      category: "external_communication",
      now: 4000,
    })

    expect(revoked.length).toBe(1)
    expect(revoked[0]?.enabled).toBe(false)
    expect(deleteStandingPermission(storage, teamRule.id)).toBe(true)
    expect(standingPermissionsOf(storage).length).toBe(1)
  })
})

describe("binding a rule", () => {
  test("a matcher handed in by the caller is refused, never stored, and null is still accepted", () => {
    const storage = setupUserHub()

    expect(() =>
      saveStandingPermission(
        storage,
        {
          scope: "team",
          botId: null,
          effect: "allow",
          policy: "Always allow saving skills",
          // A caller from before binding existed, handing the gate the wildcard it must never hold.
          toolPattern: "*",
          source: "settings",
        } as unknown as AddStandingPermissionInput,
        1000,
      ),
    ).toThrow(/takes no tool pattern or target/)
    expect(standingPermissionsOf(storage)).toEqual([])

    // A client written before the field was refused sends null, and that still saves the words.
    const saved = saveStandingPermission(
      storage,
      {
        scope: "team",
        botId: null,
        effect: "allow",
        policy: "Always allow saving skills",
        toolPattern: null,
        source: "settings",
      } as unknown as AddStandingPermissionInput,
      2000,
    )

    expect(saved.toolPattern).toBe("skill_save")
    expect(saved.bound).toBe(true)
  })

  test("a rule a bot's own tool names is reworded only with that bot's tools, and refused without", () => {
    const storage = setupUserHub()
    const rule = saveStandingPermission(
      storage,
      {
        scope: "bot",
        botId: 2,
        effect: "allow",
        policy: "Always allow fetching web pages",
        source: "settings",
      },
      1000,
    )
    const reworded = { id: rule.id, policy: "Always allow gmail send email" }

    expect(() => updateStandingPermission(storage, reworded, 2000)).toThrow(/did not save it/)

    const updated = updateStandingPermission(storage, reworded, 3000, [GMAIL_SEND])

    expect(updated?.toolPattern).toBe("gmail__send_email")
    expect(updated?.bound).toBe(true)
  })

  test("turning a rule off keeps the matcher it was bound to", () => {
    const storage = setupUserHub()
    const rule = saveStandingPermission(
      storage,
      {
        scope: "team",
        botId: null,
        effect: "deny",
        policy: "Never email alice@example.com",
        source: "settings",
      },
      1000,
    )
    const off = updateStandingPermission(storage, { id: rule.id, enabled: false }, 2000)

    expect(off).toMatchObject({ enabled: false, targetGlobs: ["alice@example.com"], bound: true })
  })

  test("a revocation by tool name turns off a rule whose pattern covers it", () => {
    const storage = setupUserHub()

    // Written before binding existed: its pattern is a wildcard no current save can produce.
    storage.sql.exec(
      `INSERT INTO standing_permissions (id, scope, bot_id, effect, policy, category, tool_pattern,
        target_glob, source, enabled, bound, created_at, updated_at)
       VALUES ('legacy-gmail', 'team', NULL, 'allow', 'Always allow gmail',
        'external_communication', 'gmail__*', NULL, 'settings', 1, 0, 100, 100)`,
    )

    const revoked = revokeMatchingStandingAllow(storage, {
      botId: 1,
      category: "external_communication",
      toolPattern: "gmail__send_email",
      now: 2000,
    })

    expect(revoked.map((rule) => rule.id)).toEqual(["legacy-gmail"])
  })
})

/** Where the first BotAgent migration containing `needle` sits in the ledger. */
const migrationIndex = (needle: string) =>
  BOT_AGENT_MIGRATIONS.findIndex((entry) => entry.includes(needle))

describe("migration ledger", () => {
  /** The entries this branch adds; an object that predates them has applied the rest. */
  const ADDED_ENTRIES = 6

  test("an object that already applied the earlier entries upgrades without losing rows", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)

    // The state an existing Durable Object is in: every entry but the newest ones, with data.
    applyMigrations(storage, BOT_AGENT_MIGRATIONS.slice(0, -ADDED_ENTRIES))

    const threadId = createThread(storage, 100)

    // Written with raw SQL, the way the older code wrote it: the row predates the columns these
    // entries add, which is exactly what the upgrade has to cope with.
    storage.sql.exec(
      `INSERT INTO pending_consents (
        id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
        args_hash, args_json, status, created_at, expires_at, settled_at
      ) VALUES ('pc-before-upgrade', ?, 1, 'gmail__send_email', 'mcp:gmail',
        'external_communication', 'Send email to alice@example.com', 'Subject: Hi',
        'hash-before-upgrade', '{}', 'pending', 100, 900, NULL)`,
      threadId,
    )

    // Starting up again, which is where a shifted version index used to fail.
    expect(() => applyMigrations(storage, BOT_AGENT_MIGRATIONS)).not.toThrow()

    expect(pendingConsentsOf(storage, threadId, 200).length).toBe(1)

    storage.sql.exec(
      "INSERT INTO permission_audits (id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, created_at) VALUES ('a1', ?, 1, 'gmail__send_email', 'external_communication', 'Send email', 'allow', 'Why', 'consent', 100)",
      threadId,
    )

    expect(recentPermissionAudits(storage, { threadId })[0]?.basis).toBe(null)
    expect(openRuleProposals(storage, threadId, 300)).toEqual([])
  })

  test("the entries that add permission objects keep their positions", () => {
    // A Ledger entry is its position, so an object that already applied the rest re-runs only
    // these: a new entry goes on the end, and nothing is ever inserted above them.
    expect([
      migrationIndex("ADD COLUMN basis"),
      migrationIndex("pending_rule_proposals"),
      migrationIndex("ADD COLUMN displayed_seq"),
    ]).toEqual([84, 85, 88])
  })
})

describe("the message that displayed an ask", () => {
  test("is recorded once, and a later message never takes it over", () => {
    const { storage, threadId } = setupBotAgent()

    savePendingConsent(
      storage,
      proposedConsent({ threadId, turnId: 4, argsHash: "hash-shown", now: 100 }),
    )

    recordDisplayedAsk(storage, { threadId, turnId: 4, seq: 40 })
    recordDisplayedAsk(storage, { threadId, turnId: 4, seq: 41 })

    expect(openPendingConsents(storage, threadId, 200).map((row) => row.displayedSeq)).toEqual([40])

    // The same ask proposed again is a new display: it has no message until one shows it.
    savePendingConsent(
      storage,
      proposedConsent({ threadId, turnId: 9, argsHash: "hash-shown", now: 120 }),
    )

    expect(openPendingConsents(storage, threadId, 200).map((row) => row.displayedSeq)).toEqual([
      null,
    ])
  })
})

describe("pending rule proposals", () => {
  test("a newer proposal replaces the older one, and acceptance settles exactly once", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 5_000
    const draft = {
      action: "grant" as const,
      effect: "allow" as const,
      scope: "team" as const,
      botName: null,
      policy: "You can always email my accountant",
      category: "external_communication" as const,
    }

    const first = saveRuleProposal(storage, {
      threadId,
      turnId: 1,
      botId: 1,
      draft,
      now,
      ttlMs: 1_000,
    })

    expect(openRuleProposals(storage, threadId, now + 10).length).toBe(1)

    const second = saveRuleProposal(storage, {
      threadId,
      turnId: 2,
      botId: 1,
      draft,
      now: now + 20,
      ttlMs: 1_000,
    })
    const open = openRuleProposals(storage, threadId, now + 30)

    expect(open.map((row) => row.id)).toEqual([second.id])
    expect(settleRuleProposal(storage, { id: first.id, status: "accepted", now: now + 40 })).toBe(
      false,
    )
    expect(settleRuleProposal(storage, { id: second.id, status: "accepted", now: now + 40 })).toBe(
      true,
    )
    expect(settleRuleProposal(storage, { id: second.id, status: "accepted", now: now + 50 })).toBe(
      false,
    )
    expect(openRuleProposals(storage, threadId, now + 60).length).toBe(0)
  })

  test("a proposal nobody accepted expires instead of waiting forever", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 7_000

    saveRuleProposal(storage, {
      threadId,
      turnId: 1,
      botId: 1,
      now,
      ttlMs: 100,
      draft: {
        action: "grant",
        effect: "allow",
        scope: "bot",
        botName: "Maya",
        policy: "You can always post to the team channel",
        category: "external_communication",
      },
    })

    expect(openRuleProposals(storage, threadId, now + 50).length).toBe(1)
    expect(openRuleProposals(storage, threadId, now + 200).length).toBe(0)
  })
})

describe("legacy per-class rules", () => {
  test("reads only the blocked action classes, so old Never rules keep blocking", () => {
    const { storage } = setupBotAgent()

    storage.sql.exec(
      "INSERT INTO rules (action_class, mode, updated_at) VALUES ('mcp:gmail', 'block', 100)",
    )
    storage.sql.exec(
      "INSERT INTO rules (action_class, mode, updated_at) VALUES ('memory', 'allow', 100)",
    )

    expect([...legacyBlockedActionClasses(storage)]).toEqual(["mcp:gmail"])
  })
})

describe("pending_consents and permission_audits stores", () => {
  test("tracks proposal-bound lifecycle, expiry, consumption, and audits", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 10_000
    const saved = savePendingConsent(
      storage,
      proposedConsent({
        threadId,
        turnId: 1,
        argsHash: "hash-abc",
        argsJson: '{"to":"alice@example.com"}',
        now,
        ttlMs: 5000,
      }),
    )

    // Deduplicates identical pending proposal on retry
    const deduped = savePendingConsent(
      storage,
      proposedConsent({
        threadId,
        turnId: 2,
        argsHash: "hash-abc",
        argsJson: '{"to":"alice@example.com"}',
        now: now + 100,
        ttlMs: 5000,
      }),
    )

    expect(deduped.id).toBe(saved.id)
    expect(openPendingConsents(storage, threadId, now + 200).length).toBe(1)

    const approved = settlePendingConsentsWithArgs(storage, {
      threadId,
      status: "approved",
      now: now + 300,
    })

    expect(approved.length).toBe(1)
    expect(openPendingConsents(storage, threadId, now + 400).length).toBe(0)
    expect(pendingConsentsOf(storage, threadId, now + 400)[0]?.status).toBe("approved")

    consumePendingConsent(storage, saved.id, now + 500)
    expect(pendingConsentsOf(storage, threadId, now + 600).length).toBe(0)

    savePendingConsent(
      storage,
      proposedConsent({
        threadId,
        turnId: 3,
        toolName: "slack__post",
        actionClass: "mcp:slack",
        summary: "Post message to Slack",
        detail: "#general",
        argsHash: "hash-def",
        now,
        ttlMs: 100,
      }),
    )
    expect(expireStaleConsents(storage, now + 200)).toBe(1)

    recordPermissionAudit(storage, {
      threadId,
      turnId: 3,
      toolName: "gmail__send_email",
      category: "external_communication",
      summary: "Send email to alice@example.com",
      verdict: "allow",
      reason: "Confirmed by user",
      reviewer: "consent",
      basis: { kind: "standing-rule", ruleId: "sr-1", policy: "Always email alice" },
      createdAt: now + 700,
    })
    const audits = recentPermissionAudits(storage, { threadId })

    expect(audits.length).toBe(1)
    expect(audits[0]?.verdict).toBe("allow")
    expect(audits[0]?.basis).toEqual({
      kind: "standing-rule",
      ruleId: "sr-1",
      policy: "Always email alice",
    })
  })

  test("a claim on an expired approval loses, so a stale grant cannot run", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 10_000

    const consent = savePendingConsent(
      storage,
      proposedConsent({ threadId, turnId: 2, argsHash: "hash-abc", now, ttlMs: 1_000 }),
    )

    settlePendingConsentsWithArgs(storage, { threadId, status: "approved", now: now + 100 })

    expect(consumePendingConsent(storage, consent.id, now + 2_000)).toBe(false)
    expect(consumePendingConsent(storage, consent.id, now + 200)).toBe(true)
    expect(consumePendingConsent(storage, consent.id, now + 200)).toBe(false)
  })

  test("approves only the named consent instead of every open proposal", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 1_000_000

    for (const [toolName, hash] of [
      ["gmail__send_email", "hash-one"],
      ["slack__post", "hash-two"],
    ]) {
      savePendingConsent(
        storage,
        proposedConsent({
          threadId,
          turnId: 2,
          toolName: toolName ?? "",
          actionClass: "mcp:any",
          summary: `Run ${toolName}`,
          detail: "",
          argsHash: hash ?? "",
          now,
        }),
      )
    }

    const [newest] = openPendingConsents(storage, threadId, now)
    const approved = settlePendingConsentsWithArgs(storage, {
      threadId,
      status: "approved",
      consentId: newest?.id ?? "",
      now: now + 100,
    })

    expect(approved.length).toBe(1)
    expect(approved[0]?.consent.id).toBe(newest?.id)
    expect(openPendingConsents(storage, threadId, now + 200).length).toBe(1)
  })

  test("compiles a plain-English Never rule into a category and target", () => {
    const storage = setupUserHub()
    const saved = saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "deny",
      policy: "Never email alice@example.com",
      source: "settings",
    })

    expect(saved.category).toBe("external_communication")
    expect(saved.targetGlobs).toEqual(["alice@example.com"])
    expect(
      saveStandingPermission(storage, {
        scope: "team",
        botId: null,
        effect: "deny",
        policy: "Never delete files",
        source: "settings",
      }).category,
    ).toBe("destructive_or_irreversible")
  })

  test("toggling a rule keeps the matcher it was compiled from", () => {
    const storage = setupUserHub()
    const saved = saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "deny",
      policy: "Never email alice@example.com",
      source: "settings",
    })

    const off = updateStandingPermission(storage, { id: saved.id, enabled: false })

    expect(off?.enabled).toBe(false)
    expect(off?.targetGlobs).toEqual(["alice@example.com"])

    const on = updateStandingPermission(storage, { id: saved.id, enabled: true })

    expect(on?.targetGlobs).toEqual(["alice@example.com"])
  })

  test("editing a policy drops a target it no longer mentions", () => {
    const storage = setupUserHub()
    const saved = saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "deny",
      policy: "Never email alice@example.com",
      source: "settings",
    })

    expect(saved.targetGlobs).toEqual(["alice@example.com"])

    const edited = updateStandingPermission(storage, {
      id: saved.id,
      policy: "Never email anyone about the launch",
    })

    expect(edited?.targetGlobs ?? []).toEqual([])
  })

  test("a rule naming several targets stores every one and reads them all back", () => {
    const storage = setupUserHub()
    const saved = saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "deny",
      policy: "Never send anything to alice@a.com, bob@b.com or carol@c.com",
      source: "settings",
    })

    expect(saved.targetGlobs).toEqual(["alice@a.com", "bob@b.com", "carol@c.com"])

    const [row] = storage.sql
      .exec("SELECT target_glob, target_globs FROM standing_permissions WHERE id = ?", saved.id)
      .toArray()
    const rawGlobs = row?.target_globs

    // Every target is in the stored list; the older single-target column mirrors the first.
    expect(row?.target_glob).toBe("alice@a.com")
    expect(typeof rawGlobs).toBe("string")
    expect(JSON.parse(typeof rawGlobs === "string" ? rawGlobs : "[]")).toEqual([
      "alice@a.com",
      "bob@b.com",
      "carol@c.com",
    ])
    expect(standingPermissionsOf(storage)[0]?.targetGlobs).toEqual([
      "alice@a.com",
      "bob@b.com",
      "carol@c.com",
    ])

    const enabled = standingPermissionsOf(storage)[0]

    // A call to the second or third address is covered, and one to nobody named is not.
    for (const to of ["bob@b.com", "carol@c.com"]) {
      expect(
        enabled &&
          standingRuleCovers(
            enabled,
            "gmail__send_email",
            { to },
            "external_communication",
            "deny",
          ),
      ).toBe(true)
    }

    expect(
      enabled &&
        standingRuleCovers(
          enabled,
          "gmail__send_email",
          { to: "dave@d.com" },
          "external_communication",
          "deny",
        ),
    ).toBe(false)
  })
})

describe("the targets column", () => {
  test("a rule saved before the list existed still guards its one target after the upgrade", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)

    // The state an existing UserHub is in: every entry but the newest one, with a rule in it.
    applyMigrations(storage, USER_HUB_MIGRATIONS.slice(0, -1))
    storage.sql.exec(
      `INSERT INTO standing_permissions (id, scope, bot_id, effect, policy, category, tool_pattern,
        target_glob, source, enabled, bound, created_at, updated_at)
       VALUES ('legacy-target', 'team', NULL, 'deny', 'Never email alice@example.com',
        'external_communication', NULL, 'alice@example.com', 'settings', 1, 1, 100, 100)`,
    )

    expect(() => applyMigrations(storage, USER_HUB_MIGRATIONS)).not.toThrow()

    const [rule] = standingPermissionsOf(storage)

    expect(rule?.targetGlobs).toEqual(["alice@example.com"])
    expect(
      rule &&
        standingRuleCovers(
          rule,
          "gmail__send_email",
          { to: "alice@example.com" },
          "external_communication",
          "deny",
        ),
    ).toBe(true)
  })

  test("a target too long for the read schema is refused instead of hiding every rule", () => {
    const storage = setupUserHub()
    const deep = Array.from({ length: 60 }, (_, index) => `d${index}`).join("/")

    expect(() =>
      saveStandingPermission(storage, {
        scope: "team",
        botId: null,
        effect: "allow",
        policy: `Always allow saving files in ~/${deep}/file.md`,
        source: "settings",
      }),
    ).toThrow("too long")

    expect(standingPermissionsOf(storage)).toEqual([])
  })

  test("a revocation naming a target keeps the targets a rule also guarded", () => {
    const storage = setupUserHub()
    const saved = saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "allow",
      policy: "Always allow emailing alice@a.com or bob@b.com",
      source: "settings",
    })

    const revoked = revokeMatchingStandingAllow(storage, {
      botId: 1,
      category: "external_communication",
      targetGlobs: ["bob@b.com"],
    })
    const [rule] = standingPermissionsOf(storage)

    expect(revoked.map((entry) => entry.id)).toEqual([saved.id])
    expect(rule?.enabled).toBe(true)
    expect(rule?.targetGlobs).toEqual(["alice@a.com"])
    expect(
      rule &&
        standingRuleCovers(
          rule,
          "gmail__send_email",
          { to: "bob@b.com" },
          "external_communication",
          "allow",
        ),
    ).toBe(false)
    expect(
      rule &&
        standingRuleCovers(
          rule,
          "gmail__send_email",
          { to: "alice@a.com" },
          "external_communication",
          "allow",
        ),
    ).toBe(true)
  })

  test("a revocation naming the last target a rule guarded turns the rule off", () => {
    const storage = setupUserHub()

    saveStandingPermission(storage, {
      scope: "team",
      botId: null,
      effect: "allow",
      policy: "Always allow emailing alice@a.com or bob@b.com",
      source: "settings",
    })

    revokeMatchingStandingAllow(storage, {
      botId: 1,
      category: "external_communication",
      targetGlobs: ["bob@b.com"],
    })
    revokeMatchingStandingAllow(storage, {
      botId: 1,
      category: "external_communication",
      targetGlobs: ["alice@a.com"],
    })

    expect(standingPermissionsOf(storage)[0]?.enabled).toBe(false)
  })
})

describe("keeping the permission tables small", () => {
  test("a settled consent loses its arguments, and a month later the row itself", () => {
    const { storage, threadId } = setupBotAgent()
    const now = 10_000
    const consent = savePendingConsent(
      storage,
      proposedConsent({ threadId, turnId: 1, argsHash: "h1", argsJson: '{"to":"a"}', now }),
    )

    settlePendingConsentsWithArgs(storage, { threadId, status: "rejected", now: now + 1 })

    const args = () =>
      storage.sql.exec("SELECT args_json FROM pending_consents WHERE id = ?", consent.id).toArray()

    expect(args()).toEqual([{ args_json: "null" }])

    savePendingConsent(
      storage,
      proposedConsent({
        threadId,
        turnId: 2,
        argsHash: "h2",
        argsJson: "{}",
        now: now + SETTLED_ASK_RETENTION_MS + 2,
      }),
    )

    expect(args()).toEqual([])
  })

  test("audits are capped per bot and expire after their retention", () => {
    const { storage, threadId } = setupBotAgent()
    const audit = (createdAt: number) =>
      recordPermissionAudit(storage, {
        threadId,
        turnId: 1,
        toolName: "web_fetch",
        category: "external_communication",
        summary: "Fetch",
        verdict: "hard_block",
        reason: "No",
        reviewer: "invariant",
        createdAt,
      })

    for (let at = 1; at <= MAX_AUDITS_KEPT + 5; at++) audit(at)

    const count = () =>
      storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM permission_audits").one().n

    expect(count()).toBe(MAX_AUDITS_KEPT)

    audit(10 ** 12)

    expect(count()).toBe(1)
  })

  test("a row this version cannot read is left out instead of failing the list", () => {
    const { storage, threadId } = setupBotAgent()

    recordPermissionAudit(storage, {
      threadId,
      turnId: 1,
      toolName: "web_fetch",
      category: "external_communication",
      summary: "Fetch",
      verdict: "hard_block",
      reason: "No",
      reviewer: "invariant",
      createdAt: 5,
    })
    storage.sql.exec(
      `INSERT INTO permission_audits (id, thread_id, turn_id, tool_name, category, summary, verdict,
        reason, reviewer, basis, created_at)
        VALUES ('bad', ?, 1, 'x', 'not-a-category', 's', 'allow', 'r', 'invariant', '{', 6)`,
      threadId,
    )

    expect(recentPermissionAudits(storage, { threadId }).map((row) => row.toolName)).toEqual([
      "web_fetch",
    ])
  })
})
