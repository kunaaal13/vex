import type { ToolDef } from "@vex/core/tools/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { z } from "zod"

/** The rule key of `notify_me` ("progress" in a bot's tool rules). */
export const PROGRESS_ACTION_CLASS = "progress"

/** What `notify_me` takes: one short progress line. */
export const NotifyMeInput = z.object({
  message: z.string().trim().min(1).max(300),
})

export type NotifyMeInput = z.infer<typeof NotifyMeInput>

/** Pushes from `notify_me` in one chat are at least this far apart; lines in between only show in the chat. */
export const NOTIFY_ME_PUSH_GAP_MS = 5 * 60_000

/**
 * Tells the user how a long task is going without ending the turn: a quiet line in the chat and,
 * when nobody has the chat open, a push. Allowed by default; it changes nothing.
 */
export const NOTIFY_ME: ToolDef = {
  name: "notify_me",
  description:
    'Tell the user how a long task is going without stopping: one short line (≤300 characters), e.g. "Found 40 invoices; checking the totals now." It shows in the chat and, when the user is away, as a notification. Use it for milestones in work that takes minutes, not for every step, never for questions (use ask_user), and not for the final answer (just reply).',
  inputSchema: {
    type: "object",
    properties: {
      message: { type: "string", description: "The progress update, one short line" },
    },
    required: ["message"],
    additionalProperties: false,
  },
  effect: "read",
  actionClass: PROGRESS_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** Whether this update may push, given when the chat's last `notify_me` push went out. Pure. */
export function notifyPushAllowed(lastPushAt: number | undefined, now: number): boolean {
  return isUndefined(lastPushAt) || now - lastPushAt >= NOTIFY_ME_PUSH_GAP_MS
}

/** The hub may queue or suppress an alert; its RPC does not confirm device delivery. */
export function notifyMeOutput(requested: boolean): string {
  return requested
    ? "Shown in the chat. A device notification was requested; delivery is not confirmed. Carry on."
    : "Shown in the chat. Carry on."
}

/**
 * The message of a logged `notify_me` call, from its input as the chat holds it (JSON text), or
 * null when it does not read as one. Pure.
 */
export function notifyMeMessage(input: string): string | null {
  try {
    return NotifyMeInput.safeParse(JSON.parse(input)).data?.message ?? null
  } catch {
    return null
  }
}
