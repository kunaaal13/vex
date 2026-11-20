import { z } from "zod"

import { desktopBridge } from "@/shared/lib/desktop"
import { clearWebNotifications } from "@/shared/lib/web-notifications"

import { forgetSession } from "./session"

/** What an auth call answers: nothing on success, else the reason. */
export interface AuthResult {
  error: { message: string } | null
}

/** What the API reports after ending a session: whether a credential was actually removed. */
const SignOutResponse = z.object({ signedOut: z.boolean() })

/**
 * Ends the session here and in Vex, which also revokes it at WorkOS. Nothing counts as signed out
 * unless Vex answered and named a credential it removed.
 */
export async function signOut(): Promise<AuthResult> {
  const response = await fetch("/api/auth/sign-out", { method: "POST" })

  if (!response.ok) return { error: { message: `Vex answered ${response.status}. Try again.` } }

  const body = SignOutResponse.safeParse(await response.json().catch(() => null))

  if (!body.success) return { error: { message: "Vex answered without ending the session." } }

  if (!body.data.signedOut) return { error: { message: "That session had already ended." } }

  forgetSession()

  if (!desktopBridge()) await clearWebNotifications().catch(() => undefined)

  return { error: null }
}

/** A random nonce binding one browser sign-in to the app that started it. */
export function newHandoffNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))

  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** Hashes the verifier without sending it through the browser. */
export async function handoffChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))

  return btoa(String.fromCodePoint(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/**
 * Redeems a browser-returned ticket with the verifier held by this app. Vex keeps the session
 * token in the main process (`set-auth-token`), so nothing here receives it.
 */
export async function collectHandoff(ticket: string, verifier: string): Promise<"complete" | null> {
  const response = await fetch("/api/desktop/handoff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket, verifier }),
  })

  if (!response.ok) return null

  forgetSession()

  return "complete"
}
