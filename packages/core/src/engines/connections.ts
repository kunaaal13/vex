import type { ApiKeyProvider, PresetProvider } from "@vex/core/vault/key-schema"

import type { LoginEngineId } from "./login-schema"
import { PRESETS, type ProviderPreset } from "./presets"

/**
 * The providers the add-a-connection screen offers, grouped the way people buy them. Every row
 * names what it takes to connect: a pasted key, a sign-in Vex drives, or the reason it cannot be
 * connected yet. A row never looks ready for a flow that does not exist.
 */

/** One section of the screen. `custom` holds the user's own endpoint, so it has no catalog rows. */
export type ConnectionGroup = "subscription" | "coding-plan" | "api-key" | "custom"

export interface ConnectionGroupInfo {
  id: ConnectionGroup
  title: string
  description: string
}

/** The screen's sections, in order. */
export const CONNECTION_GROUPS: readonly ConnectionGroupInfo[] = [
  {
    id: "subscription",
    title: "Plans",
    description: "A subscription you already pay for, signed in on the provider's own site.",
  },
  {
    id: "coding-plan",
    title: "Coding plans",
    description: "A plan you already pay for that also gives you an API key.",
  },
  {
    id: "api-key",
    title: "API keys",
    description: "A key billed by use. It is sent only to the provider's own address.",
  },
  {
    id: "custom",
    title: "Your own endpoint",
    description: "Any OpenAI-compatible HTTPS endpoint.",
  },
]

interface ConnectionBase {
  /** The provider's id, which is also its logo key. */
  id: string
  label: string
  vendor: string
  group: Exclude<ConnectionGroup, "custom">
  /** What the row promises in one line: where a key goes, or why it cannot be added. */
  hint: string
  /** Listed only under Advanced, the way the page already hides a niche provider. */
  advanced?: true
}

/** One provider: a key to paste, a credential behind a sign-in, or a row that explains itself. */
export type Connection =
  | (ConnectionBase & { kind: "key"; provider: PresetProvider })
  | (ConnectionBase & {
      kind: "credential"
      provider: ApiKeyProvider
      /** The CLI sign-in that also produces this credential, when Vex drives one. */
      signIn: LoginEngineId | null
      enrollmentPaused?: true
    })
  | (ConnectionBase & { kind: "declared" })

/** `https://api.groq.com/openai/v1` → `api.groq.com`: the one host a preset's key is sent to. */
function hostOf(baseUrl: string): string {
  return new URL(baseUrl).host
}

const SUBSCRIPTIONS: readonly Connection[] = [
  {
    id: "claude-auth",
    label: "Claude",
    vendor: "Anthropic",
    group: "subscription",
    kind: "credential",
    provider: "claude-auth",
    signIn: "claude-code",
    enrollmentPaused: true,
    hint: "Hosted plan sign-in is paused. You can add an Anthropic API key.",
  },
  {
    id: "codex-auth",
    label: "Codex",
    vendor: "OpenAI",
    group: "subscription",
    kind: "credential",
    provider: "codex-auth",
    signIn: "codex",
    hint: "Runs Codex on your ChatGPT plan.",
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    vendor: "GitHub",
    group: "subscription",
    kind: "declared",
    hint: "Vex has no GitHub Copilot sign-in, so a Copilot seat cannot run a bot here yet.",
  },
  {
    id: "supergrok",
    label: "SuperGrok",
    vendor: "xAI",
    group: "subscription",
    kind: "declared",
    hint: "Vex cannot sign in to SuperGrok yet. An xAI API key under API keys works today.",
  },
]

/**
 * Connections with extra setup and providers that cannot use the preset key form.
 */
const OTHER_KEYS: readonly Connection[] = [
  {
    id: "bedrock",
    label: "Amazon Bedrock",
    vendor: "Amazon",
    group: "api-key",
    kind: "declared",
    hint: "Bedrock wants AWS-signed requests, and Vex only sends bearer keys today, so there is nothing to paste yet.",
  },
  {
    id: "cloudflare-gateway",
    label: "Cloudflare AI Gateway",
    vendor: "Cloudflare",
    group: "api-key",
    kind: "credential",
    provider: "cloudflare-gateway",
    signIn: null,
    hint: "Use a Cloudflare API token with Workers AI Read. Third-party models use Unified Billing.",
  },
  {
    id: "neon-gateway",
    label: "Neon AI Gateway",
    vendor: "Neon",
    group: "api-key",
    kind: "declared",
    hint: "Vex has no address for Neon's gateway that it has reached, so the row stays unconnectable.",
  },
  {
    id: "ramp-router",
    label: "Ramp Router",
    vendor: "Ramp",
    group: "api-key",
    kind: "declared",
    hint: "Vex has no address for Ramp Router that it has reached, so the row stays unconnectable.",
  },
  {
    id: "typesafe",
    label: "TypeSafe",
    vendor: "TypeSafe",
    group: "api-key",
    kind: "credential",
    provider: "typesafe",
    signIn: null,
    advanced: true,
    hint: "Optional fallback when no shared TypeSafe key is configured.",
  },
]

/**
 * A key row for every preset the Worker can reach. A loopback preset is left out: its server runs
 * on the user's machine, which the Worker cannot reach, so offering it would fail on the first turn.
 */
function presetConnections(): Connection[] {
  const rows: Connection[] = []

  for (const preset of PRESETS) {
    if (preset.local) continue

    rows.push({
      id: preset.id,
      label: preset.label,
      vendor: preset.vendor,
      group: preset.group,
      kind: "key",
      provider: preset.id,
      hint: connectionHint(preset),
    })
  }

  return rows
}

function connectionHint(preset: ProviderPreset): string {
  if (preset.id === "vercel-gateway")
    return "Use a Gateway or Token Pass key for ai-gateway.vercel.sh. Token Pass keys need a featured model."

  if (preset.id === "opencode-zen") return "Use a pay-as-you-go Console key from opencode.ai."

  if (preset.id === "opencode-go")
    return "Use a Console key for an active Go plan from opencode.ai."

  return `Your key goes to ${hostOf(preset.baseUrl)}.`
}

const GROUP_ORDER = new Map(CONNECTION_GROUPS.map((group, index) => [group.id, index]))

/** Section order first, then the label, so a group reads alphabetically and a new row lands in place. */
function byGroupThenLabel(a: Connection, b: Connection): number {
  const rank = (GROUP_ORDER.get(a.group) ?? 0) - (GROUP_ORDER.get(b.group) ?? 0)

  return rank === 0 ? a.label.localeCompare(b.label) : rank
}

/** Every provider the screen lists, in section order. */
export const CONNECTIONS: readonly Connection[] = [
  ...SUBSCRIPTIONS,
  ...OTHER_KEYS,
  ...presetConnections(),
].toSorted(byGroupThenLabel)
