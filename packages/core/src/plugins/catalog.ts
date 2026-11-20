import type { ConnectionGroupInfo } from "../engines/connections"
import type { PluginRow } from "./schema"

/**
 * The Plugins screen's catalog: one row per Composio toolkit, in the same four sections the
 * provider catalog uses. Rows are built from what Composio publishes, so adding an app needs no
 * change here; only the words the row says, which depend on how the app is connected.
 */

/** One toolkit as the hub knows it: what Composio publishes, plus this person's connection state. */
export interface PluginToolkit {
  /** The toolkit slug. */
  id: string
  name: string
  /** An absolute https logo URL, or null. */
  logo: string | null
  /** Auth method names as Composio publishes them (`OAUTH2`, `API_KEY`, …). */
  authSchemes: readonly string[]
  /** True when the toolkit needs no account at all. */
  noAuth: boolean
  /** `enabled: false` when the session's own filters leave this toolkit out. */
  enabled: boolean
  /** A connected account that is active. */
  connected: boolean
  /** A connected account that exists but has not finished its Connect Link. */
  pending: boolean
  /** The provider reports this account once connected but now needs a new link. */
  disconnected?: boolean
}

/**
 * The sections, in the order the screen shows them. A plugin is grouped by how it is connected,
 * which is its own question: an app you sign in to, or one that hands over a key.
 */
export const PLUGIN_GROUPS: readonly ConnectionGroupInfo[] = [
  {
    id: "subscription",
    title: "Sign-in apps",
    description: "Apps you connect by signing in on the app's own site.",
  },
  {
    id: "api-key",
    title: "Key apps",
    description: "Apps you connect with a key or token from the app.",
  },
]

/** Section order first, then the label, so a group reads alphabetically and a new row lands in place. */
const GROUP_ORDER = new Map(PLUGIN_GROUPS.map((group, index) => [group.id, index]))

/** A scheme whose credential is a sign-in on the app's own site rather than a pasted key. */
const SIGN_IN_SCHEME = /oauth|dcr|saml|oidc/i

/**
 * Which section a toolkit lands in, from how its credential is obtained: a sign-in belongs with
 * the subscriptions, and anything else (a pasted key, or no account at all) with the API keys.
 */
export function pluginGroupOf(authSchemes: readonly string[]): PluginRow["group"] {
  return authSchemes.some((scheme) => SIGN_IN_SCHEME.test(scheme)) ? "subscription" : "api-key"
}

/** An absolute https logo, or null: Composio's field is free-form and a relative path is no logo. */
function logoOf(logo: string | null): string | null {
  if (!logo) return null

  try {
    return new URL(logo).protocol === "https:" ? logo : null
  } catch {
    return null
  }
}

/** The row a toolkit becomes: its section, its state, and the one line it shows. */
export function pluginRowOf(toolkit: PluginToolkit): PluginRow {
  const group = pluginGroupOf(toolkit.authSchemes)
  const schemed = toolkit.authSchemes.length > 0

  return {
    id: toolkit.id,
    label: toolkit.name,
    group,
    logo: logoOf(toolkit.logo),
    ...pluginStateOf(toolkit, schemed),
  }
}

/** A row's state and the sentence that explains it: every combination says what happens next. */
function pluginStateOf(
  toolkit: PluginToolkit,
  schemed: boolean,
): Pick<PluginRow, "state" | "hint" | "reconnect"> {
  const { name } = toolkit

  if (!toolkit.enabled) {
    return {
      state: "unavailable",
      hint: `${name} is not in this account's session, so its tools cannot run here.`,
    }
  }

  if (toolkit.connected) {
    return {
      state: "connected",
      hint: `${name} is connected. Its tools reach a bot once that bot may use this plugin.`,
    }
  }

  if (toolkit.pending) {
    return {
      state: "sign-in-started",
      hint: `Finish signing in to ${name} in the browser you opened. This row turns connected when you do.`,
    }
  }

  if (toolkit.noAuth) {
    return {
      state: "ready",
      hint: `${name} needs no account. Its tools work as soon as a bot may use this plugin.`,
    }
  }

  if (!schemed) {
    return {
      state: "unavailable",
      hint: `Composio lists ${name} without an auth method, so Vex has no link to start for it yet.`,
    }
  }

  if (toolkit.disconnected) {
    return {
      state: "connectable",
      reconnect: true,
      hint: `Reconnect ${name} to restore access for your bots.`,
    }
  }

  if (pluginGroupOf(toolkit.authSchemes) === "subscription") {
    return {
      state: "connectable",
      hint: `Sign in on ${name}'s own site. Composio keeps the credential, and Vex never sees it.`,
    }
  }

  return {
    state: "connectable",
    hint: `Connect ${name} through a Composio link that collects the key it asks for.`,
  }
}

/** One section with the rows that belong in it. */
export interface PluginSection {
  group: ConnectionGroupInfo
  rows: PluginRow[]
}

/** Rows grouped in section order, alphabetically within a section. Empty sections are left out. */
export function pluginSections(rows: readonly PluginRow[]): PluginSection[] {
  const sorted = rows.toSorted((a, b) => {
    const rank = (GROUP_ORDER.get(a.group) ?? 0) - (GROUP_ORDER.get(b.group) ?? 0)

    return rank === 0 ? a.label.localeCompare(b.label) : rank
  })
  const sections: PluginSection[] = []

  for (const row of sorted) {
    const last = sections.at(-1)

    if (last && last.group.id === row.group) {
      last.rows.push(row)
      continue
    }

    const group = PLUGIN_GROUPS.find((entry) => entry.id === row.group)

    if (group) sections.push({ group, rows: [row] })
  }

  return sections
}
