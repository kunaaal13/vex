import type { JsonValue } from "@vex/core/protocol/json"
import {
  SECRET_PLACEHOLDER,
  type SecretPlacement,
  SecretRequest,
  type SecretSummary,
} from "@vex/core/protocol/secrets"
import type { ToolDef } from "@vex/core/protocol/tool-catalog"
import { hasKey, isObject, isString } from "@vex/core/shared/guards"

/** The rule key of the secret tools ("secrets" in a bot's tool rules). */
export const SECRETS_ACTION_CLASS = "secrets"

/** What replaces the secret, in every form, in text the model reads. */
export const REDACTED = "[secret hidden]"

/**
 * Asks the user for an API key or token on a card in the chat. The value goes from the card to
 * the BotAgent's vault; the bot never sees it. The card is the user's own act, so no approval.
 */
export const REQUEST_SECRET: ToolDef = {
  name: "request_secret",
  description:
    "Ask the user for an API key or token you need, on a secure card in the chat. You never see the value: it is stored for you and sent only to `origin`, by secret_fetch. Give a short name (e.g. openweather), the exact https origin of the API, how the API takes it (a header with a template such as `Bearer {value}`, or a query parameter) and one line on why. Call list_secrets first; ask again with replace true only when the stored one stopped working. Never ask the user to paste a key in the chat.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short name, letters, digits, - or _" },
      origin: {
        type: "string",
        description: "The API's https origin, e.g. https://api.openweathermap.org",
      },
      header: {
        type: "string",
        description: "Header that carries it, e.g. Authorization (leave out for a query parameter)",
      },
      template: {
        type: "string",
        description: "The header's value with {value} for the secret, e.g. Bearer {value}",
      },
      query: {
        type: "string",
        description: "Query parameter that carries it, e.g. appid (instead of a header)",
      },
      purpose: { type: "string", description: "One line on what you need it for" },
      replace: { type: "boolean", description: "Ask for a new value of a stored secret" },
    },
    required: ["name", "origin", "purpose"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: SECRETS_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** Calls an API with a stored secret, only on the origin it is bound to; the value is redacted. */
export const SECRET_FETCH: ToolDef = {
  name: "secret_fetch",
  description:
    "Call an API with one of your stored secrets (from request_secret). The secret is added for you (as a header or query parameter) only when the URL's origin is exactly the one it is bound to; never put it in the URL, headers or body yourself. Redirects are not followed. Returns the status and the response text, with the secret hidden.",
  inputSchema: {
    type: "object",
    properties: {
      secret: { type: "string", description: "The secret's name" },
      url: { type: "string", description: "Full https URL on the secret's origin" },
      method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
      headers: {
        type: "object",
        additionalProperties: { type: "string" },
        description: "Extra request headers, e.g. Accept",
      },
      body: { type: "string", description: "Request body (JSON as a string)" },
    },
    required: ["secret", "url"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: SECRETS_ACTION_CLASS,
  defaultMode: "allow",
  origin: { kind: "builtin" },
}

/** Lists the bot's stored secrets: names, origins and how each is sent. Never values. */
export const LIST_SECRETS: ToolDef = {
  name: "list_secrets",
  description:
    "List your stored secrets: each one's name, the origin it is bound to, how it is sent and what it is for. Values are never shown.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  effect: "read",
  actionClass: SECRETS_ACTION_CLASS,
  origin: { kind: "builtin" },
}

/** The secret tools every bot has. */
export const SECRET_TOOLS: readonly ToolDef[] = [REQUEST_SECRET, SECRET_FETCH, LIST_SECRETS]

/** A valid `request_secret` call: what to ask for, and whether to replace a stored value. */
export interface ParsedSecretRequest {
  request: SecretRequest
  replace: boolean
}

/** Reads `request_secret` arguments into a request, or says what is wrong. Pure. */
export function parseSecretRequest(input: JsonValue): ParsedSecretRequest | { error: string } {
  const text = (key: string) =>
    hasKey(input, key) && isString(input[key]) ? input[key].trim() : ""
  const origin = secretOrigin(text("origin"))

  if (!origin) {
    return { error: "origin must be an https origin only, like https://api.example.com" }
  }

  const header = text("header")
  const query = text("query")

  if (Boolean(header) === Boolean(query)) {
    return { error: "Say how the API takes the secret: a header (with template) or a query." }
  }

  const placement = header
    ? { kind: "header", name: header, template: text("template") || SECRET_PLACEHOLDER }
    : { kind: "query", param: query }

  const parsed = SecretRequest.safeParse({
    name: text("name"),
    origin,
    placement,
    purpose: text("purpose"),
  })

  if (!parsed.success) {
    const issue = parsed.error.issues[0]

    return { error: `${issue?.path.join(".") || "request"}: ${issue?.message ?? "check it"}` }
  }

  const replace = isObject(input) && input.replace === true

  return { request: parsed.data, replace }
}

/** HTTP methods `secret_fetch` sends. */
export const SECRET_FETCH_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const

/** Extra headers one `secret_fetch` call may set. */
const SECRET_FETCH_MAX_HEADERS = 20

/** Request bodies past this are refused. */
const SECRET_FETCH_MAX_BODY = 100_000

/** A valid `secret_fetch` call. */
export interface SecretFetchCall {
  secret: string
  url: string
  method: (typeof SECRET_FETCH_METHODS)[number]
  headers: Record<string, string>
  body: string | null
}

const isFetchMethod = (method: string): method is SecretFetchCall["method"] =>
  SECRET_FETCH_METHODS.some((known) => known === method)

/** Reads `secret_fetch` arguments, or says what is wrong. Pure. */
export function parseSecretFetch(input: JsonValue): SecretFetchCall | { error: string } {
  const text = (key: string) => (hasKey(input, key) && isString(input[key]) ? input[key] : "")
  const method = (text("method") || "GET").toUpperCase()

  if (!isFetchMethod(method))
    return { error: `method must be one of ${SECRET_FETCH_METHODS.join(", ")}` }

  const headers: Record<string, string> = {}
  const given = hasKey(input, "headers") && isObject(input.headers) ? input.headers : {}

  for (const [name, value] of Object.entries(given).slice(0, SECRET_FETCH_MAX_HEADERS)) {
    if (isString(value) && /^[A-Za-z0-9-]{1,64}$/.test(name)) headers[name] = value
  }

  const body = text("body")

  if (body.length > SECRET_FETCH_MAX_BODY) return { error: "The body is too long (100 KB at most)" }

  return {
    secret: text("secret").trim(),
    url: text("url").trim(),
    method,
    headers,
    body: body && method !== "GET" ? body : null,
  }
}

/**
 * A bound origin from what the bot or user wrote: `https://host[:port]`, lower case, no path,
 * credentials, query or fragment. Null when it is not one. Pure.
 */
export function secretOrigin(raw: string): string | null {
  let url: URL

  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }

  if (url.protocol !== "https:" || url.username || url.password) return null

  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null

  return url.origin
}

/**
 * Whether `rawUrl` may carry the secret bound to `origin`: https, no credentials in it, and the
 * same scheme, host and port exactly (no subdomains, no lookalikes). Pure.
 */
export function onOrigin(rawUrl: string, origin: string): boolean {
  let url: URL

  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }

  if (url.protocol !== "https:" || url.username || url.password) return false

  return url.origin === origin
}

/** A request about to be sent: where, and with which headers. */
export interface SecretRequestParts {
  url: string
  headers: Record<string, string>
}

/**
 * Adds the secret where its placement says. A header replaces any the caller set under the same
 * name (in any case); a query parameter replaces one of the same name. Pure.
 */
export function injectSecret(
  request: SecretRequestParts,
  placement: SecretPlacement,
  value: string,
): SecretRequestParts {
  if (placement.kind === "query") {
    const url = new URL(request.url)

    url.searchParams.set(placement.param, value)

    return { url: url.toString(), headers: { ...request.headers } }
  }

  const headers: Record<string, string> = {}
  const target = placement.name.toLowerCase()

  for (const [name, headerValue] of Object.entries(request.headers)) {
    if (name.toLowerCase() !== target) headers[name] = headerValue
  }

  headers[placement.name] = placement.template.replace(SECRET_PLACEHOLDER, () => value)

  return { url: request.url, headers }
}

/** Base64 of UTF-8 text, standard alphabet. */
function base64(text: string): string {
  let binary = ""

  for (const byte of new TextEncoder().encode(text)) binary += String.fromCodePoint(byte)

  return btoa(binary)
}

/**
 * Every form of the value a response might echo: raw, URL-encoded (both ways), JSON-escaped,
 * base64 (standard, URL-safe, unpadded) and the full header value, longest first. Pure.
 */
export function secretForms(value: string, placement: SecretPlacement): string[] {
  const encoded = base64(value)

  const forms = new Set([
    value,
    encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(value))),
    new URLSearchParams({ v: value }).toString().slice(2),
    JSON.stringify(value).slice(1, -1),
    encoded,
    encoded.replaceAll("=", ""),
    encoded.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
  ])

  if (placement.kind === "header") {
    const header = placement.template.replace(SECRET_PLACEHOLDER, () => value)

    forms.add(header)
    forms.add(base64(header))
  }

  return [...forms].filter((form) => form.length > 0).toSorted((a, b) => b.length - a.length)
}

/** `text` with every form of the secret replaced by `REDACTED`. Pure. */
export function redactSecret(text: string, value: string, placement: SecretPlacement): string {
  let clean = text
  const forms = secretForms(value, placement)

  for (const form of forms) {
    if (!clean.includes(form)) continue

    const marker = form.length < REDACTED.length ? "[hidden]" : REDACTED
    const safe = marker.length <= form.length && !forms.some((secret) => marker.includes(secret))

    clean = clean.replaceAll(form, safe ? marker : "")
  }

  // Replacements can join fragments into another secret.
  for (;;) {
    const form = forms.find((secret) => clean.includes(secret))

    if (!form) break

    clean = clean.replaceAll(form, "")
  }

  return clean
}

/** `list_secrets` output: one line per secret, never a value. Pure. */
export function formatSecretList(secrets: readonly SecretSummary[]): string {
  if (secrets.length === 0) return "No secrets stored. Ask the user for one with request_secret."

  return secrets
    .map((secret) => `- ${secret.name}: ${secret.origin}, ${placementText(secret.placement)}`)
    .join("\n")
}

/** How a placement sends the secret, in words ("header Authorization: Bearer {value}"). Pure. */
export function placementText(placement: SecretPlacement): string {
  return placement.kind === "header"
    ? `header ${placement.name}: ${placement.template}`
    : `query parameter ${placement.param}`
}
