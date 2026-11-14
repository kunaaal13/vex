// Sign-ins the UserHub runs itself with an OAuth client registered ahead of time, for the
// native connectors (`native-connectors`): Gmail and Google Calendar sign in with one Google OAuth
// client (the Worker secrets `GOOGLE_AGENT_CLIENT_ID` and `GOOGLE_AGENT_CLIENT_SECRET`), each
// asking only for its own scopes.

import { z } from "zod"

/** Who issued a fixed OAuth client. */
export const OAuthClientIssuer = z.enum(["google"])

export type OAuthClientIssuer = z.infer<typeof OAuthClientIssuer>

/** A fixed client's credentials, from the Worker's secrets. */
export interface OAuthClientCredentials {
  clientId: string
  clientSecret: string
}

/**
 * The callback path every native connector's sign-in returns to. A registered client lists its
 * redirect URIs exactly, so the per-user agent path cannot be used; the Worker looks the user up
 * from the server id in `state` (`callbackOwnerKey`).
 */
export const FIXED_CLIENT_CALLBACK_PATH = "connectors/oauth/callback"

/** An issuer's OAuth endpoints and the extra parameters its authorization request needs. */
interface IssuerEndpoints {
  authorize: string
  token: string
  params: Record<string, string>
}

/**
 * Each issuer's endpoints. Google returns a refresh token only for offline access, and
 * `prompt=consent` makes it send one again when the user already granted access.
 */
export const ISSUER_ENDPOINTS = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    params: { access_type: "offline", prompt: "consent" },
  },
} satisfies Record<OAuthClientIssuer, IssuerEndpoints>

/** The authorization URL for one sign-in: code flow with PKCE (S256), `state` = `<nonce>.<serverId>`. */
export function authorizationUrl(input: {
  issuer: OAuthClientIssuer
  clientId: string
  redirectUri: string
  scopes: readonly string[]
  state: string
  codeChallenge: string
}): string {
  const endpoints = ISSUER_ENDPOINTS[input.issuer]
  const url = new URL(endpoints.authorize)

  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", input.clientId)
  url.searchParams.set("redirect_uri", input.redirectUri)
  url.searchParams.set("scope", input.scopes.join(" "))
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")

  for (const [name, value] of Object.entries(endpoints.params)) url.searchParams.set(name, value)

  return url.toString()
}

/** How long a started sign-in may take before its state is refused. */
export const SIGN_IN_WINDOW_MS = 10 * 60_000

/** Refresh an access token this long before it expires. */
export const REFRESH_MARGIN_MS = 60_000

/** Who the user asks to set up each issuer's client, named in the error when it is missing. */
export const ISSUER_SETUP = {
  google:
    "Google sign-in isn't set up on this Kriya yet. Add GOOGLE_AGENT_CLIENT_ID and GOOGLE_AGENT_CLIENT_SECRET to the Worker's secrets.",
} satisfies Record<OAuthClientIssuer, string>

/** The KV key that maps a fixed-client server id back to its user for the shared callback. */
export function callbackOwnerKey(serverId: string): string {
  return `mcp-callback:${serverId}`
}

/** A sign-in's `state`: its nonce and the server it is for. */
export interface SignInState {
  nonce: string
  serverId: string
}

/** Reads `state` (`<nonce>.<serverId>`); null when malformed. */
export function parseSignInState(state: string | null | undefined): SignInState | null {
  const [nonce, serverId, extra] = state?.split(".") ?? []

  return nonce && serverId && extra === undefined ? { nonce, serverId } : null
}
