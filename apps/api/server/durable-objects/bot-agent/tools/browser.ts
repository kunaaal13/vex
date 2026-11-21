import { parseBotAgentName } from "@vex/core/auth/access"
import { BrowserProfile } from "@vex/core/browser/browser-profile"
import { type BrowserScreen, ScreenInput } from "@vex/core/browser/schema"
import { formatRecording } from "@vex/core/browser/teach-recorder"
import type { CardDecision } from "@vex/core/chat/events"
import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { type ServerMessage } from "@vex/core/protocol/bot-socket"
import { socketError } from "@vex/core/protocol/socket-error"
import type { ToolDef } from "@vex/core/tools/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isArrayBuffer, isInteger, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"
import {
  BrowserTabs,
  type BrowserHandoff,
  type HandoffResult,
  type ProfileStore,
  type ScreenFrame,
} from "@vex/server/browser/browser-tabs"
import { cardById } from "@vex/server/chat/card-queries"
import { getAgentByName } from "agents"

import { HANDOFF_SECONDS, SCREEN_FRAME_MS } from "../constants"
import { append, publicCallId } from "../conversation/events"
import type { BotHost } from "../host"
import type { TurnTools } from "../types"
import {
  confirmBrowserHandoff,
  type HandoffChoice,
  launchPreparedHandoff,
  runBrowserHandoff,
} from "./browser-handoff-flow"
import { pushCard, settleCard } from "./cards"

/** The bot's browser: tabs per chat, sign-in handoffs and teaching, the live screen and screenshots. */

/** This bot's browser tabs, made on first use. */
export function tabsOf(host: BotHost): BrowserTabs {
  host.state.browserTabs ??= new BrowserTabs(
    host.env.BROWSER,
    (key, frame) => queueScreen(host, Number(key), frame),
    profileStore(host),
  )

  return host.state.browserTabs
}

/** Saved sign-ins for this bot's tabs, kept sealed in the user's hub. */
export function profileStore(host: BotHost): ProfileStore | null {
  const owner = parseBotAgentName(host.name)

  if (!owner) return null

  const hub = () => getAgentByName(host.env.USER_HUB, owner.userId)

  return {
    load: async () => {
      const json = await (await hub()).browserProfile({ botId: owner.botId })

      return json ? BrowserProfile.parse(JSON.parse(json)) : null
    },
    refresh: async (profile) => {
      await (
        await hub()
      ).refreshBrowserSites({
        botId: owner.botId,
        profile: JSON.stringify(profile),
      })
    },
  }
}

/**
 * After a finished handoff: saves the tab's sign-in for the sites it went through, for this bot.
 * Returns a line for the model, or null when nothing was saved.
 */
export async function saveSignIns(
  host: BotHost,
  turn: TurnTools,
  key: string,
  from: number,
  isCurrent: () => boolean,
): Promise<string | null> {
  const tabs = tabsOf(host)
  const signal = turn.stop.signal

  try {
    signal.throwIfAborted()

    if (!isCurrent()) return null

    const sites = await tabs.sitesSince(key, from)

    if (sites.length === 0) return null

    signal.throwIfAborted()

    if (!isCurrent()) return null

    const profile = await tabs.capture(key)

    signal.throwIfAborted()
    const hub = await getAgentByName(host.env.USER_HUB, turn.userId)

    signal.throwIfAborted()

    if (!isCurrent()) return null

    const saved = await hub.saveBrowserSites({
      botId: turn.botId,
      sites,
      profile: JSON.stringify(profile),
    })

    if (saved.length === 0) return null

    if (isCurrent()) tabs.trackSaved(key, saved)

    return `Saved the sign-in for ${saved.join(", ")}: your new browser tabs start signed in there.`
  } catch {
    return null
  }
}

/**
 * `browser_handoff` and `browser_teach`: opens the page, hands the tab to the user on a card and
 * waits until they finish there or in Live View. `browser_teach` records them meanwhile.
 */
export async function runHandoff(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
  def: ToolDef,
): Promise<ToolCallOutcome> {
  if (turn.background) {
    return {
      ok: false,
      output:
        "Nobody is in the chat to take over the browser. Tell the user what they need to do the next time they are here.",
    }
  }

  const field = (name: string) => {
    const value = hasKey(call.input, name) ? call.input[name] : undefined

    return isString(value) ? value.trim() : ""
  }

  const teach = def.name === "browser_teach"
  const task = field("task")
  const url = field("url")

  const instructions = teach
    ? `Show me how to ${task}. Do it yourself in my browser, then press I'm done.`
    : field("instructions")

  if (!instructions || (teach && !task)) {
    return {
      ok: false,
      output: teach ? "Say which task to learn." : "Say what the user should do.",
    }
  }

  const redactor = host.state.redactions.get(turn.turnId)?.redactor

  if (redactor && redactor.text(instructions) !== instructions) {
    return { ok: false, output: "Cannot safely show these browser instructions." }
  }

  const tabs = tabsOf(host)
  const key = String(turn.threadId)
  const signal = turn.stop.signal
  const lease: { browser?: BrowserHandoff } = {}

  if (host.state.browserHandoffs.has(turn.threadId)) {
    return { ok: false, output: "The previous browser handoff is still open or closing." }
  }

  host.state.browserHandoffs.add(turn.threadId)

  try {
    const { from, choice, recording } = await runBrowserHandoff(signal, {
      prepare: () => (url ? tabs.open(key, url) : tabs.snapshot(key)),
      ...(teach ? { startRecording: () => tabs.startRecording(key, signal) } : {}),
      historyIndex: () => tabs.historyIndex(key),
      handOver: () =>
        handOver(
          host,
          turn,
          publicCallId(host, turn.turnId, call.callId),
          def.name,
          instructions,
          key,
          lease,
        ),
    })

    if (choice.decision === "expired") {
      return { ok: false, output: "The user did not take over the browser in time." }
    }

    if (choice.decision === "deny") {
      return {
        ok: false,
        output: `The user could not finish${choice.reason ? ` (${choice.reason})` : ""}. Ask them what went wrong before trying again.`,
      }
    }

    const isCurrent = () => lease.browser?.isCurrent() === true

    if (!isCurrent()) throw new Error("The browser tab changed")

    const signIns = await saveSignIns(host, turn, key, from, isCurrent)
    const saved = signIns ? `\n\n${signIns}` : ""

    signal.throwIfAborted()

    if (!isCurrent()) throw new Error("The browser tab changed")

    if (recording) return { ok: true, output: `${formatRecording(task, recording)}${saved}` }

    const page = await tabs.snapshot(key).catch(() => "The tab is gone; open the page again.")

    signal.throwIfAborted()

    if (!isCurrent()) throw new Error("The browser tab changed")

    return {
      ok: true,
      output: `The user says they are done.${saved} Check the page before you carry on:\n\n${page}`,
    }
  } catch {
    return {
      ok: false,
      output: signal.aborted
        ? "This turn was stopped and can no longer use the browser."
        : "The browser handoff could not be completed.",
    }
  } finally {
    const release = () => host.state.browserHandoffs.delete(turn.threadId)

    // The completion command alone does not settle the native handoff or its listeners.
    if (lease.browser) void lease.browser.result.then(release, release)
    else release()
  }
}

/**
 * The handoff card: the user finishes on it (I'm done / I couldn't) or in Live View (Done /
 * Failed, Browser Run's handoff event); whichever comes first settles both.
 */
async function handOver(
  host: BotHost,
  turn: TurnTools,
  cardId: string,
  action: string,
  instructions: string,
  key: string,
  lease: { browser?: BrowserHandoff },
): Promise<HandoffChoice> {
  const redactor = host.state.redactions.get(turn.turnId)?.redactor

  if (redactor && redactor.text(instructions) !== instructions) {
    return { decision: "deny", reason: "The instructions could not be shown safely." }
  }

  const tabs = tabsOf(host)
  const signal = turn.stop.signal
  let settleDecision: ((answer: CardDecision) => void) | undefined
  const decision = new Promise<CardDecision>((settle) => {
    settleDecision = settle
  })
  const resolve = (answer: CardDecision) => settleDecision?.(answer)
  const abort = () => resolve("expired")

  let reason: string | null = null

  try {
    signal.throwIfAborted()
    const record = append(host, turn.threadId, turn.turnId, {
      type: "approval",
      cardId,
      action,
      detail: instructions,
    })

    if (record.event.type !== "approval")
      return { decision: "deny", reason: "The handoff could not be shown safely." }

    host.state.waiting.set(cardId, resolve)
    signal.addEventListener("abort", abort, { once: true })

    await launchPreparedHandoff(
      signal,
      () => host.schedule(HANDOFF_SECONDS, "expireCard", { cardId }),
      () => {
        const state = cardById(host.storage, cardId)?.state

        if (state !== "open") {
          resolve(state === "allowed" ? "allow" : state === "denied" ? "deny" : "expired")

          return
        }

        host.waitUntil(pushCard(host, cardId, false, signal))

        // Live View Done/Failed can settle the card. Local dev can still use the card alone.
        const ended = (result: HandoffResult) => {
          if (signal.aborted || cardById(host.storage, cardId)?.state !== "open") return

          if (!result.success) reason = result.reason

          settleCard(host, cardId, result.success ? "allow" : "deny")
        }

        lease.browser = tabs.handoff(key, instructions, HANDOFF_SECONDS * 1000)
        void lease.browser.result
          .then((result) => (result === "unsupported" ? undefined : ended(result)))
          .catch(() => resolve("deny"))
      },
    )

    const answer = await decision

    signal.throwIfAborted()

    if (answer === "allow" || answer === "always") {
      return await confirmBrowserHandoff(signal, lease.browser)
    }

    return { decision: answer, reason }
  } finally {
    signal.removeEventListener("abort", abort)

    try {
      if (cardById(host.storage, cardId)?.state === "open") settleCard(host, cardId, "expired")
    } catch {
      console.warn("Could not expire an unfinished browser handoff")
    } finally {
      if (host.state.waiting.get(cardId) === resolve) host.state.waiting.delete(cardId)
    }

    lease.browser?.finish(false)
  }
}

/** A Live View link to the chat's tab, for the handoff card. Expires unopened after 5 minutes. */
export async function liveView(host: BotHost, input: ScreenInput): Promise<{ url: string }> {
  const { threadId } = ScreenInput.parse(input)

  try {
    return { url: await tabsOf(host).liveView(String(threadId)) }
  } catch (cause) {
    throw socketError("not_found", errorMessage(cause, "The browser tab is closed"))
  }
}

/** A browser tool call's arguments; a missing or mistyped field gets its default. */
export interface BrowserArgs {
  url: string
  page: number
  ref: number
  fullPage: boolean
  text: string
  submit: boolean
}

/** Reads a browser tool call's raw arguments into `BrowserArgs`. */
export function browserArgs(input: JsonValue): BrowserArgs {
  const arg = (field: string) => (hasKey(input, field) ? input[field] : undefined)
  const url = arg("url")
  const page = Number(arg("page") ?? 1)
  const text = arg("text")

  return {
    url: isString(url) ? url : "",
    page: isInteger(page) ? page : 1,
    ref: Number(arg("ref")),
    fullPage: arg("fullPage") === true,
    text: isString(text) ? text : "",
    submit: arg("submit") === true,
  }
}

/** One browser tool call, in this chat's tab. Failures go back to the model as text. */
export async function runBrowserTool(
  host: BotHost,
  threadId: number,
  name: string,
  args: BrowserArgs,
): Promise<ToolCallOutcome> {
  if (host.state.browserHandoffs.has(threadId)) {
    return { ok: false, output: "The user's browser handoff is still open or closing." }
  }

  const tabs = tabsOf(host)
  const key = String(threadId)

  try {
    switch (name) {
      case "browser_open": {
        return { ok: true, output: await tabs.open(key, args.url) }
      }

      case "browser_snapshot": {
        return { ok: true, output: await tabs.snapshot(key, args.page) }
      }

      case "browser_click": {
        return { ok: true, output: await tabs.click(key, args.ref) }
      }

      case "browser_screenshot": {
        const shot = await tabs.screenshot(key, args.fullPage)
        const id = saveScreenshot(host, threadId, shot.image)

        // The instance name stays as is: the agents SDK routes `%3A` to a different instance.
        const path = `/agents/bot-agent/${host.name}/screenshots/${id}.jpg`

        return {
          ok: true,
          output: `Took a screenshot of ${shot.url}. To show it, put this in your reply: ![${shot.title || "Screenshot"}](${path})`,
        }
      }

      default: {
        return { ok: true, output: await tabs.type(key, args.ref, args.text, args.submit) }
      }
    }
  } catch (cause) {
    return { ok: false, output: errorMessage(cause, "The browser failed") }
  }
}

/** The Agent's screen for a chat: its tab's newest frame, or null when no tab is open. */
export function screen(host: BotHost, input: ScreenInput): BrowserScreen | null {
  const { threadId } = ScreenInput.parse(input)
  const last = host.state.browserTabs?.lastFrame(String(threadId)) ?? null

  return last ? { threadId, ...last, at: Date.now() } : null
}

/** Sends screen frames to open chats at most every 250 ms; the newest frame always goes out. */
export function queueScreen(host: BotHost, threadId: number, frame: ScreenFrame): void {
  const state = host.state.screens.get(threadId) ?? { sentAt: 0, pending: null, timer: null }

  state.pending = frame
  host.state.screens.set(threadId, state)

  if (state.timer) return

  const send = () => {
    state.timer = null
    state.sentAt = Date.now()

    const message: ServerMessage = {
      type: "screen",
      threadId,
      frame: state.pending?.frame ?? null,
      url: state.pending?.url ?? "",
      at: state.sentAt,
    }

    host.broadcast(JSON.stringify(message))

    if (!state.pending) host.state.screens.delete(threadId)
  }

  const wait = SCREEN_FRAME_MS - (Date.now() - state.sentAt)

  // A closed tab goes out at once, so the panel never shows a dead page.
  if (wait <= 0 || frame === null) send()
  else state.timer = setTimeout(send, wait)
}

/** Keeps a browser screenshot (the newest 50 per bot) and returns its id. */
export function saveScreenshot(host: BotHost, threadId: number, image: Uint8Array): number {
  const bytes = image.slice().buffer

  const [row] = host.storage.sql
    .exec(
      "INSERT INTO screenshots (thread_id, image, created_at) VALUES (?, ?, ?) RETURNING id",
      threadId,
      bytes,
      Date.now(),
    )
    .toArray()

  host.storage.sql.exec(
    "DELETE FROM screenshots WHERE id NOT IN (SELECT id FROM screenshots ORDER BY id DESC LIMIT 50)",
  )

  return Number(row?.id)
}

/** `GET …/screenshots/<id>.jpg`: a browser screenshot. The Worker entry checked the owner. */
export async function onRequest(host: BotHost, request: Request): Promise<Response> {
  const match = /\/screenshots\/(\d+)\.jpg$/.exec(new URL(request.url).pathname)

  const [row] = match
    ? host.storage.sql
        .exec("SELECT image FROM screenshots WHERE id = ?", Number(match[1]))
        .toArray()
    : []

  const image = row?.image

  if (!isArrayBuffer(image)) return new Response("Not found", { status: 404 })

  return new Response(image, {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" },
  })
}
