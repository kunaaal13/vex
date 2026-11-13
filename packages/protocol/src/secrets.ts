import { z } from "zod"

/** A secret's name: what the bot calls it in `secret_fetch` (`openweather`, `github-token`). */
export const SecretName = z
  .string()
  .trim()
  .regex(/^[a-z0-9][\w-]{0,63}$/i, "Use 1-64 letters, digits, - or _")

export type SecretName = z.infer<typeof SecretName>

/** The `{value}` placeholder a header template carries exactly once. */
export const SECRET_PLACEHOLDER = "{value}"

/**
 * How the secret goes into a request: a header built from a template (`Bearer {value}`), or a
 * query parameter set to the value.
 */
export const SecretPlacement = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("header"),
    name: z.string().regex(/^[A-Za-z0-9-]{1,64}$/, "Not a header name"),
    template: z
      .string()
      .max(200)
      .refine(
        (template) => template.split(SECRET_PLACEHOLDER).length === 2,
        `Put ${SECRET_PLACEHOLDER} in the template exactly once`,
      ),
  }),
  z.object({
    kind: z.literal("query"),
    param: z.string().regex(/^[\w.-]{1,64}$/, "Not a query parameter name"),
  }),
])

export type SecretPlacement = z.infer<typeof SecretPlacement>

/** What `request_secret` asks for: a named secret bound to one HTTPS origin. Holds no value. */
export const SecretRequest = z.object({
  name: SecretName,
  /** `https://host[:port]`; `secret_fetch` sends the secret to this origin only. */
  origin: z.string().max(300),
  placement: SecretPlacement,
  /** One line on what the bot needs it for, shown on the card. */
  purpose: z.string().trim().min(1).max(300),
})

export type SecretRequest = z.infer<typeof SecretRequest>

/** A stored secret as the user and the bot see it: never the value. */
export const SecretSummary = z.object({
  name: SecretName,
  origin: z.string(),
  placement: SecretPlacement,
  purpose: z.string(),
  createdAt: z.int(),
  updatedAt: z.int(),
})

export type SecretSummary = z.infer<typeof SecretSummary>

/** Shortest value accepted: shorter ones would turn ordinary words in responses into redactions. */
export const SECRET_MIN_LENGTH = 8

/** A secret's value as typed by the user. */
export const SecretValue = z.string().trim().min(SECRET_MIN_LENGTH).max(4000)

/** The user's answer to a `request_secret` card: the value, straight to the BotAgent. */
export const ProvideSecretInput = z.object({ cardId: z.string().min(1), value: SecretValue })

export type ProvideSecretInput = z.infer<typeof ProvideSecretInput>

/** A new value for a stored secret, keeping its origin and placement (bot settings → Replace). */
export const ReplaceSecretInput = z.object({ name: SecretName, value: SecretValue })

export type ReplaceSecretInput = z.infer<typeof ReplaceSecretInput>

export const SecretNameInput = z.object({ name: SecretName })

export type SecretNameInput = z.infer<typeof SecretNameInput>
