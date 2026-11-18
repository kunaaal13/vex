/**
 * Errors a chat shows the user: each failure gets a kind, and the kind picks both the words and
 * the one next step, so they always agree. The reference at the end is built only from fixed
 * identifiers (the kind, an HTTP status), never from stack traces, paths or database output, so
 * it is safe to copy into a bug report. Pure: the BotAgent writes these, the chat page reads them.
 */

/** What went wrong, as far as the user is concerned. */
export type UserErrorKind =
  | "signin"
  | "key"
  | "runner"
  | "blocked"
  | "network"
  | "rate"
  | "context"
  | "storage"
  | "unknown"

/** A classified failure: the words to show and the reference to copy. */
export interface UserError {
  kind: UserErrorKind
  /** One paragraph. */
  message: string
  ref: string
}

/** A failed reply read back: what the bot said before it failed, and the failure. */
export interface FailedReply extends UserError {
  reply: string
}

/** Which engine failed: subscription engines sign in, API engines use keys. */
export interface FailedEngine {
  label: string
  subscription: boolean
}

const KINDS: readonly UserErrorKind[] = [
  "signin",
  "key",
  "runner",
  "blocked",
  "network",
  "rate",
  "context",
  "storage",
  "unknown",
]

const AUTH =
  /\b(401|403)\b|unauthori[sz]ed|invalid[_ ]?grant|invalid api key|incorrect api key|token (has )?expired|refresh token|not logged in|log ?in again|authentication/i

const RUNNER = /runner (is )?(offline|not connected|disconnected)|runner restarted/i
const RATE = /\b429\b|rate.?limit|too many requests|overloaded/i

const CONTEXT =
  /context (length|window)|too many tokens|maximum context|prompt is too long|input is too long/i

const NETWORK =
  /\b(502|503|504)\b|fetch failed|network|econnreset|econnrefused|etimedout|enotfound|socket hang up|timed? ?out|connection (closed|reset|refused)|unavailable/i

/**
 * The vendor's Cloudflare edge refused a healthy request with its HTML 403 page ("Just a
 * moment…", "Attention Required!"). CLIs keep only the page's text, and Claude Code labels every
 * 403 an authentication failure, so the page's markers are the evidence the sign-in is fine.
 */
const EDGE_PAGE = /cloudflare|attention required|just a moment/i

/** Whether a failure is the vendor's edge blocking the request, not a refused sign-in. */
export function isEdgeBlocked(raw: string): boolean {
  return /\b403\b/.test(raw) && EDGE_PAGE.test(raw)
}

/** An edge block, with or without a retry on the way (`retryInMs`, attempt `n` of `of`). */
export function edgeBlockedError(
  engine: FailedEngine,
  retry?: { inMs: number; attempt: number; of: number },
): UserError {
  const next = retry
    ? `Trying again in ${Math.ceil(retry.inMs / 1000)} s (${retry.attempt} of ${retry.of}).`
    : "Send a message to carry on."

  return {
    kind: "blocked",
    message: `${engine.label}'s network edge blocked the request for a moment. Your sign-in is fine. ${next}`,
    ref: "blocked/http-403",
  }
}

/** The marker the reference line starts with. */
const REF_PREFIX = "Reference: "

/** An HTTP status in the raw text (`status 503`, `HTTP 429`, `(401)`), or null. */
function httpStatus(raw: string): string | null {
  return /\b([45]\d\d)\b/.exec(raw)?.[1] ?? null
}

/** The first line of a raw message, with paths and long ids taken out, for unknown failures. */
function cleanDetail(raw: string): string {
  const line = raw.split("\n").find((text) => text.trim() && !/^\s+at /.test(text)) ?? ""

  return line
    .replaceAll(/\s+/g, " ")
    .replaceAll(/(?:[A-Za-z]:)?(?:\/[\w.@-]+){2,}\/?/g, "…")
    .replaceAll(/\b[0-9a-f]{16,}\b/gi, "…")
    .trim()
    .slice(0, 240)
}

/** What a failure means for the user and the one thing to do about it. */
export function classifyUserError(raw: string, engine: FailedEngine): UserError {
  const status = httpStatus(raw)
  const ref = (kind: UserErrorKind) => (status ? `${kind}/http-${status}` : kind)

  if (RUNNER.test(raw)) {
    return {
      kind: "runner",
      message: "Your local runner is not connected. Start it on your computer, then try again.",
      ref: ref("runner"),
    }
  }

  if (isEdgeBlocked(raw)) return edgeBlockedError(engine)

  if (AUTH.test(raw)) {
    return engine.subscription
      ? {
          kind: "signin",
          message: `Your ${engine.label} sign-in expired or was refused. Sign in again, then try again.`,
          ref: ref("signin"),
        }
      : {
          kind: "key",
          message: `${engine.label} refused the API key. Check the key, then try again.`,
          ref: ref("key"),
        }
  }

  if (CONTEXT.test(raw)) {
    return {
      kind: "context",
      message: "This chat is too long for the model. Start a new chat; the bot keeps its memory.",
      ref: ref("context"),
    }
  }

  if (RATE.test(raw)) {
    return {
      kind: "rate",
      message: `${engine.label} is busy or limiting requests. Wait a minute, then try again.`,
      ref: ref("rate"),
    }
  }

  if (NETWORK.test(raw)) {
    return {
      kind: "network",
      message: `Could not reach ${engine.label}. Try again in a moment.`,
      ref: ref("network"),
    }
  }

  const detail = cleanDetail(raw)

  return {
    kind: "unknown",
    message: detail ? `The reply failed: ${detail}` : "The reply failed. Try again.",
    ref: ref("unknown"),
  }
}

/** The text an error message carries: the words, then the reference on its own line. */
export function userErrorText(error: UserError): string {
  return `${error.message}\n\n${REF_PREFIX}${error.ref}`
}

/**
 * A failed reply's parts: the reply so far, then the failure from `userErrorText` (its last two
 * paragraphs). Older failures without a reference come back as `unknown`, all of it the reply.
 */
export function readUserError(text: string): FailedReply {
  const at = text.lastIndexOf(`\n\n${REF_PREFIX}`)

  if (at < 0) {
    return { kind: "unknown", message: "", ref: "", reply: text }
  }

  const ref = text.slice(at + 2 + REF_PREFIX.length).trim()
  const kind = KINDS.find((candidate) => ref.split("/")[0] === candidate) ?? "unknown"
  const before = text.slice(0, at)
  const split = before.lastIndexOf("\n\n")

  return {
    kind,
    message: before.slice(split + (split < 0 ? 1 : 2)),
    ref,
    reply: split < 0 ? "" : before.slice(0, split),
  }
}
