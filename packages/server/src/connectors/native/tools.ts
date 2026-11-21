// Runs a native connector's tool (`native-connectors`) against the provider's public API with
// the user's access token. Errors come back as tool results the model can read, never thrown.

import { RESULT_CHAR_LIMIT, type ToolResultText } from "@vex/core/connectors/mcp/results"
import type { NativeConnectorId } from "@vex/core/connectors/native/catalog"
import {
  buildRawEmail,
  GmailPart,
  headerOf,
  plainTextOf,
} from "@vex/core/connectors/native/gmail-format"
import { cutText } from "@vex/core/utils/cut-text"
import { errorMessage } from "@vex/core/utils/errors"
import { z } from "zod"

import { readBoundedText } from "../../lib/bounded-body"
import { fetchBounded } from "../../lib/bounded-fetch"

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"

const CALENDAR = "https://www.googleapis.com/calendar/v3"

/** How long Gmail or Calendar has to answer one call. */
const PROVIDER_TIMEOUT_MS = 20_000

/** The most of one provider answer read; a Gmail thread with long messages fits well inside. */
const PROVIDER_BYTE_LIMIT = 8 * 1024 * 1024

/** A failed provider call, with the provider's own message when it gave one. */
class ApiError extends Error {}

const ProviderError = z.object({ error: z.object({ message: z.string() }) })

/** One authorized JSON request to the provider; throws `ApiError` on a non-2xx answer. */
async function call(
  token: string,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<unknown> {
  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: "application/json" })

  if (init.body !== undefined) headers.set("Content-Type", "application/json")

  // The access token rides on every request, so a redirect is answered, never followed.
  const response = await fetchBounded(
    url,
    {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? null : JSON.stringify(init.body),
    },
    { timeoutMs: PROVIDER_TIMEOUT_MS },
  )

  if (response.status === 204) return null

  const answer: unknown = await readBoundedText(response, PROVIDER_BYTE_LIMIT)
    .then((text): unknown => JSON.parse(text))
    .catch(() => null)

  if (!response.ok) {
    const parsed = ProviderError.safeParse(answer)

    throw new ApiError(
      parsed.success ? parsed.data.error.message : `The API answered ${response.status}`,
    )
  }

  return answer
}

const cap = (value: string) => cutText(value, RESULT_CHAR_LIMIT)

// ── Gmail ─────────────────────────────────────────────────────────────────

const MessageRef = z.object({ id: z.string(), threadId: z.string() })

const MessageList = z.object({ messages: z.array(MessageRef).optional() })

const Message = z.object({
  id: z.string(),
  threadId: z.string(),
  labelIds: z.array(z.string()).optional(),
  snippet: z.string().optional(),
  payload: GmailPart.optional(),
})

const Thread = z.object({ id: z.string(), messages: z.array(Message).optional() })

const Labels = z.object({
  labels: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
})

const SearchArgs = z.object({
  query: z.string().optional(),
  max_results: z.number().int().min(1).max(25).optional(),
})

const Outgoing = z.object({
  to: z.array(z.string().min(3)).min(1),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  subject: z.string(),
  body: z.string(),
  reply_to_message_id: z.string().optional(),
})

/** One message's headline: id, thread, from, to, subject, date and snippet. */
function headline(message: z.infer<typeof Message>): string {
  const part = message.payload ?? {}

  return [
    `id ${message.id} · thread ${message.threadId}`,
    `From: ${headerOf(part, "From")}`,
    `To: ${headerOf(part, "To")}`,
    `Subject: ${headerOf(part, "Subject")}`,
    `Date: ${headerOf(part, "Date")}`,
    message.snippet ? `Snippet: ${message.snippet}` : "",
  ]
    .filter(Boolean)
    .join("\n")
}

/** One message in full: its headline, labels and plain-text body. */
function fullMessage(message: z.infer<typeof Message>): string {
  const labels = message.labelIds?.length ? `Labels: ${message.labelIds.join(", ")}` : ""

  const body = plainTextOf(message.payload ?? {}) || "(no text body)"

  return [headline(message), labels].filter(Boolean).join("\n") + `\n\n${body}`
}

/** The raw message for a send or draft, threaded under `reply_to_message_id` when given. */
async function outgoingRaw(
  token: string,
  args: z.infer<typeof Outgoing>,
): Promise<{ raw: string; threadId?: string }> {
  if (!args.reply_to_message_id) {
    return { raw: buildRawEmail(args) }
  }

  const original = Message.parse(
    await call(
      token,
      `${GMAIL}/messages/${encodeURIComponent(args.reply_to_message_id)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`,
    ),
  )
  const messageId = headerOf(original.payload ?? {}, "Message-ID")
  const references = [headerOf(original.payload ?? {}, "References"), messageId]
    .filter(Boolean)
    .join(" ")

  return {
    raw: buildRawEmail({ ...args, inReplyTo: messageId, references }),
    threadId: original.threadId,
  }
}

async function gmail(token: string, tool: string, args: unknown): Promise<string> {
  switch (tool) {
    case "search_messages": {
      const { query, max_results: max } = SearchArgs.parse(args)
      const url = new URL(`${GMAIL}/messages`)

      url.searchParams.set("maxResults", String(max ?? 10))
      url.searchParams.set("q", query?.trim() || "in:inbox")

      const refs = MessageList.parse(await call(token, url.toString())).messages ?? []

      if (refs.length === 0) return "No messages match."

      const messages = await Promise.all(
        refs.map(async (ref) =>
          Message.parse(
            await call(
              token,
              `${GMAIL}/messages/${ref.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            ),
          ),
        ),
      )

      return messages.map(headline).join("\n\n")
    }

    case "read_message": {
      const { message_id: id } = z.object({ message_id: z.string().min(1) }).parse(args)

      return fullMessage(
        Message.parse(await call(token, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`)),
      )
    }

    case "read_thread": {
      const { thread_id: id } = z.object({ thread_id: z.string().min(1) }).parse(args)
      const thread = Thread.parse(
        await call(token, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`),
      )

      return (thread.messages ?? []).map(fullMessage).join("\n\n---\n\n") || "Empty thread."
    }

    case "list_labels": {
      const labels = Labels.parse(await call(token, `${GMAIL}/labels`)).labels ?? []

      return labels.map((label) => `${label.name} (${label.id})`).join("\n") || "No labels."
    }

    case "create_draft": {
      const message = await outgoingRaw(token, Outgoing.parse(args))
      const draft = z
        .object({ id: z.string() })
        .parse(await call(token, `${GMAIL}/drafts`, { method: "POST", body: { message } }))

      return `Draft saved (id ${draft.id}). It is in Gmail's Drafts for the user to review and send.`
    }

    case "send_message": {
      const message = await outgoingRaw(token, Outgoing.parse(args))
      const sent = MessageRef.parse(
        await call(token, `${GMAIL}/messages/send`, { method: "POST", body: message }),
      )

      return `Sent (message id ${sent.id}, thread ${sent.threadId}).`
    }

    case "change_labels": {
      const input = z
        .object({
          message_id: z.string().min(1),
          add: z.array(z.string()).optional(),
          remove: z.array(z.string()).optional(),
        })
        .parse(args)

      await call(token, `${GMAIL}/messages/${encodeURIComponent(input.message_id)}/modify`, {
        method: "POST",
        body: { addLabelIds: input.add ?? [], removeLabelIds: input.remove ?? [] },
      })

      return "Labels changed."
    }

    default:
      throw new ApiError(`Gmail has no tool named ${tool}`)
  }
}

// ── Google Calendar ──────────────────────────────────────────────────────

const CalendarList = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        timeZone: z.string().optional(),
        primary: z.boolean().optional(),
        accessRole: z.string().optional(),
      }),
    )
    .optional(),
})

const EventTime = z.object({ dateTime: z.string().optional(), date: z.string().optional() })

const CalendarEvent = z.object({
  id: z.string(),
  summary: z.string().optional(),
  start: EventTime.optional(),
  end: EventTime.optional(),
  location: z.string().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  htmlLink: z.string().optional(),
  attendees: z
    .array(z.object({ email: z.string(), responseStatus: z.string().optional() }))
    .optional(),
})

const EventList = z.object({ items: z.array(CalendarEvent).optional() })

const EventArgs = z.object({
  summary: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  time_zone: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  attendees: z.array(z.string()).optional(),
  calendar_id: z.string().optional(),
})

const when = (time: z.infer<typeof EventTime> | undefined) => time?.dateTime ?? time?.date ?? "?"

function eventLine(event: z.infer<typeof CalendarEvent>): string {
  const guests = event.attendees?.length
    ? `\n  guests: ${event.attendees.map((guest) => `${guest.email} (${guest.responseStatus ?? "?"})`).join(", ")}`
    : ""
  const where = event.location ? `\n  where: ${event.location}` : ""

  return `${when(event.start)} → ${when(event.end)} · ${event.summary ?? "(no title)"} · id ${event.id}${where}${guests}`
}

/** An event time as the API takes it: a date for all-day events, else a date-time. */
interface ApiEventTime {
  date?: string
  dateTime?: string
  timeZone?: string
}

/** An event body for create or patch; fields left out stay as they are. */
interface ApiEventBody {
  summary?: string
  description?: string
  location?: string
  start?: ApiEventTime
  end?: ApiEventTime
  attendees?: { email: string }[]
}

function eventTime(value: string, timeZone: string | undefined): ApiEventTime {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value }

  const time: ApiEventTime = { dateTime: value }

  if (timeZone) time.timeZone = timeZone

  return time
}

/** The API body for the fields given (only those, so an update changes nothing else). */
function eventBody(args: z.infer<typeof EventArgs>): ApiEventBody {
  const body: ApiEventBody = {}

  if (args.summary !== undefined) body.summary = args.summary

  if (args.description !== undefined) body.description = args.description

  if (args.location !== undefined) body.location = args.location

  if (args.start !== undefined) body.start = eventTime(args.start, args.time_zone)

  if (args.end !== undefined) body.end = eventTime(args.end, args.time_zone)

  if (args.attendees !== undefined) body.attendees = args.attendees.map((email) => ({ email }))

  return body
}

const calendarPath = (id: string | undefined) => encodeURIComponent(id?.trim() || "primary")

async function calendar(token: string, tool: string, args: unknown): Promise<string> {
  switch (tool) {
    case "list_calendars": {
      const items = CalendarList.parse(await call(token, `${CALENDAR}/users/me/calendarList`)).items

      return (
        (items ?? [])
          .map(
            (item) =>
              `${item.summary ?? item.id}${item.primary ? " (primary)" : ""} · id ${item.id} · ${item.timeZone ?? "?"} · ${item.accessRole ?? "?"}`,
          )
          .join("\n") || "No calendars."
      )
    }

    case "list_events": {
      const input = z
        .object({
          time_min: z.string().optional(),
          time_max: z.string().optional(),
          query: z.string().optional(),
          calendar_id: z.string().optional(),
          max_results: z.number().int().min(1).max(50).optional(),
        })
        .parse(args)
      const from = input.time_min ? new Date(input.time_min) : new Date()
      const until = input.time_max
        ? new Date(input.time_max)
        : new Date(from.getTime() + 7 * 86_400_000)
      const url = new URL(`${CALENDAR}/calendars/${calendarPath(input.calendar_id)}/events`)

      url.searchParams.set("timeMin", from.toISOString())
      url.searchParams.set("timeMax", until.toISOString())
      url.searchParams.set("singleEvents", "true")
      url.searchParams.set("orderBy", "startTime")
      url.searchParams.set("maxResults", String(input.max_results ?? 25))

      if (input.query) url.searchParams.set("q", input.query)

      const items = EventList.parse(await call(token, url.toString())).items ?? []

      return items.map(eventLine).join("\n") || "No events in that window."
    }

    case "create_event": {
      const input = EventArgs.required({ summary: true, start: true, end: true }).parse(args)
      const created = CalendarEvent.parse(
        await call(
          token,
          `${CALENDAR}/calendars/${calendarPath(input.calendar_id)}/events?sendUpdates=all`,
          { method: "POST", body: eventBody(input) },
        ),
      )

      return `Created: ${eventLine(created)}${created.htmlLink ? `\nLink: ${created.htmlLink}` : ""}`
    }

    case "update_event": {
      const input = EventArgs.extend({ event_id: z.string().min(1) }).parse(args)
      const updated = CalendarEvent.parse(
        await call(
          token,
          `${CALENDAR}/calendars/${calendarPath(input.calendar_id)}/events/${encodeURIComponent(input.event_id)}?sendUpdates=all`,
          { method: "PATCH", body: eventBody(input) },
        ),
      )

      return `Updated: ${eventLine(updated)}`
    }

    case "delete_event": {
      const input = z
        .object({ event_id: z.string().min(1), calendar_id: z.string().optional() })
        .parse(args)

      await call(
        token,
        `${CALENDAR}/calendars/${calendarPath(input.calendar_id)}/events/${encodeURIComponent(input.event_id)}?sendUpdates=all`,
        { method: "DELETE" },
      )

      return "Deleted."
    }

    default:
      throw new ApiError(`Google Calendar has no tool named ${tool}`)
  }
}

/** Runs `tool` of native connector `connector` with the user's access token. */
export async function runNativeTool(
  connector: NativeConnectorId,
  tool: string,
  args: unknown,
  token: string,
): Promise<ToolResultText> {
  try {
    const text =
      connector === "gmail" ? await gmail(token, tool, args) : await calendar(token, tool, args)

    return { text: cap(text), isError: false }
  } catch (cause) {
    return { text: errorMessage(cause, "The call failed"), isError: true }
  }
}
