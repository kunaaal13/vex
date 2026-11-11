import { z } from "zod"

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
})

export type Commitment = z.infer<typeof Commitment>

/** Explicit tracking request. Creation is approved through the normal tool card. */
export const ProposeCommitmentInput = Commitment.pick({
  title: true,
  condition: true,
  waitingOn: true,
})

export type ProposeCommitmentInput = z.infer<typeof ProposeCommitmentInput>

/** A revision-checked change; scope changes and scheduling are not supported yet. */
export const ChangeCommitmentInput = z.object({
  id: z.string().uuid(),
  revision: z.int().positive(),
  action: z.enum(["update", "resolve", "cancel", "reopen"]),
  note: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().max(2000).default(""),
  waitingOn: Commitment.shape.waitingOn.optional(),
})

export type ChangeCommitmentInput = z.infer<typeof ChangeCommitmentInput>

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
export const CommitmentField = z.enum(["status", "waitingOn", "note", "evidence"])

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
