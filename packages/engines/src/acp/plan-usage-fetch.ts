import {
  claudePlanToken,
  codexPlanToken,
  parseClaudeUsage,
  parseCodexUsage,
  type PlanToken,
} from "@vex/core/engines/plan-usage"
import type { PlanUsage } from "@vex/core/engines/plan-usage-schema"
import { z } from "zod"

/** Claude's plan usage, read with the subscription's own OAuth token. Undocumented. */
const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"

/** Codex's plan usage, read with the ChatGPT sign-in's token. Undocumented. */
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"

/** The Claude Code version the sandbox runs; the endpoint answers 429 without a Claude Code agent. */
const CLAUDE_CODE_AGENT = "claude-code/2.1.319"

/** A slow vendor never holds the sidebar up. */
const TIMEOUT_MS = 8000

/** What a usage read found, before it is stamped with the engine and time. */
type UsageRead = Pick<PlanUsage, "status" | "plan" | "windows" | "lines">

const failed = (status: "signed-out" | "stale" | "error", plan: string | null): UsageRead => ({
  status,
  plan,
  windows: [],
  lines: [],
})

const CodexApiKeyLogin = z.object({
  OPENAI_API_KEY: z.string().min(1),
  tokens: z.null().optional(),
})

/** A CLI authenticated with an API key has no subscription plan to display. */
function isCodexApiKeyLogin(auth: string): boolean {
  try {
    return CodexApiKeyLogin.safeParse(JSON.parse(auth)).success
  } catch {
    return false
  }
}

/** A usage endpoint's answer: its JSON, or a refused token (the CLI renews it on its next turn). */
type Answer = { kind: "body"; body: unknown } | { kind: "stale" }

/** GETs a usage endpoint; throws on any other failure. */
async function read(url: string, headers: Headers): Promise<Answer> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })

  if (response.status === 401 || response.status === 403) return { kind: "stale" }

  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  return { kind: "body", body: await response.json() }
}

/** Claude Code's plan usage from its sealed `.credentials.json`. Never refreshes the token. */
export async function readClaudeUsage(credentials: string, now: number): Promise<UsageRead> {
  const token: PlanToken | null = claudePlanToken(credentials)

  if (!token) return failed("error", null)

  // Renewing would spend the single-use refresh token the CLI owns; wait for its next turn.
  if (token.expiresAt !== null && token.expiresAt <= now) return failed("stale", token.plan)

  try {
    const answer = await read(
      CLAUDE_USAGE_URL,
      new Headers({
        Authorization: `Bearer ${token.accessToken}`,
        Accept: "application/json",
        "anthropic-beta": "oauth-2025-04-20",
        "User-Agent": CLAUDE_CODE_AGENT,
      }),
    )

    if (answer.kind === "stale") return failed("stale", token.plan)

    return { status: "ok", plan: token.plan, ...parseClaudeUsage(answer.body, now) }
  } catch {
    return failed("error", token.plan)
  }
}

/** Codex's plan usage from its sealed `auth.json`. An API-key-only login has no plan. */
export async function readCodexUsage(auth: string, now: number): Promise<UsageRead> {
  const token = codexPlanToken(auth)

  if (!token) return failed(isCodexApiKeyLogin(auth) ? "signed-out" : "error", null)

  try {
    const headers = new Headers({
      Authorization: `Bearer ${token.accessToken}`,
      Accept: "application/json",
      "User-Agent": "Vex",
    })

    if (token.accountId) headers.set("ChatGPT-Account-Id", token.accountId)

    const answer = await read(CODEX_USAGE_URL, headers)

    if (answer.kind === "stale") return failed("stale", null)

    const { windows, lines, plan } = parseCodexUsage(answer.body, now)

    return { status: "ok", plan, windows, lines }
  } catch {
    return failed("error", null)
  }
}
