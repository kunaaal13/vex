import {
  AddStandingPermissionInput,
  type ActionCategory,
  globMatchesText,
  type StandingPermission,
  UpdateStandingPermissionInput,
} from "@vex/core/protocol/permissions"
import { bindStandingRule } from "@vex/core/rules/bind"
import { RULE_TOOLS } from "@vex/core/tools/builtin-catalog"
import type { ToolDef } from "@vex/core/tools/schema"
import {
  StandingPermissionRow,
  targetGlobsOf,
  toStandingPermission,
} from "@vex/server/database/user-hub"

/**
 * The UserHub's standing permission rules (`standing_permissions`). Rows are parsed strictly: a
 * rule this version cannot read fails the whole read, so a bot's turn refuses state changes
 * instead of running without a deny rule it could not see.
 */

/** The first target a rule names, kept in `target_glob` for readers written before the list. */
function firstTarget(targets: readonly string[]): string | null {
  return targets[0] ?? null
}

/** The JSON array a row carries, or null when the rule names no target. */
function storedTargets(targets: readonly string[]): string | null {
  return targets.length === 0 ? null : JSON.stringify(targets)
}

/** Lists standing permissions in UserHub (all rules, or team + one bot when `botId` is passed). */
export function standingPermissionsOf(
  storage: DurableObjectStorage,
  botId?: number,
): StandingPermission[] {
  const rows =
    botId === undefined
      ? storage.sql
          .exec(
            `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
               FROM standing_permissions
               ORDER BY CASE WHEN scope = 'team' THEN 0 ELSE 1 END, updated_at DESC`,
          )
          .toArray()
      : storage.sql
          .exec(
            `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
               FROM standing_permissions
               WHERE scope = 'team' OR bot_id = ?
               ORDER BY CASE WHEN effect = 'deny' THEN 0 ELSE 1 END, updated_at DESC`,
            botId,
          )
          .toArray()

  return rows.map((row) => toStandingPermission(StandingPermissionRow.parse(row)))
}

/**
 * Saves a rule only once its words are bound to something the gate can check: the tool they name,
 * a target they name, or (for a Never) the category they are about. Throws in the person's words
 * when nothing in `opts.tools` matches, because a rule the gate cannot match must not exist.
 */
export function saveStandingPermission(
  storage: DurableObjectStorage,
  rawInput: AddStandingPermissionInput,
  now = Date.now(),
  tools: readonly ToolDef[] = RULE_TOOLS,
): StandingPermission {
  const input = AddStandingPermissionInput.parse(rawInput)
  const binding = bindStandingRule(input.policy, { effect: input.effect, tools })

  if (!binding.ok) throw new Error(binding.reason)

  const id = crypto.randomUUID()
  const { toolPattern, targetGlobs, category } = binding

  storage.sql.exec(
    `INSERT INTO standing_permissions (
      id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs, source,
      enabled, bound, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    id,
    input.scope,
    input.botId,
    input.effect,
    input.policy,
    category,
    toolPattern,
    firstTarget(targetGlobs),
    storedTargets(targetGlobs),
    input.source,
    now,
    now,
  )

  return {
    id,
    scope: input.scope,
    botId: input.botId,
    effect: input.effect,
    policy: input.policy,
    category,
    toolPattern,
    targetGlobs: [...targetGlobs],
    source: input.source,
    enabled: true,
    bound: true,
    createdAt: now,
    updatedAt: now,
  }
}

/** Updates an existing standing permission's enabled toggle, wording, or effect. */
export function updateStandingPermission(
  storage: DurableObjectStorage,
  rawInput: UpdateStandingPermissionInput,
  now = Date.now(),
  tools: readonly ToolDef[] = RULE_TOOLS,
): StandingPermission | null {
  const input = UpdateStandingPermissionInput.parse(rawInput)
  const [existingRaw] = storage.sql
    .exec(
      `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
         FROM standing_permissions WHERE id = ?`,
      input.id,
    )
    .toArray()

  if (!existingRaw) return null

  const current = StandingPermissionRow.parse(existingRaw)
  const nextEnabled = input.enabled === undefined ? current.enabled : input.enabled ? 1 : 0
  const nextPolicy = input.policy ?? current.policy
  const nextEffect = input.effect ?? current.effect
  // Reworded rules are bound again from their new words, and refused when the new words bind to
  // nothing: a rule the gate cannot match must never exist, however it was edited.
  const effectChanged = nextEffect !== current.effect
  const needsBinding = input.policy !== undefined || effectChanged
  const rebound = needsBinding ? bindStandingRule(nextPolicy, { effect: nextEffect, tools }) : null

  if (rebound && !rebound.ok) throw new Error(rebound.reason)

  const currentTargets = targetGlobsOf(current)

  if (
    effectChanged &&
    input.policy === undefined &&
    rebound?.ok &&
    (rebound.toolPattern !== current.tool_pattern ||
      rebound.category !== current.category ||
      rebound.targetGlobs.length !== currentTargets.length ||
      rebound.targetGlobs.some((target) => !currentTargets.includes(target)))
  ) {
    throw new Error("Enter the rule again to change what it allows or blocks.")
  }

  const nextCategory = rebound?.ok ? rebound.category : current.category
  const nextToolPattern = rebound?.ok ? rebound.toolPattern : current.tool_pattern
  const nextTargetGlobs = rebound?.ok ? rebound.targetGlobs : currentTargets
  const nextBound = rebound?.ok ? 1 : current.bound

  storage.sql.exec(
    `UPDATE standing_permissions
       SET enabled = ?, policy = ?, effect = ?, category = ?, tool_pattern = ?, target_glob = ?,
           target_globs = ?, bound = ?, updated_at = ?
       WHERE id = ?`,
    nextEnabled,
    nextPolicy,
    nextEffect,
    nextCategory,
    nextToolPattern,
    firstTarget(nextTargetGlobs),
    storedTargets(nextTargetGlobs),
    nextBound,
    now,
    input.id,
  )

  return toStandingPermission({
    ...current,
    enabled: nextEnabled,
    policy: nextPolicy,
    effect: nextEffect,
    category: nextCategory,
    tool_pattern: nextToolPattern,
    target_glob: firstTarget(nextTargetGlobs),
    target_globs: storedTargets(nextTargetGlobs),
    bound: nextBound,
    updated_at: now,
  })
}

/** Deletes a standing permission row by id, returning true when a row was removed. */
export function deleteStandingPermission(storage: DurableObjectStorage, id: string): boolean {
  const cursor = storage.sql.exec("DELETE FROM standing_permissions WHERE id = ?", id)

  return cursor.rowsWritten > 0
}

/** What a revocation does to one rule: turns all of it off, or takes named targets out of it. */
type RevokeOutcome = { kind: "off" } | { kind: "narrowed"; globs: string[] }

/** What a revocation names: one tool, some targets, or, naming neither, a category. */
interface RevokeQuery {
  category: ActionCategory
  toolPattern?: string | null | undefined
  targetGlobs?: readonly string[] | undefined
}

/**
 * Turns off the enabled allow rules a revocation names: the rules about one tool, the targets it
 * names inside the rules about them, or, when the words name neither, the rules about that category.
 * A rule that guarded several targets keeps the ones the person did not mention.
 */
export function revokeMatchingStandingAllow(
  storage: DurableObjectStorage,
  opts: RevokeQuery & { botId: number; now?: number | undefined },
): StandingPermission[] {
  const now = opts.now ?? Date.now()
  const rows = storage.sql
    .exec(
      `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
         FROM standing_permissions
         WHERE enabled = 1 AND effect = 'allow' AND (scope = 'team' OR bot_id = ?)`,
      opts.botId,
    )
    .toArray()

  const revoked: StandingPermission[] = []

  for (const raw of rows) {
    const row = StandingPermissionRow.parse(raw)

    const outcome = revokeOutcome(row, opts)

    if (outcome === null) continue

    const kept = outcome.kind === "narrowed" ? outcome.globs : targetGlobsOf(row)
    const enabled = outcome.kind === "narrowed" ? 1 : 0

    storage.sql.exec(
      `UPDATE standing_permissions
         SET enabled = ?, target_glob = ?, target_globs = ?, updated_at = ?
       WHERE id = ?`,
      enabled,
      firstTarget(kept),
      storedTargets(kept),
      now,
      row.id,
    )
    revoked.push(
      toStandingPermission({
        ...row,
        enabled,
        target_glob: firstTarget(kept),
        target_globs: storedTargets(kept),
        updated_at: now,
      }),
    )
  }

  return revoked
}

/** What the revocation's words name in this rule, or null when the rule is not what was revoked. */
function revokeOutcome(row: StandingPermissionRow, opts: RevokeQuery): RevokeOutcome | null {
  const globs = opts.targetGlobs ?? []

  if (opts.toolPattern) {
    const aboutTool =
      Boolean(row.tool_pattern) && globMatchesText(row.tool_pattern ?? "", opts.toolPattern)

    if (!aboutTool) return null

    if (globs.length === 0) return { kind: "off" }
  }

  if (globs.length === 0) return row.category === opts.category ? { kind: "off" } : null

  const stored = targetGlobsOf(row)

  if (stored.length === 0 && opts.toolPattern) return { kind: "off" }

  const kept = stored.filter((glob) => !globs.includes(glob))

  if (kept.length === stored.length) return null

  return kept.length === 0 ? { kind: "off" } : { kind: "narrowed", globs: kept }
}
