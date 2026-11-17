// Gmail's wire formats for the native Gmail connector: building an RFC 2822 message as Gmail's
// base64url `raw`, and reading a message payload back into headers and plain text.

import { z } from "zod"

/** What an email to send or draft says. */
export interface OutgoingEmail {
  to: readonly string[]
  cc?: readonly string[] | undefined
  bcc?: readonly string[] | undefined
  subject: string
  body: string
  /** The `Message-ID` header of the message this replies to, and its `References`. */
  inReplyTo?: string | undefined
  references?: string | undefined
}

/** A Gmail message part, as `users.messages.get?format=full` returns it (recursive). */
export interface GmailPart {
  mimeType?: string | undefined
  headers?: { name: string; value: string }[] | undefined
  body?: { data?: string | undefined } | undefined
  parts?: GmailPart[] | undefined
}

export const GmailPart: z.ZodType<GmailPart> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
    body: z.object({ data: z.string().optional() }).optional(),
    parts: z.array(GmailPart).optional(),
  }),
)

const encoder = new TextEncoder()

const decoder = new TextDecoder()

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""

  for (const byte of bytes) binary += String.fromCodePoint(byte)

  return btoa(binary)
}

/** UTF-8 text as base64url without padding: Gmail's `raw` form. */
export function toBase64Url(value: string): string {
  return bytesToBase64(encoder.encode(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** Gmail's base64url body data back to UTF-8 text. */
export function fromBase64Url(data: string): string {
  const base64 = data.replaceAll("-", "+").replaceAll("_", "/")
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))

  return decoder.decode(Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0))
}

/** A header value safe to send: non-ASCII text as an RFC 2047 encoded word, no line breaks. */
function headerText(value: string): string {
  const flat = value.replaceAll(/[\r\n]+/g, " ").trim()

  if (/^[\x20-\x7e]*$/.test(flat)) return flat

  return `=?UTF-8?B?${bytesToBase64(encoder.encode(flat))}?=`
}

/** An address list header, with line breaks stripped so no header can be injected. */
function addressList(addresses: readonly string[]): string {
  return addresses.map((address) => address.replaceAll(/[\r\n,]+/g, " ").trim()).join(", ")
}

/** The message as Gmail's `raw` (base64url RFC 2822, UTF-8 plain text). */
export function buildRawEmail(email: OutgoingEmail): string {
  const headers = [
    `To: ${addressList(email.to)}`,
    email.cc?.length ? `Cc: ${addressList(email.cc)}` : "",
    email.bcc?.length ? `Bcc: ${addressList(email.bcc)}` : "",
    `Subject: ${headerText(email.subject)}`,
    email.inReplyTo ? `In-Reply-To: ${headerText(email.inReplyTo)}` : "",
    email.references ? `References: ${headerText(email.references)}` : "",
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
  ].filter(Boolean)

  return toBase64Url(`${headers.join("\r\n")}\r\n\r\n${email.body.replaceAll(/\r?\n/g, "\r\n")}`)
}

/** A header's value from a message payload, case-insensitive; empty when missing. */
export function headerOf(part: GmailPart, name: string): string {
  const wanted = name.toLowerCase()

  return part.headers?.find((header) => header.name.toLowerCase() === wanted)?.value ?? ""
}

/** HTML reduced to readable text: tags dropped, breaks kept, common entities decoded. */
function htmlText(html: string): string {
  return html
    .replaceAll(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()
}

/** The first part of `mimeType` in the tree, depth first. */
function findPart(part: GmailPart, mimeType: string): GmailPart | null {
  if (part.mimeType === mimeType && part.body?.data) return part

  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType)

    if (found) return found
  }

  return null
}

/** A message's body as plain text: its text/plain part, else its HTML reduced to text. */
export function plainTextOf(payload: GmailPart): string {
  const plain = findPart(payload, "text/plain")?.body?.data

  if (plain) return fromBase64Url(plain).trim()

  const html = findPart(payload, "text/html")?.body?.data

  return html ? htmlText(fromBase64Url(html)) : ""
}
