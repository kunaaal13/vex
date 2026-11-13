import type { McpDirectoryEntry } from "@kriyabot/protocol/hub-socket"
import { z } from "zod"

/** The public MCP Registry (modelcontextprotocol.io): anyone can publish, so results are unvetted. */
export const MCP_REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers"

const cloudflare = (id: string, title: string, description: string): McpDirectoryEntry => ({
  id: `cloudflare-${id}`,
  title: `Cloudflare ${title}`,
  description,
  url: `https://${id}.mcp.cloudflare.com/mcp`,
  publisher: "Cloudflare",
  auth: "oauth",
  category: "cloudflare",
})

/** Which shelf each vendor server sits on (Cloudflare's servers have their own). */
type Shelf = NonNullable<McpDirectoryEntry["category"]>

const vendor = (
  id: string,
  title: string,
  url: string,
  description: string,
  category: Shelf,
): McpDirectoryEntry => ({ id, title, description, url, publisher: title, auth: "oauth", category })

/**
 * Official remote servers from their vendors. Each was checked to answer with an OAuth challenge
 * (or to be open) on 2026-11-06; GitHub has no self-registration, so it takes a token.
 */
export const FEATURED_MCP_SERVERS: readonly McpDirectoryEntry[] = [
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
