import { vexMarkSvg } from "@vex/core/brand/mark"
import { isOwnKeyOf } from "@vex/core/utils/guards"

/** The OAuth consent page an MCP client sends the user to. Pure: HTML from escaped values. */

/** What the page shows, from the OAuth library's `describeConsent`. */
export interface ConsentFacts {
  clientName: string
  clientDomain?: string | null | undefined
  redirectHost: string
  redirectIsLoopback: boolean
  scope: readonly string[]
}

/** What each scope lets the app do, in the user's words. */
export const SCOPE_TEXT = {
  "kriyabot:read": "See your bots, rooms, chats and inbox",
  "kriyabot:act": "Message your bots and rooms, answer approval cards and run routines, as you",
} satisfies Record<string, string>

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The consent page: who is asking, where access goes, and which scopes to grant. */
export function consentPage(facts: ConsentFacts, handle: string, email: string): string {
  const name = escape(facts.clientName)

  const origin = facts.clientDomain
    ? `Published by <strong>${escape(facts.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified."

  const local = facts.redirectIsLoopback
    ? `<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>`
    : ""

  const scopes = facts.scope
    .map(
      (scope) =>
        `<label><input type="checkbox" name="scope" value="${escape(scope)}" checked> ${escape(isOwnKeyOf(SCOPE_TEXT, scope) ? SCOPE_TEXT[scope] : scope)}</label>`,
    )
    .join("")

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect ${name} to Vex</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
  :root { color-scheme: light dark; --bg: #fafafa; --card: #fff; --fg: #18181b; --muted: #71717a; --border: #e4e4e7; --primary: #18181b; --on-primary: #fff; --warn: #b45309; }
  @media (prefers-color-scheme: dark) { :root { --bg: #09090b; --card: #18181b; --fg: #fafafa; --muted: #a1a1aa; --border: #27272a; --primary: #fafafa; --on-primary: #18181b; --warn: #f59e0b; } }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, sans-serif; padding: 16px; }
  main { width: 100%; max-width: 420px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; display: grid; gap: 14px; }
  h1 { font-size: 18px; margin: 0; }
  p { margin: 0; color: var(--muted); }
  .warn { color: var(--warn); }
  fieldset { border: 1px solid var(--border); border-radius: 12px; padding: 10px 14px; display: grid; gap: 8px; margin: 0; }
  legend { padding: 0 4px; font-size: 13px; color: var(--muted); }
  label { display: flex; gap: 8px; align-items: flex-start; }
  .actions { display: flex; gap: 8px; justify-content: flex-end; }
  button { font: inherit; border-radius: 10px; padding: 8px 14px; border: 1px solid var(--border); background: transparent; color: var(--fg); cursor: pointer; }
  button[value=approve] { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
</style>
<main>
  ${vexMarkSvg(48)}
  <h1>Connect ${name} to Vex?</h1>
  <p>${origin} Access goes to <strong>${escape(facts.redirectHost)}</strong>, for ${escape(email)}.</p>
  ${local}
  <form method="post">
    <input type="hidden" name="handle" value="${escape(handle)}">
    <fieldset><legend>It may</legend>${scopes}</fieldset>
    <p style="margin-top:10px">Bots still ask before changing anything; their cards wait in your inbox.</p>
    <div class="actions" style="margin-top:14px">
      <button name="decision" value="deny">Deny</button>
      <button name="decision" value="approve">Allow</button>
    </div>
  </form>
</main>
</html>`
}
