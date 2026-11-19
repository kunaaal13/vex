import type { McpDirectoryEntry, McpDirectorySkills } from "@vex/core/connectors/mcp/schema"
import { z } from "zod"

import { type NativeConnectorId, nativeUrl } from "../native/catalog"

/** The public MCP Registry (modelcontextprotocol.io): anyone can publish, so results are unvetted. */
export const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers"

/** Treg’s catalog connector, authorized by the user for their own Treg team. */
export const TREG_MCP_URL = "https://treg.to/mcp/v2/"

const cloudflare = (id: string, title: string, description: string): McpDirectoryEntry => ({
  id: `cloudflare-${id}`,
  title: `Cloudflare ${title}`,
  description,
  url: `https://${id}.mcp.cloudflare.com/mcp`,
  publisher: "Cloudflare",
  auth: "oauth",
  category: "cloudflare",
})

/** A connector Vex implements itself (`native-connectors`), on the Google shelf. */
const native = (id: NativeConnectorId, title: string, description: string): McpDirectoryEntry => ({
  id,
  title,
  description,
  url: nativeUrl(id),
  publisher: "Google",
  auth: "oauth",
  category: "google",
})

/** Which shelf each vendor server sits on (Cloudflare's servers have their own). */
type Shelf = NonNullable<McpDirectoryEntry["category"]>

function vendor(
  id: string,
  title: string,
  url: string,
  description: string,
  category: Shelf,
  skills?: McpDirectorySkills,
): McpDirectoryEntry {
  const entry: McpDirectoryEntry = {
    id,
    title,
    description,
    url,
    publisher: title,
    auth: "oauth",
    category,
  }

  if (skills) entry.skills = skills

  return entry
}

/** Skills from a vendor's GitHub repo (`owner/repo`), at a reviewed commit, under one folder. */
function github(
  slug: `${string}/${string}`,
  commit: string,
  path: string,
  names: string[],
): McpDirectorySkills {
  const [owner = "", repo = ""] = slug.split("/")

  return { owner, repo, commit, path, names }
}

/**
 * Official remote servers from their vendors. OAuth entries offer dynamic client registration,
 * PKCE S256 and an issuer matching their metadata URL. GitHub and Jina AI take a token instead.
 * Gmail and Google Calendar are Vex's own connectors on Google's public APIs (`kriya://`).
 * Vendor skills were read at the pinned commits on the same day.
 */
export const FEATURED_MCP_SERVERS: readonly McpDirectoryEntry[] = [
  native("gmail", "Gmail", "Search and read mail, write drafts, send and label."),
  native(
    "google-calendar",
    "Google Calendar",
    "Your calendars and events; add, change and delete events.",
  ),
  {
    id: "cloudflare-docs",
    title: "Cloudflare Docs",
    description: "Search Cloudflare's documentation. No sign-in.",
    url: "https://docs.mcp.cloudflare.com/mcp",
    publisher: "Cloudflare",
    auth: "none",
    category: "cloudflare",
  },
  cloudflare("bindings", "Bindings", "Workers, KV, R2, D1 and Hyperdrive in your account."),
  cloudflare("builds", "Builds", "Workers Builds: list builds and read their logs."),
  cloudflare("observability", "Observability", "Query your Workers' logs and analytics."),
  cloudflare("radar", "Radar", "Internet traffic trends, scans and outages."),
  cloudflare("browser", "Browser Rendering", "Fetch pages, take screenshots, convert to markdown."),
  cloudflare("ai-gateway", "AI Gateway", "Search your AI Gateway logs and prompts."),
  vendor(
    "linear",
    "Linear",
    "https://mcp.linear.app/mcp",
    "Issues, projects and documents.",
    "popular",
  ),
  vendor(
    "notion",
    "Notion",
    "https://mcp.notion.com/mcp",
    "Search, read and write pages.",
    "popular",
  ),
  vendor(
    "sentry",
    "Sentry",
    "https://mcp.sentry.dev/mcp",
    "Errors, issues and releases.",
    "developer",
  ),
  vendor(
    "atlassian",
    "Atlassian",
    "https://mcp.atlassian.com/v2/mcp",
    "Jira and Confluence.",
    "productivity",
  ),
  vendor(
    "stripe",
    "Stripe",
    "https://mcp.stripe.com",
    "Customers, payments and the Stripe docs.",
    "popular",
  ),
  vendor(
    "supabase",
    "Supabase",
    "https://mcp.supabase.com/mcp",
    "Projects, tables and SQL.",
    "popular",
  ),
  vendor(
    "neon",
    "Neon",
    "https://mcp.neon.tech/mcp",
    "Postgres projects, branches and SQL.",
    "developer",
  ),
  vendor(
    "vercel",
    "Vercel",
    "https://mcp.vercel.com",
    "Projects, deployments and logs.",
    "developer",
  ),
  vendor(
    "posthog",
    "PostHog",
    "https://mcp.posthog.com/mcp",
    "Product analytics, flags and errors.",
    "developer",
  ),
  vendor(
    "figma",
    "Figma",
    "https://mcp.figma.com/mcp",
    "Read designs and their context.",
    "popular",
  ),
  vendor(
    "canva",
    "Canva",
    "https://mcp.canva.com/mcp",
    "Find, create and edit designs.",
    "productivity",
  ),
  vendor(
    "paypal",
    "PayPal",
    "https://mcp.paypal.com/mcp",
    "Invoices, orders and transactions.",
    "productivity",
  ),
  vendor(
    "webflow",
    "Webflow",
    "https://mcp.webflow.com/mcp",
    "Sites, pages and CMS collections.",
    "productivity",
  ),
  vendor(
    "intercom",
    "Intercom",
    "https://mcp.intercom.com/mcp",
    "Conversations and contacts.",
    "productivity",
  ),
  vendor(
    "zapier",
    "Zapier",
    "https://mcp.zapier.com/api/v1/connect",
    "Run actions in the apps you set up in Zapier.",
    "productivity",
  ),
  vendor(
    "todoist",
    "Todoist",
    "https://ai.todoist.net/mcp",
    "Tasks, projects and due dates.",
    "productivity",
  ),
  vendor(
    "calendly",
    "Calendly",
    "https://mcp.calendly.com",
    "Availability, bookings and event types.",
    "productivity",
  ),
  vendor(
    "airtable",
    "Airtable",
    "https://mcp.airtable.com/mcp",
    "Bases, tables and records.",
    "productivity",
    github(
      "Airtable/skills",
      "812ee67f1fd3d76fb45ff8df40afaa0448602ba8",
      "plugins/airtable/skills",
      ["airtable-overview", "airtable-filters", "show-airtable-link"],
    ),
  ),
  vendor(
    "trello",
    "Trello",
    "https://mcp.trello.com/v1",
    "Boards, lists and cards.",
    "productivity",
  ),
  vendor(
    "clickup",
    "ClickUp",
    "https://mcp.clickup.com/mcp",
    "Tasks, lists and docs.",
    "productivity",
    github("clickup/clickup-plugin", "1846f89d19318f1a9856ef659b6f364b4e8cce56", "skills", [
      "daily-standup",
      "task-decomposition",
      "repeat-project",
    ]),
  ),
  vendor(
    "monday",
    "monday.com",
    "https://mcp.monday.com/mcp",
    "Boards, items and docs.",
    "productivity",
    github("mondaycom/skills", "b41be7f7b84134d0b074968482c70fc9e8e53418", "skills", [
      "task-management",
      "project-status-report",
      "board-setup",
      "docs-collaborator",
      "forms-builder",
    ]),
  ),
  vendor(
    "attio",
    "Attio",
    "https://mcp.attio.com/mcp",
    "CRM records, deals, notes and tasks.",
    "productivity",
    github("attio/ai-plugins", "1880c3485fd2748ddb96ddd0833a6bd7a1c0d876", "plugins/attio/skills", [
      "get-sales-context",
      "get-my-pipeline",
      "get-deal-context",
      "prepare-for-call",
      "analyze-call-recording",
      "draft-follow-up-email",
      "create-follow-up-task",
      "log-activity",
      "end-of-day",
      "humanize-text",
      "onboarding",
    ]),
  ),
  vendor(
    "typeform",
    "Typeform",
    "https://api.typeform.com/mcp",
    "Forms, responses and contacts.",
    "productivity",
  ),
  vendor(
    "jotform",
    "Jotform",
    "https://mcp.jotform.com",
    "Forms and their submissions.",
    "productivity",
  ),
  vendor(
    "mermaid-chart",
    "Mermaid Chart",
    "https://mcp.mermaidchart.com/mcp",
    "Create and edit Mermaid diagrams.",
    "productivity",
  ),
  vendor(
    "readwise",
    "Readwise",
    "https://mcp2.readwise.io/mcp",
    "Highlights and Reader documents.",
    "notes",
    github("readwiseio/readwise-skills", "2d1ce9627c611d24f510dfc2e05a123fa509d2f6", "skills", [
      "readwise-mcp",
      "build-persona",
      "triage",
      "reader-recap",
      "feed-catchup",
      "quiz",
    ]),
  ),
  vendor("coda", "Coda", "https://coda.io/apis/mcp", "Docs, pages and tables.", "notes"),
  vendor("craft", "Craft", "https://mcp.craft.do/my/mcp", "Documents and daily notes.", "notes"),
  vendor("mem", "Mem", "https://mcp.mem.ai/mcp", "Capture and search notes.", "notes"),
  vendor(
    "guru",
    "Guru",
    "https://mcp.api.getguru.com/mcp",
    "Your team's verified knowledge.",
    "notes",
  ),
  vendor(
    "granola",
    "Granola",
    "https://mcp.granola.ai/mcp",
    "Meeting notes and transcripts.",
    "meetings",
  ),
  vendor(
    "fireflies",
    "Fireflies",
    "https://api.fireflies.ai/mcp",
    "Transcripts, summaries and action items.",
    "meetings",
  ),
  vendor(
    "fathom",
    "Fathom",
    "https://api.fathom.ai/mcp",
    "Meeting transcripts and summaries.",
    "meetings",
  ),
  vendor(
    "otter",
    "Otter.ai",
    "https://mcp.otter.ai/mcp",
    "Meeting history and transcripts.",
    "meetings",
  ),
  vendor(
    "circleback",
    "Circleback",
    "https://app.circleback.ai/api/mcp",
    "Meetings, transcripts and action items.",
    "meetings",
  ),
  vendor(
    "plaud",
    "Plaud",
    "https://mcp.plaud.ai/mcp",
    "Recordings, transcripts and summaries.",
    "meetings",
  ),
  vendor(
    "firecrawl",
    "Firecrawl",
    "https://mcp.firecrawl.dev/v2/mcp-oauth",
    "Search the web and turn pages into markdown.",
    "research",
    github(
      "firecrawl/firecrawl-grok-plugin",
      "a6af1882b1839d57d46ef20f5d3c54a10f3ec448",
      "skills",
      [
        "firecrawl-search",
        "firecrawl-scrape",
        "firecrawl-map",
        "firecrawl-crawl",
        "firecrawl-interact",
      ],
    ),
  ),
  vendor(
    "exa",
    "Exa",
    "https://mcp.exa.ai/mcp/oauth",
    "Web search, page contents and deep research.",
    "research",
    github("exa-labs/exa-grok-plugin", "879fae0c814765c43f39ea8f56aae1d44e9d9bc8", "skills", [
      "exa-search",
    ]),
  ),
  vendor(
    "treg",
    "Treg",
    TREG_MCP_URL,
    "Look up SEO, social and company data. Calls can use your Treg team’s credits.",
    "research",
  ),
  vendor(
    "executor",
    "Executor",
    "https://mcp.executor.sh/mcp",
    "Use the tools from your Executor workspace. Add a custom server for your own endpoint.",
    "developer",
  ),
  {
    id: "parallel",
    title: "Parallel",
    description: "Web search and page extraction. No sign-in.",
    url: "https://mcp.parallel.ai/mcp",
    publisher: "Parallel",
    auth: "none",
    category: "research",
  },
  {
    id: "jina",
    title: "Jina AI",
    description: "Search the web and arXiv, read pages and PDFs.",
    url: "https://mcp.jina.ai/v1",
    publisher: "Jina AI",
    auth: "token",
    category: "research",
    tokenHint: "A Jina API key from jina.ai/api-dashboard",
  },
  {
    id: "deepwiki",
    title: "DeepWiki",
    description: "Ask about any public GitHub repo. No sign-in.",
    url: "https://mcp.deepwiki.com/mcp",
    publisher: "Cognition",
    auth: "none",
    category: "developer",
  },
  {
    id: "context7",
    title: "Context7",
    description: "Current library docs and code examples. No sign-in.",
    url: "https://mcp.context7.com/mcp",
    publisher: "Upstash",
    auth: "none",
    category: "developer",
    skills: github("upstash/context7", "5c4a4b43cd5010f5678c6fceac3dd16865112e67", "skills", [
      "context7-mcp",
    ]),
  },
  vendor(
    "huggingface",
    "Hugging Face",
    "https://huggingface.co/mcp?login",
    "Models, datasets, Spaces and papers.",
    "developer",
    github("huggingface/skills", "25910b3d0ba31a2ba102f901cdc9e008c278a69c", "hf-mcp", ["hf-mcp"]),
  ),
  {
    id: "github",
    title: "GitHub",
    description: "Repositories, issues and pull requests.",
    url: "https://api.githubcopilot.com/mcp/",
    publisher: "GitHub",
    auth: "token",
    category: "popular",
    tokenHint:
      "A fine-grained personal access token from github.com/settings/personal-access-tokens",
  },
]

/** A connection name from any title: lowercase, dashes, at most 32 characters. */
export function serverSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "")

  return slug || "server"
}

/** A field that reads as null when missing or of another type, so one odd entry never sinks the rest. */
const loose = <T extends z.ZodType>(schema: T) => schema.nullish().catch(null)

/** One way to reach a registry server. */
const RegistryRemote = loose(
  z.object({
    type: loose(z.string()),
    url: loose(z.string()),
    headers: loose(z.array(z.unknown())),
  }),
)

/** The parts of a registry `/v0/servers` response the directory reads. */
const RegistryResponse = z.object({
  servers: loose(
    z.array(
      loose(
        z.object({
          server: loose(
            z.object({
              name: loose(z.string()),
              title: loose(z.string()),
              description: loose(z.string()),
              remotes: loose(z.array(RegistryRemote)),
            }),
          ),
          _meta: loose(
            z.object({
              "io.modelcontextprotocol.registry/official": loose(
                z.object({ isLatest: loose(z.boolean()) }),
              ),
            }),
          ),
        }),
      ),
    ),
  ),
})

/** A registry remote we can connect as is: streamable HTTP, a fixed URL, no required headers. */
function usableUrl(remotes: readonly z.output<typeof RegistryRemote>[]): string | null {
  const usable = remotes.find(
    (remote) =>
      remote?.type === "streamable-http" &&
      !(remote.url ?? "").includes("{") &&
      !(remote.headers && remote.headers.length > 0),
  )

  return usable?.url || null
}

/**
 * A registry `/v0/servers` response → directory entries: latest versions with a usable remote only,
 * one per server name. Sign-in, if any, is found out on connect, so these are marked `oauth`.
 */
export function registryEntries(response: unknown): McpDirectoryEntry[] {
  const servers = RegistryResponse.safeParse(response).data?.servers ?? []
  const byName = new Map<string, McpDirectoryEntry>()

  for (const item of servers) {
    const server = item?.server
    const latest = item?.["_meta"]?.["io.modelcontextprotocol.registry/official"]?.isLatest === true
    const name = server?.name ?? ""
    const url = server?.remotes ? usableUrl(server.remotes) : null

    if (!latest || !name || !url || byName.has(name)) continue

    const title = server?.title || name.split("/").at(-1) || name

    byName.set(name, {
      id: serverSlug(title),
      title,
      description: server?.description ?? "",
      url,
      publisher: name,
      auth: "oauth",
    })
  }

  return [...byName.values()]
}
