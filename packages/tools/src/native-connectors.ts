// Connectors Kriya implements itself on a provider's public API, for services whose own MCP
// servers aren't open to everyone (Google's Workspace MCP servers are Developer Preview only).
// They are addressed as `kriya://<id>` and look like any connected MCP server to the rest of the
// app: same cards, per-bot switches, rules and approvals. The UserHub runs their sign-in
// (`mcp-oauth-clients`) and their calls (`native-tools`).

import { z } from "zod"

/** The native connectors. */
export const NativeConnectorId = z.enum(["gmail", "google-calendar"])

export type NativeConnectorId = z.infer<typeof NativeConnectorId>

/** One tool a native connector offers, in MCP's shape (the hint sets read, write or destructive). */
export interface NativeTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

/** A native connector: whose sign-in it uses, the scopes it asks for and its tools. */
export interface NativeConnector {
  /** Whose OAuth client signs in (an `OAuthClientIssuer` of `mcp-oauth-clients`). */
  issuer: "google"
  scopes: readonly string[]
  tools: readonly NativeTool[]
}

const GOOGLE = "https://www.googleapis.com/auth"

const text = (description: string) => ({ type: "string", description })

const READ = { readOnlyHint: true }
const WRITE = { readOnlyHint: false }
const DESTROY = { readOnlyHint: false, destructiveHint: true }

const recipients = {
  to: { type: "array", items: { type: "string" }, description: "Recipient email addresses." },
  cc: { type: "array", items: { type: "string" }, description: "Cc addresses." },
  bcc: { type: "array", items: { type: "string" }, description: "Bcc addresses." },
  subject: text("Subject line."),
  body: text("Plain-text body."),
  reply_to_message_id: text("Optional: the Gmail message id this replies to (keeps the thread)."),
}

const eventFields = {
  summary: text("Event title."),
  start: text(
    "Start, ISO 8601 with the user's UTC offset (2026-11-15T10:00:00+05:30), or a date (2026-11-15) for an all-day event.",
  ),
  end: text("End, in the same form as start."),
  time_zone: text("Optional IANA time zone for start and end, e.g. Asia/Kolkata."),
  description: text("Optional notes."),
  location: text("Optional place or link."),
  attendees: { type: "array", items: { type: "string" }, description: "Optional guest emails." },
  calendar_id: text("Calendar id; defaults to primary."),
}

/** The native connectors' sign-in and tools. */
export const NATIVE_CONNECTORS = {
  gmail: {
    issuer: "google",
    // `gmail.modify` covers reading, labels, drafts and sending; nothing is ever deleted.
    scopes: [`${GOOGLE}/gmail.modify`],
    tools: [
      {
        name: "search_messages",
        description:
          "Search the mailbox with Gmail search syntax (from:, to:, subject:, is:unread, newer_than:2d, label:, …). Returns id, thread, from, to, subject, date and snippet per message, newest first.",
        inputSchema: {
          type: "object",
          properties: {
            query: text("Gmail search query; empty lists the inbox."),
            max_results: { type: "integer", minimum: 1, maximum: 25, description: "Default 10." },
          },
        },
        annotations: READ,
      },
      {
        name: "read_message",
        description: "Read one message in full: headers, labels and its plain-text body.",
        inputSchema: {
          type: "object",
          properties: { message_id: text("The message id from search_messages.") },
          required: ["message_id"],
        },
        annotations: READ,
      },
      {
        name: "read_thread",
        description: "Read a whole conversation, oldest message first.",
        inputSchema: {
          type: "object",
          properties: { thread_id: text("The thread id from search_messages.") },
          required: ["thread_id"],
        },
        annotations: READ,
      },
      {
        name: "list_labels",
        description: "List the mailbox's labels with their ids.",
        inputSchema: { type: "object", properties: {} },
        annotations: READ,
      },
      {
        name: "create_draft",
        description: "Save a draft in Gmail for the user to review and send.",
        inputSchema: {
          type: "object",
          properties: recipients,
          required: ["to", "subject", "body"],
        },
        annotations: WRITE,
      },
      {
        name: "send_message",
        description: "Send an email now from the user's Gmail.",
        inputSchema: {
          type: "object",
          properties: recipients,
          required: ["to", "subject", "body"],
        },
        annotations: WRITE,
      },
      {
        name: "change_labels",
        description:
          "Add or remove labels on a message. Archive by removing INBOX; mark read by removing UNREAD.",
        inputSchema: {
          type: "object",
          properties: {
            message_id: text("The message id."),
            add: { type: "array", items: { type: "string" }, description: "Label ids to add." },
            remove: {
              type: "array",
              items: { type: "string" },
              description: "Label ids to remove.",
            },
          },
          required: ["message_id"],
        },
        annotations: WRITE,
      },
    ],
  },
  "google-calendar": {
    issuer: "google",
    scopes: [`${GOOGLE}/calendar.calendarlist.readonly`, `${GOOGLE}/calendar.events`],
    tools: [
      {
        name: "list_calendars",
        description: "List the user's calendars with their ids, names and time zones.",
        inputSchema: { type: "object", properties: {} },
        annotations: READ,
      },
      {
        name: "list_events",
        description:
          "List events between two times, in start order (recurring events expanded). Times are ISO 8601 with an offset.",
        inputSchema: {
          type: "object",
          properties: {
            time_min: text("From, ISO 8601 with offset; defaults to now."),
            time_max: text("Until, ISO 8601 with offset; defaults to 7 days after time_min."),
            query: text("Optional free-text filter."),
            calendar_id: text("Calendar id; defaults to primary."),
            max_results: { type: "integer", minimum: 1, maximum: 50, description: "Default 25." },
          },
        },
        annotations: READ,
      },
      {
        name: "create_event",
        description: "Add an event to a calendar. Guests get Google's invitation email.",
        inputSchema: {
          type: "object",
          properties: eventFields,
          required: ["summary", "start", "end"],
        },
        annotations: WRITE,
      },
      {
        name: "update_event",
        description: "Change an event: only the fields given are updated.",
        inputSchema: {
          type: "object",
          properties: { event_id: text("The event id from list_events."), ...eventFields },
          required: ["event_id"],
        },
        annotations: WRITE,
      },
      {
        name: "delete_event",
        description: "Delete an event (guests are told it was cancelled).",
        inputSchema: {
          type: "object",
          properties: {
            event_id: text("The event id from list_events."),
            calendar_id: text("Calendar id; defaults to primary."),
          },
          required: ["event_id"],
        },
        annotations: DESTROY,
      },
    ],
  },
} satisfies Record<NativeConnectorId, NativeConnector>

/** A native connector's address. */
export function nativeUrl(id: NativeConnectorId): string {
  return `kriya://${id}`
}

/** The native connector an address names (`kriya://gmail`), or null for a real server URL. */
export function nativeConnectorOf(url: string): NativeConnectorId | null {
  const host = /^kriya:\/\/([a-z-]+)\/?$/.exec(url.trim())?.[1]
  const id = NativeConnectorId.safeParse(host)

  return id.success ? id.data : null
}
