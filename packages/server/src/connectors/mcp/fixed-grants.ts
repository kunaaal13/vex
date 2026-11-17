// The token half of a fixed-client sign-in (`mcp-oauth-clients`): PKCE, trading the code for
// tokens, and refreshing them. Runs in the UserHub; tokens never leave it.

import {
  ISSUER_ENDPOINTS,
  type OAuthClientCredentials,
  type OAuthClientIssuer,
} from "@vex/core/connectors/mcp/oauth-clients"
import { z } from "zod"

/** A token endpoint's answer: the access token, how long it lives, and maybe a refresh token. */
const TokenAnswer = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
})

/** Tokens as the hub keeps them (sealed): `expiresAt` in epoch milliseconds. */
export const GrantTokens = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  expiresAt: z.number(),
  scope: z.string().nullable(),
})

export type GrantTokens = z.infer<typeof GrantTokens>

/** The token endpoint refused the grant (revoked, expired or wrong client): sign in again. */
export class GrantRefusedError extends Error {}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** A random URL-safe value for a sign-in's nonce or PKCE verifier. */
export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** The S256 PKCE challenge for `verifier`. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))

  return base64Url(new Uint8Array(digest))
}

/** Posts a form to the issuer's token endpoint and parses the tokens it returns. */
async function requestTokens(
  issuer: OAuthClientIssuer,
  form: Record<string, string>,
  now: number,
): Promise<GrantTokens> {
  const response = await fetch(ISSUER_ENDPOINTS[issuer].token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form),
  })

  // A 400 or 401 means the grant itself is no good; anything else may pass.
  if (response.status === 400 || response.status === 401) {
    throw new GrantRefusedError(`The ${issuer} sign-in was refused (${response.status})`)
  }

  if (!response.ok) throw new Error(`The ${issuer} token endpoint answered ${response.status}`)

  const answer = TokenAnswer.parse(await response.json())

  return {
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token ?? null,
    expiresAt: now + (answer.expires_in ?? 3600) * 1000,
    scope: answer.scope ?? null,
  }
}

/** Trades an authorization code (with its PKCE verifier) for tokens. */
export function exchangeCode(input: {
  issuer: OAuthClientIssuer
  credentials: OAuthClientCredentials
  code: string
  verifier: string
  redirectUri: string
  now: number
}): Promise<GrantTokens> {
  return requestTokens(
    input.issuer,
    {
      grant_type: "authorization_code",
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      client_id: input.credentials.clientId,
      client_secret: input.credentials.clientSecret,
    },
    input.now,
  )
}

/** A fresh access token for `tokens`; keeps the refresh token when the issuer sends none back. */
export async function refreshGrant(input: {
  issuer: OAuthClientIssuer
  credentials: OAuthClientCredentials
  tokens: GrantTokens
  now: number
}): Promise<GrantTokens> {
  const { refreshToken } = input.tokens

  if (!refreshToken) throw new GrantRefusedError(`The ${input.issuer} sign-in has no refresh token`)

  const fresh = await requestTokens(
    input.issuer,
    {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: input.credentials.clientId,
      client_secret: input.credentials.clientSecret,
    },
    input.now,
  )

  return { ...fresh, refreshToken: fresh.refreshToken ?? refreshToken }
}
