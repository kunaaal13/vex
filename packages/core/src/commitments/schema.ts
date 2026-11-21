import { z } from "zod"

import { QuietHours, RoutineSchedule } from "../routines/schema"

/** A tracked outcome, independent of whether its chat has been read or dismissed. */
export const Commitment = z.object({
  id: z.string().uuid(),
  botId: z.int().positive(),
  threadId: z.int().positive(),
  title: z.string().trim().min(1).max(120),
  condition: z.string().trim().min(1).max(2000),
  status: z.enum(["open", "resolved", "cancelled"]),
  waitingOn: z.enum(["bot", "user", "external"]),
  note: z.string().max(2000),
  evidence: z.string().max(2000),
  revision: z.int().positive(),
  createdAt: z.int(),
  updatedAt: z.int(),
  /** What the bot checks each time (where to look, what proves progress); empty: no checks. */
  checkPrompt: z.string().max(4000).default(""),
  /** When checks run, read on `timezone`'s clock; null: only when the user asks. */
  schedule: RoutineSchedule.nullable().default(null),
  timezone: z.string().max(80).default("UTC"),
  /** Paused by the user, or after three failed checks in a row. */
  checksPaused: z.boolean().default(false),
  /** Why checks paused on their own, for the user; null when running or paused by them. */
  pausedReason: z.string().max(300).nullable().default(null),
  nextCheckAt: z.int().nullable().default(null),
  lastCheckAt: z.int().nullable().default(null),
  /** Failed checks in a row; three pause checks. */
  failures: z.int().nonnegative().default(0),
  /** Ask the user before closing: a check or the bot that finds it done only proposes it. */
  confirmResolve: z.boolean().default(false),
  /** A check or the bot found it done and waits on the user to resolve it (`confirmResolve`). */
  resolveProposed: z.boolean().default(false),
  /** Its alerts wait until then (epoch ms); null when not snoozed. Checks still run. */
  snoozedUntil: z.int().nullable().default(null),
  /** Its own quiet hours on `timezone`'s clock, on top of the user's; null: only theirs apply. */
  quietHours: QuietHours.nullable().default(null),
})

export type Commitment = z.infer<typeof Commitment>

/**
 * Explicit tracking request. Creation is approved through the normal tool card. With a
 * `checkPrompt` and `schedule`, the bot checks on its own; without, the user tracks it by hand.
 */
export const ProposeCommitmentInput = Commitment.pick({
  title: true,
  condition: true,
  waitingOn: true,
}).extend({
  checkPrompt: z.string().trim().max(4000).optional(),
  schedule: RoutineSchedule.nullable().optional(),
  timezone: z.string().max(80).optional(),
})

export type ProposeCommitmentInput = z.infer<typeof ProposeCommitmentInput>

/** A revision-checked change of status, note or evidence; check settings change apart. */
export const ChangeCommitmentInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
  action: z.enum(["update", "resolve", "cancel", "reopen"]),
  note: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().max(2000).default(""),
  waitingOn: Commitment.shape.waitingOn.optional(),
})

export type ChangeCommitmentInput = z.infer<typeof ChangeCommitmentInput>

/** The user's check settings for one commitment, revision-checked. Saving starts a new schedule. */
export const SetCommitmentChecksInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
  checkPrompt: z.string().trim().max(4000),
  schedule: RoutineSchedule.nullable(),
  timezone: z.string().min(1).max(80),
  paused: z.boolean(),
  /** Ask before closing; absent keeps the current setting. */
  confirmResolve: z.boolean().optional(),
})

export type SetCommitmentChecksInput = z.infer<typeof SetCommitmentChecksInput>

/** Hold a commitment's alerts until `until`, or clear the snooze with null. */
export const SnoozeCommitmentInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
  until: z.int().nullable(),
})

export type SnoozeCommitmentInput = z.infer<typeof SnoozeCommitmentInput>

/**
 * The user's edit of an open commitment: what it tracks, which bot is responsible, and its own
 * quiet hours. A field left out stays as it is.
 */
export const EditCommitmentInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
  title: Commitment.shape.title.optional(),
  condition: Commitment.shape.condition.optional(),
  botId: z.int().positive().optional(),
  quietHours: QuietHours.nullable().optional(),
})

export type EditCommitmentInput = z.infer<typeof EditCommitmentInput>

/** Run a check now, on the revision the user is looking at. */
export const CheckCommitmentNowInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
})

export type CheckCommitmentNowInput = z.infer<typeof CheckCommitmentNowInput>

/**
 * What a check found, reported by the bot with `commitment_report`. The hub decides what it changes:
 * `unchanged` changes nothing, `resolved` needs evidence, `failed` counts toward pausing checks.
 */
export const CommitmentReport = z.object({
  outcome: z.enum(["unchanged", "progress", "needs_you", "resolved", "failed"]),
  note: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().max(2000).default(""),
})

export type CommitmentReport = z.infer<typeof CommitmentReport>

/** DO RPC to the responsible BotAgent: run (or finish waiting for) one check, by its durable id. */
export const RunCommitmentCheckInput = z.object({
  checkId: z.string().uuid(),
  commitment: Commitment,
})

export type RunCommitmentCheckInput = z.infer<typeof RunCommitmentCheckInput>

/** DO RPC to the responsible bot: its chat for a commitment, made or renamed to match `title`. */
export const CommitmentChatInput = z.object({
  commitmentId: z.string().uuid(),
  title: Commitment.shape.title,
})

export type CommitmentChatInput = z.infer<typeof CommitmentChatInput>

/** A check's run: what the bot reported (null if it reported nothing) and the chat it ran in. */
export const CommitmentCheckRun = z.object({
  report: CommitmentReport.nullable(),
  threadId: z.int().positive(),
  /** The check's turn is still running: no report yet, and it comes later. */
  running: z.boolean(),
})

export type CommitmentCheckRun = z.infer<typeof CommitmentCheckRun>

/** DO RPC from the responsible bot once a check's turn ended: what it reported, and where. */
export const FinishCommitmentCheckInput = z.object({
  checkId: z.string().uuid(),
  report: CommitmentReport.nullable(),
  threadId: z.int().positive(),
})

export type FinishCommitmentCheckInput = z.infer<typeof FinishCommitmentCheckInput>

/** One check in a commitment's check history. */
export const CommitmentCheck = z.object({
  id: z.string(),
  botId: z.int(),
  startedAt: z.int(),
  finishedAt: z.int().nullable(),
  state: z.enum(["running", "finished", "superseded", "skipped"]),
  outcome: CommitmentReport.shape.outcome.nullable(),
  note: z.string().nullable(),
  evidence: z.string().nullable(),
  threadId: z.int().nullable(),
})

export type CommitmentCheck = z.infer<typeof CommitmentCheck>

/** Identifies a commitment without allowing the caller to select a user. */
export const CommitmentIdInput = Commitment.pick({ id: true })

/** Trusted BotAgent source context, never taken from model arguments. */
export const CommitmentActor = z.object({
  botId: z.int().positive(),
  threadId: z.int().positive(),
  turnId: z.int().positive(),
  callId: z.string().min(1).max(200),
})

export type CommitmentActor = z.infer<typeof CommitmentActor>

/** DO-only commands include trusted turn identity for retries and authorization. */
export const BotCommitmentInput = z.object({
  actor: CommitmentActor,
  command: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("list") }),
    z.object({ kind: z.literal("propose"), input: ProposeCommitmentInput }),
    z.object({ kind: z.literal("change"), input: ChangeCommitmentInput }),
  ]),
})

export type BotCommitmentInput = z.infer<typeof BotCommitmentInput>

/** Fields a history entry can change; `create` lists all of them. */
export const CommitmentField = z.enum([
  "status",
  "waitingOn",
  "note",
  "evidence",
  "title",
  "condition",
  "botId",
  "quietHours",
])

export type CommitmentField = z.infer<typeof CommitmentField>

/**
 * One history entry: the snapshot after a command, who ran it, and which fields it changed.
 * Snapshot and projection are committed together; history keeps the newest 100 per commitment.
 */
export const CommitmentEvent = z.object({
  seq: z.int().positive(),
  at: z.int(),
  actor: z.string(),
  action: z.string(),
  changes: z.array(CommitmentField).default([]),
  snapshot: Commitment,
})

export type CommitmentEvent = z.infer<typeof CommitmentEvent>

/** Live updates keep commitments separate from chat-scoped inbox dismissal. */
export const CommitmentsMessage = z.object({
  type: z.literal("commitments"),
  items: z.array(Commitment),
})

export type CommitmentsMessage = z.infer<typeof CommitmentsMessage>
