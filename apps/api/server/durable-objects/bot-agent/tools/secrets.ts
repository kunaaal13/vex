import { parseBotAgentName } from "@vex/core/auth/access"
import type { CardDecision } from "@vex/core/chat/events"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { socketError } from "@vex/core/protocol/socket-error"
import {
  formatSecretList,
  parseSecretFetch,
  parseSecretRequest,
  placementText,
  REQUEST_SECRET,
} from "@vex/core/tools/secrets"
import { hasKey, isNonEmptyString } from "@vex/core/utils/guards"
import {
  ProvideSecretInput,
  ReplaceSecretInput,
  SecretNameInput,
  SecretPlacement,
  SecretRequest,
  type SecretSummary,
} from "@vex/core/vault/schema"
import { cardById } from "@vex/server/chat/card-queries"
import { SecretRow } from "@vex/server/database/bot-agent"
import { secretFetch } from "@vex/server/tools/secret-fetch"
import { openWithAny, seal } from "@vex/server/vault/sealing"
import { deriveUserKey } from "@vex/server/vault/user-key"
import { getAgentByName } from "agents"
import { z } from "zod"

import { CARD_REMINDER_SECONDS, CARD_TTL_SECONDS } from "../constants"
import { append, flushReasoning, flushText, publicCallId, publish } from "../conversation/events"
import { pushInbox } from "../conversation/inbox"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import { pushCard } from "./cards"
import {
  checkSecretCard,
  commitSecretCard,
  replaceSealedSecret,
  secretStillMatches,
} from "./secret-card-store"

/**
 * Masked secrets: `request_secret` cards, the values the user enters on them (sealed in `secrets`,
 * never in the event log), `secret_fetch` and `list_secrets`, and the bot settings list.
 */

/** Whose bot this is: the user's key seals its secrets, and the bot id binds each to this bot. */
function ownerOf(host: BotHost): { userId: string; botId: number } {
  const owner = parseBotAgentName(host.name)

  if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

  return owner
}

/** The associated data a secret is sealed under, so a row only opens in this bot, under its name. */
const sealContext = (botId: number, name: string) => `bot_secrets:${botId}:${name}`

/** Keys that may open a stored secret, current first (`MASTER_KEY_PREVIOUS` during a rotation). */
async function openingKeys(host: BotHost, userId: string): Promise<[CryptoKey, ...CryptoKey[]]> {
  const previous = hasKey(host.env, "MASTER_KEY_PREVIOUS") ? host.env.MASTER_KEY_PREVIOUS : null
  const current = await deriveUserKey(host.env.MASTER_KEY, userId)

  return isNonEmptyString(previous) ? [current, await deriveUserKey(previous, userId)] : [current]
}

function secretRow(host: BotHost, name: string): SecretRow | null {
  const [row] = SecretRow.array().parse(host.sql`SELECT * FROM secrets WHERE name = ${name}`)

  return row ?? null
}

function toSummary(row: SecretRow): SecretSummary {
  return {
    name: row.name,
    origin: row.origin,
    placement: SecretPlacement.parse(JSON.parse(row.placement)),
    purpose: row.purpose,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** The bot's secrets, names and origins only, by name. */
export function listSecrets(host: BotHost): SecretSummary[] {
  return SecretRow.array()
    .parse(host.sql`SELECT * FROM secrets ORDER BY name`)
    .map(toSummary)
}

/** Seals the value for this bot and name without changing stored state. */
async function sealSecret(host: BotHost, name: string, value: string) {
  const { userId, botId } = ownerOf(host)
  const [key] = await openingKeys(host, userId)

  return seal(key, value, sealContext(botId, name))
}

function maskNewSecret(host: BotHost, value: string): void {
  for (const [turnId, { redactor }] of host.state.redactions) {
    redactor.add([value])
    const reasoning = host.state.reasoning.get(turnId)

    if (reasoning) reasoning.delta = redactor.text(reasoning.delta)
  }
}

async function verifySecret(
  host: BotHost,
  row: SecretRow,
  botId: number,
  keys: [CryptoKey, ...CryptoKey[]],
) {
  const context = sealContext(botId, row.name)
  const { plaintext, keyIndex } = await openWithAny(keys, row, context)

  if (keyIndex > 0) {
    const sealed = await seal(keys[0], plaintext, context)
    const updated = host.storage.sql.exec(
      `UPDATE secrets SET ciphertext = ?, iv = ?
       WHERE name = ? AND ciphertext = ? AND iv = ?`,
      sealed.ciphertext,
      sealed.iv,
      row.name,
      row.ciphertext,
      row.iv,
    )

    return updated.rowsWritten === 1 ? ({ plaintext, sealed, outcome: "resealed" } as const) : null
  }

  return secretStillMatches(host.storage, row.name, row)
    ? ({ plaintext, sealed: row, outcome: "current" } as const)
    : null
}

/** Opens a stored secret for one call, rejecting snapshots changed during the read. */
async function openSecret(host: BotHost, row: SecretRow) {
  const { userId, botId } = ownerOf(host)
  const keys = await openingKeys(host, userId)
  const verified = await verifySecret(host, row, botId, keys)

  if (!verified) throw new Error("The secret changed. Try the request again.")

  return verified
}

/** Verifies this bot's own stored secrets without returning names, bindings, or values. */
export async function verifyBotCredentialRotation(host: BotHost) {
  const { userId, botId } = ownerOf(host)
  const keys = await openingKeys(host, userId)
  const secrets = { current: 0, resealed: 0, unverified: 0 }
  const names = host.sql<{ name: string }>`SELECT name FROM secrets`

  for (const { name } of names) {
    try {
      const row = secretRow(host, name)

      if (!row) continue

      toSummary(row)
      const verified = await verifySecret(host, row, botId, keys)

      secrets[verified?.outcome ?? "unverified"]++
    } catch {
      secrets.unverified++
    }
  }

  return { scope: "bot", previousKeyConfigured: keys.length > 1, secrets } as const
}

/**
 * Every stored secret's value, opened for one turn so the turn's output can be redacted (the
 * values stay in memory). A secret that will not open is left out.
 */
export async function secretValues(host: BotHost): Promise<string[]> {
  const rows = SecretRow.array().parse(host.sql`SELECT * FROM secrets`)

  if (rows.length === 0) return []

  const values = await Promise.all(
    rows.map((row) =>
      openSecret(host, row)
        .then((opened) => opened.plaintext)
        .catch(() => null),
    ),
  )

  return values.filter((value) => isNonEmptyString(value))
}

/** What an open `request_secret` card asked for, read back from its `approval` event. */
function requestOfCard(host: BotHost, cardId: string): SecretRequest {
  const [row] = z
    .object({ payload: z.string() })
    .array()
    .parse(
      host.sql`SELECT e.payload FROM cards c JOIN events e ON e.seq = c.opened_seq
        WHERE c.id = ${cardId}`,
    )

  if (!row) throw socketError("not_found", "No such request")

  return z.object({ input: SecretRequest }).parse(JSON.parse(row.payload)).input
}

/**
 * The user's answer to a `request_secret` card: seals the value into `secrets` and lets the bot
 * carry on. The value travels over this RPC only, never through the event log.
 */
export async function provideSecret(
  host: BotHost,
  input: ProvideSecretInput,
): Promise<SecretSummary> {
  const { cardId, value } = ProvideSecretInput.parse(input)
  const card = cardById(host.storage, cardId)

  if (card?.action !== REQUEST_SECRET.name) throw socketError("not_found", "No such request")

  if (card.state !== "open") {
    throw socketError("conflict", "This request is closed. Ask the bot to request it again.")
  }

  const active = () => {
    const turn = host.state.running.get(card.turn_id)

    return (
      turn?.threadId === card.thread_id &&
      !turn.stop.signal.aborted &&
      !host.state.pendingClosures.has(card.thread_id)
    )
  }
  const request = requestOfCard(host, cardId)
  const sealed = await sealSecret(host, request.name, value)

  checkSecretCard(host.storage, card, active)
  maskNewSecret(host, value)
  flushText(host, card.turn_id)
  flushReasoning(host, card.turn_id)
  const { row, record } = commitSecretCard(host.storage, card, request, sealed, active)
  const running = host.state.running.get(card.turn_id)

  if (running) {
    running.lastActivity = record.at
    running.lastEventType = "answer"
  }

  const waiting = host.state.waiting.get(cardId)

  host.state.waiting.delete(cardId)
  waiting?.("allow")

  try {
    pushInbox(host)
    publish(host, record)
  } catch {
    // The answer is durable; reconnect can replay it even when live publication failed.
    console.warn("Could not publish a saved secret's answer")
  }

  return toSummary(row)
}

/** A new value for a stored secret (bot settings → Replace); origin and placement stay. */
export async function replaceSecret(
  host: BotHost,
  input: ReplaceSecretInput,
): Promise<SecretSummary> {
  const { name, value } = ReplaceSecretInput.parse(input)
  const row = secretRow(host, name)

  if (!row) throw socketError("not_found", "No such secret")

  const sealed = await sealSecret(host, name, value)
  const saved = replaceSealedSecret(host.storage, row, sealed, Date.now())

  maskNewSecret(host, value)

  return toSummary(saved)
}

/** Forgets a stored secret; the bot can ask for it again. */
export function deleteSecret(host: BotHost, input: SecretNameInput): void {
  const { name } = SecretNameInput.parse(input)

  host.sql`DELETE FROM secrets WHERE name = ${name}`
}

/** Whether a stored secret is already what the bot asks for, so no card is needed. */
function sameBinding(row: SecretRow, request: SecretRequest): boolean {
  return row.origin === request.origin && row.placement === JSON.stringify(request.placement)
}

/** The card's text: what is asked for, where it goes and why. */
function requestDetail(request: SecretRequest, replacing: boolean): string {
  const verb = replacing ? "A new value for" : "The secret"

  return `${verb} ${request.name}, sent only to ${request.origin} as ${placementText(request.placement)}.\n${request.purpose}`
}

/**
 * Background turns post a Desk card instead: nobody is in the chat to type the value. Its action
 * asks the bot, in the chat, to request it again while the user is there.
 */
async function deskRequest(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  request: SecretRequest,
): Promise<ToolCallOutcome> {
  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

  const posted = await hub.botDeskPost({
    botId: turn.botId,
    threadId: turn.threadId,
    turnId: turn.turnId,
    callId: publicCallId(host, turn.turnId, call.callId),
    card: {
      title: `Needs a key: ${request.name}`,
      why: request.purpose,
      found: `The bot needs a secret for ${request.origin}, sent as ${placementText(request.placement)}. You enter it on a card in the chat; the bot never sees it.`,
      sources: [],
      actions: [
        {
          label: "Enter the key",
          prompt: `I am here now. Ask me for the ${request.name} secret for ${request.origin} with request_secret, then carry on with what needed it.`,
          tool: REQUEST_SECRET.name,
        },
      ],
    },
  })

  return {
    ok: false,
    output: posted.ok
      ? `Nobody is in the chat to enter ${request.name}, so it is waiting in the user's Inbox. Finish without it and say what it is needed for.`
      : `Nobody is in the chat to enter ${request.name}. Tell the user what you need it for the next time they are here.`,
  }
}

/** Opens the masked card and waits for the user to save the value, decline, or let it expire. */
async function askOnCard(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  request: SecretRequest,
  replacing: boolean,
): Promise<CardDecision> {
  const cardId = publicCallId(host, turn.turnId, call.callId)

  append(host, turn.threadId, turn.turnId, {
    type: "approval",
    cardId,
    action: REQUEST_SECRET.name,
    detail: requestDetail(request, replacing),
    input: request,
  })

  const decision = new Promise<CardDecision>((resolve) => host.state.waiting.set(cardId, resolve))

  await host.schedule(CARD_TTL_SECONDS, "expireCard", { cardId })
  await host.schedule(CARD_REMINDER_SECONDS, "remindCard", { cardId })

  host.waitUntil(pushCard(host, cardId, false))

  return decision
}

const REQUEST_ANSWERS: Record<Exclude<CardDecision, "allow" | "always" | "turn">, string> = {
  deny: "The user declined to give this secret. Do not ask again this turn; answer without it.",
  expired: "Nobody entered the secret in time. Answer without it.",
}

/**
 * `request_secret`: answers at once when the same secret is already stored, posts a Desk card in
 * background turns, and otherwise opens the masked card in the chat and waits for it.
 */
export async function requestSecret(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const parsed = parseSecretRequest(call.input)

  if ("error" in parsed) return { ok: false, output: parsed.error }

  const { request, replace } = parsed
  const stored = secretRow(host, request.name)

  if (stored && !replace && sameBinding(stored, request)) {
    return {
      ok: true,
      output: `${request.name} is already stored for ${request.origin}. Use secret_fetch with secret "${request.name}".`,
    }
  }

  // The saved card is also the source of the secret's binding when the user answers it. Never
  // open a card whose binding redaction would change: it could save the value for another origin.
  const redactor = host.state.redactions.get(turn.turnId)?.redactor
  const requestJson = JSON.stringify(request)

  if (redactor && redactor.text(requestJson) !== requestJson)
    return {
      ok: false,
      output: "Cannot safely show this secret request. Use a different name or origin.",
    }

  if (turn.background) return deskRequest(host, turn, call, request)

  const decided = await askOnCard(host, turn, call, request, stored !== null)

  if (decided === "deny" || decided === "expired") {
    return { ok: false, output: REQUEST_ANSWERS[decided] }
  }

  return {
    ok: true,
    output: `The user saved ${request.name}. Call secret_fetch with secret "${request.name}" and a URL on ${request.origin}; it is added as ${placementText(request.placement)}.`,
  }
}

/** `secret_fetch`: opens the named secret and sends the request only to its own origin. */
export async function runSecretFetch(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const parsed = parseSecretFetch(call.input)

  if ("error" in parsed) return { ok: false, output: parsed.error }

  const row = secretRow(host, parsed.secret)

  if (!row) {
    return {
      ok: false,
      output: `No secret named ${parsed.secret}. Call list_secrets, or ask the user with request_secret.`,
    }
  }

  const signal = turn.stop.signal
  const opened = await openSecret(host, row).catch((cause: unknown) => {
    if (signal.aborted) return null

    throw cause
  })

  if (!opened || signal.aborted)
    return { ok: false, output: "This turn stopped before the request was sent." }

  // Do not attach an old value if Settings changed it after the asynchronous open completed.
  if (!secretStillMatches(host.storage, row.name, opened.sealed)) {
    return { ok: false, output: "The secret changed before the request was sent." }
  }

  return secretFetch(
    parsed,
    {
      name: row.name,
      origin: row.origin,
      placement: SecretPlacement.parse(JSON.parse(row.placement)),
      value: opened.plaintext,
    },
    { signal },
  )
}

/** `list_secrets`: names, origins and placements; never values. */
export function listSecretsOutput(host: BotHost): ToolCallOutcome {
  return { ok: true, output: formatSecretList(listSecrets(host)) }
}
