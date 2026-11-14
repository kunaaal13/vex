import { formatBytes } from "@kriyabot/attachments/kinds"
import type { ChatMessage } from "@kriyabot/chat/messages"
import { tagHint } from "@kriyabot/chat/tags"
import type { AcpBridge } from "@kriyabot/engines/acp-client"
import type { PermissionAsk } from "@kriyabot/engines/acp-events"
import type { ToolCallOutcome } from "@kriyabot/engines/engine"
import { type AttachmentRef, AttachmentRefs } from "@kriyabot/protocol/attachments"
import type { SocketErrorCode } from "@kriyabot/protocol/bot-socket"
import { CommitmentReport } from "@kriyabot/protocol/commitments"
import type { EngineEvent } from "@kriyabot/protocol/engine-event"
import { HtmlView } from "@kriyabot/protocol/html-view"
import type { JsonValue } from "@kriyabot/protocol/json"
import { hasKey, isObject, isString } from "@kriyabot/shared/guards"
import type { SkillDoc } from "@kriyabot/skills/skill-md"
import { HTML_PREVIEW, RENDER_HTML } from "@kriyabot/tools/builtin-catalog"
import { RpcTarget } from "cloudflare:workers"
import { z } from "zod"

/** Small helpers the BotAgent and its parts share: secrets, hashes, errors and log cells. */

/** A URL-safe random secret (32 bytes). */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))

  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** A random word that frames a webhook body, so the body cannot fake the end of its own frame. */
export function randomFence(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

/** Whether `secret` hashes to `expected`, compared in constant time. */
export async function secretMatches(secret: string, expected: string): Promise<boolean> {
  const actual = new TextEncoder().encode(await sha256(secret))
  const wanted = new TextEncoder().encode(expected)

  if (actual.length !== wanted.length) return false

  let difference = 0

  for (const [index, byte] of actual.entries()) difference |= byte ^ (wanted[index] ?? 0)

  return difference === 0
}

/** Hex SHA-256 of a text, for telling whether a watched page changed. */
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Log events that change what the inbox shows: a turn starting or ending, a card opening or answered. */
/**
 * The thread with notes after the message being answered: a `[The user tagged …]` line when it
 * tags skills or servers, and `note` (Karta's [Setup]) when given.
 */
export function withTagHint(
  history: ChatMessage[],
  known: { skills: readonly string[]; servers: readonly string[] },
  note = "",
): ChatMessage[] {
  const last = history.findLastIndex((message) => message.role === "user")
  const asked = history[last]
  const hint = asked ? [tagHint(asked.text, known), note].filter(Boolean).join("\n\n") : ""

  if (!asked || !hint) return history

  return history.with(last, { ...asked, text: [asked.text, hint].filter(Boolean).join("\n\n") })
}

/** Tools whose `html` input the event log keeps only as its size. */
const HTML_INPUTS = new Set([RENDER_HTML.name, HTML_PREVIEW.name])

/**
 * A call's input as the event log keeps it. `render_html`'s HTML is kept once, as the view on its
 * `tool_end`, and `html_preview`'s is only checked, so their starts record only its size.
 */
export function loggedInput(name: string, input: JsonValue): JsonValue {
  if (!HTML_INPUTS.has(name) || !isObject(input) || !hasKey(input, "html")) return input

  const html = isString(input.html) ? input.html : ""

  return { ...input, html: `(${formatBytes(new TextEncoder().encode(html).byteLength)} of HTML)` }
}

/** A `tool_end` event's `view` cell → the view (none when empty or unreadable). */
export function storedViews(cell: string | null): HtmlView[] {
  if (!cell) return []

  const view = HtmlView.safeParse(JSON.parse(cell))

  return view.success ? [view.data] : []
}

/** A `queued.attachments` cell → its references (none when empty or unreadable). */
export function queuedAttachments(cell: string | null): AttachmentRef[] {
  if (!cell) return []

  return AttachmentRefs.safeParse(JSON.parse(cell)).data ?? []
}

/** Errors a browser can branch on: the message starts with a `SocketErrorCode`. */
export function socketError(code: SocketErrorCode, message: string): Error {
  return new Error(`${code}: ${message}`)
}

/** `skill_read`: a skill's instructions with its files listed, or one of its files by path. */
export function readSkill(skill: SkillDoc, path: string): ToolCallOutcome {
  const files = skill.files ?? []

  if (path) {
    const file = files.find((entry) => entry.path === path)

    if (file) return { ok: true, output: file.content }

    return {
      ok: false,
      output: `${skill.name} has no file ${path}. Its files: ${files.map((entry) => entry.path).join(", ") || "none"}`,
    }
  }

  if (files.length === 0) return { ok: true, output: skill.body }

  const list = files.map((entry) => `- ${entry.path}`).join("\n")

  return {
    ok: true,
    output: `${skill.body}\n\n[Files of this skill; read one with skill_read and file]\n${list}`,
  }
}

/** A stored `commitment_report`, or null when none was made or it no longer parses. */
export function parseReport(json: string | null): CommitmentReport | null {
  if (json === null) return null

  try {
    return CommitmentReport.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}

/**
 * Names a CLI turn where it runs (the user's Sandbox or RunnerHub, shared by all their bots), for
 * Stop and Steer: turn ids repeat across bots, so the bot's id comes first.
 */
export function cliTurnKey(botId: number, turnId: number): string {
  return `${botId}:${turnId}`
}

/** The platform's mark on a DO call that failed because the object restarted (a deploy, a reset). */
const Retryable = z.object({ retryable: z.literal(true) })

/** Whether a failed DO RPC may be tried again: the other object restarted mid-call. */
export function isRetryable(cause: unknown): boolean {
  return Retryable.safeParse(cause).success
}

/** The BotAgent end of a CLI turn, handed to the Sandbox over DO RPC. */
export class CliBridge extends RpcTarget implements AcpBridge {
  constructor(
    private readonly onEvent: (event: EngineEvent) => void,
    private readonly onPermission: (ask: PermissionAsk) => Promise<boolean>,
  ) {
    super()
  }

  event(event: EngineEvent): void {
    this.onEvent(event)
  }

  permission(ask: PermissionAsk): Promise<boolean> {
    return this.onPermission(ask)
  }
}
