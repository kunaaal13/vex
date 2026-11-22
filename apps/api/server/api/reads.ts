import { botAgentName } from "@vex/core/auth/access"
import { legacyAvatar } from "@vex/core/bots/avatars"
import {
  ConnectMcpServerInput,
  DisconnectMcpServerInput,
  McpCredentialErrorMessage,
  SearchMcpDirectoryInput,
} from "@vex/core/connectors/mcp/schema"
import { ModelFacts } from "@vex/core/engines/models-schema"
import { WriteUserMemoryInput } from "@vex/core/memory/schema"
import type { NotificationSettings } from "@vex/core/notify/schema"
import { ListPermissionAuditsInput, StandingPermission } from "@vex/core/protocol/permissions"
import type { Routine } from "@vex/core/routines/schema"
import { TemplateListing } from "@vex/core/templates/template-schema"
import { errorMessage } from "@vex/core/utils/errors"
import { SecretSummary } from "@vex/core/vault/schema"
import { posthogAccountConfig } from "@vex/server/analytics/posthog"
import { roleOf, saveOnboarding, setAccountName } from "@vex/server/auth/accounts"
import { WORKOS_SESSION_COOKIE, securityWidgetToken } from "@vex/server/auth/workos"
import { getAgentByName } from "agents"
import { Hono } from "hono"
import { getCookie } from "hono/cookie"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"

import { setLandingHint } from "../auth/landing-cookie"
import { cloudCliConfigured } from "./cli-backend"
import { type ApiEnv, userBot, userHub, validate } from "./context"

/** A bot id in the path. */
const BotParam = z.object({ botId: z.coerce.number().int().positive() })

/** A project id in the path. */
const ProjectParam = z.object({ projectId: z.coerce.number().int().positive() })

/** A runner id in the path. */
const RunnerParam = z.object({ runnerId: z.string().min(1) })

/** A commitment id in the path. */
const CommitmentParam = z.object({ id: z.string().min(1) })

/** A new display name: trimmed, present, short, and never an email address. */
const AccountNameInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((value) => !value.includes("@"), "Use a display name, not an email address."),
})

const OnboardingInput = z.object({
  status: z.enum(["later", "skipped", "complete"]),
  name: AccountNameInput.shape.name.optional(),
  step: z.enum(["name", "computer"]).optional(),
})

/** One bot's routines on the overview, or why they could not be read. */
export interface BotRoutinesOverview {
  botId: number
  name: string
  routines: Routine[] | null
  error: string | null
}

/** USER.md as the settings editor sees it; `updatedAt` is null until it is first written. */
export interface UserMemory {
  body: string
  updatedAt: number | null
}

/** What a revision-checked save returns: the saved file, or the newer one it would overwrite. */
export type WriteUserMemoryResult =
  | { status: "saved"; memory: UserMemory }
  | { status: "conflict"; memory: UserMemory }

/**
 * `/api/v1`: the signed-in user's reads and the few writes the editor needs. Live changes still
 * arrive over the hub, bot and room sockets; these fill the query cache.
 */
export const v1 = new Hono<ApiEnv>()
  .post("/account/credential-rotation", async (c) => {
    try {
      const hub = await userHub(c.env, c.get("user"))

      return c.json(await hub.verifyCredentialRotation())
    } catch {
      throw new HTTPException(503, { message: "Could not verify stored credentials. Try again." })
    }
  })
  .post("/account/security-token", async (c) => {
    const token = await securityWidgetToken(c.env, c.get("user").id)

    return c.json({ token })
  })
  .get("/session", async (c) => {
    const user = c.get("user")
    const storedOnboarding = user.onboarding
    const onboarding =
      storedOnboarding === "later-name" || storedOnboarding === "later-computer"
        ? "later"
        : storedOnboarding
    const onboardingStep: "name" | "computer" | undefined =
      storedOnboarding === "later-name"
        ? "name"
        : storedOnboarding === "later-computer"
          ? "computer"
          : undefined

    if (!c.req.header("Authorization") && getCookie(c, WORKOS_SESSION_COOKIE)) {
      setLandingHint(c, c.env.VEX_ORIGIN, c.get("sessionTokenHash"))
    }

    const [role, cloudCliAvailable, analytics] = await Promise.all([
      roleOf(c.env.DB, user.id),
      cloudCliConfigured(() => c.env.SANDBOX.getByName("worker:cli-backend").hasCliBackend()),
      posthogAccountConfig(c.env, user.id).catch(() => null),
    ])

    return c.json({
      id: user.id,
      email: user.email,
      name: user.name,
      onboarding,
      onboardingStep,
      role,
      cloudCliAvailable,
      analytics,
    })
  })
  .patch("/account/onboarding", validate("json", OnboardingInput), async (c) => {
    const { status, name, step } = c.req.valid("json")

    await saveOnboarding(
      c.env.DB,
      c.get("user").id,
      status === "later" && step ? `later-${step}` : status,
      name,
    )

    return c.json({ saved: true })
  })
  .patch("/account/name", validate("json", AccountNameInput), async (c) => {
    const { name } = c.req.valid("json")
    const updated = await setAccountName(c.env.DB, c.get("user").id, name)

    if (!updated) throw new HTTPException(404, { message: "Account not found." })

    return c.json({ name })
  })
  .get("/bots", async (c) => {
    const bots = await (await userHub(c.env, c.get("user"))).listBots()

    // Older desktops know the assistant by its former wire kind and draw faces, not orbs.
    if (c.req.header("Origin") === "app://kriyabot") {
      return c.json(
        bots.map((bot) => ({
          ...bot,
          kind: bot.kind === "vector" ? "karta" : bot.kind,
          avatar: legacyAvatar(bot.avatar),
        })),
      )
    }

    return c.json(bots)
  })
  .get("/rooms", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listRooms()))
  .get("/projects", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listProjects()))
  .get("/projects/:projectId/chats", validate("param", ProjectParam), async (c) => {
    const { projectId } = c.req.valid("param")

    return c.json(await (await userHub(c.env, c.get("user"))).projectChats({ projectId }))
  })
  .get("/inbox", async (c) => c.json(await (await userHub(c.env, c.get("user"))).inbox()))
  .get("/desk", async (c) => c.json(await (await userHub(c.env, c.get("user"))).desk()))
  .get("/runners", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listRunners()))
  .get("/managed-computer", async (c) =>
    c.json(await c.env.RUNNER_HUB.getByName(c.get("user").id).getManagedComputer()),
  )
  .get("/plan-usage", async (c) => c.json(await (await userHub(c.env, c.get("user"))).planUsage()))
  .get("/skills", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listSkills()))
  .get("/people", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listPeople()))
  .get("/api-keys", async (c) => c.json(await (await userHub(c.env, c.get("user"))).listApiKeys()))
  .get("/custom-provider", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).customProvider()),
  )
  .get("/browser-sites", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).listBrowserSites()),
  )
  .get("/templates", async (c) => {
    const templates = await (await userHub(c.env, c.get("user"))).listTemplates()

    // Older desktops draw faces, not orbs.
    if (c.req.header("Origin") === "app://kriyabot") {
      return c.json(
        templates.map((template) => ({
          ...template,
          avatar: legacyAvatar(template.avatar),
        })),
      )
    }

    return c.json(templates)
  })
  .get(
    "/plugins",
    validate("query", z.object({ q: z.string().trim().max(64).optional() })),
    async (c) =>
      c.json(
        await (await userHub(c.env, c.get("user"))).listPlugins({ search: c.req.valid("query").q }),
      ),
  )
  .get("/plugins/credit", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).includedConnectorCredit()),
  )
  .get("/mcp-servers", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).listMcpServers()),
  )
  .post("/mcp-servers", validate("json", ConnectMcpServerInput), async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    try {
      return c.json(await hub.connectMcpServer(c.req.valid("json")), 201)
    } catch (cause) {
      const failure = McpCredentialErrorMessage.safeParse(errorMessage(cause, ""))

      if (!failure.success) throw cause

      throw new HTTPException(400, { message: failure.data })
    }
  })
  .delete("/mcp-servers/:serverId", validate("param", DisconnectMcpServerInput), async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    await hub.disconnectMcpServer(c.req.valid("param"))

    return c.json({ disconnected: true })
  })
  .get("/mcp-directory", validate("query", SearchMcpDirectoryInput), async (c) => {
    const { query } = c.req.valid("query")

    return c.json(await (await userHub(c.env, c.get("user"))).searchMcpDirectory({ query }))
  })
  .get("/commitments", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).listCommitments()),
  )
  .get(
    "/runners/:runnerId/dirs",
    validate("param", RunnerParam),
    validate("query", z.object({ path: z.string().optional() })),
    async (c) => {
      const { runnerId } = c.req.valid("param")
      const { path } = c.req.valid("query")
      const hub = await userHub(c.env, c.get("user"))

      return c.json(await hub.listRunnerDirs({ runnerId, path: path || null }))
    },
  )
  .get("/commitments/:id/checks", validate("param", CommitmentParam), async (c) => {
    const { id } = c.req.valid("param")

    return c.json(await (await userHub(c.env, c.get("user"))).commitmentChecks({ id }))
  })
  .get("/commitments/:id/history", validate("param", CommitmentParam), async (c) => {
    const { id } = c.req.valid("param")

    return c.json(await (await userHub(c.env, c.get("user"))).commitmentHistory({ id }))
  })
  .get("/models", validate("query", z.object({ engineId: z.string().min(1) })), async (c) => {
    const { engineId } = c.req.valid("query")

    return c.json(await (await userHub(c.env, c.get("user"))).listModels({ engineId }))
  })
  .get(
    "/model-facts",
    validate("query", z.object({ engineId: z.string().min(1), model: z.string() })),
    async (c) => {
      const { engineId, model } = c.req.valid("query")
      const facts = await (await userHub(c.env, c.get("user"))).modelFacts({ engineId, model })

      return c.json(ModelFacts.nullable().parse(facts))
    },
  )
  .get("/notifications/settings", async (c) => {
    const settings = await (await userHub(c.env, c.get("user"))).notificationSettings()

    const policy: NotificationSettings = {
      timezone: settings.timezone,
      quietHours: settings.quietHours,
    }

    return c.json(policy)
  })
  .get("/notifications/history", async (c) =>
    c.json(await (await userHub(c.env, c.get("user"))).notificationHistory()),
  )
  .get("/user-memory", async (c) => {
    const memory = await (await userHub(c.env, c.get("user"))).getUserMemory()
    const snapshot: UserMemory = { body: memory.body, updatedAt: memory.updatedAt }

    return c.json(snapshot)
  })
  .put("/user-memory", validate("json", WriteUserMemoryInput), async (c) => {
    const input = c.req.valid("json")
    const result = await (await userHub(c.env, c.get("user"))).writeUserMemory(input)
    const memory: UserMemory = { body: result.memory.body, updatedAt: result.memory.updatedAt }

    const answer: WriteUserMemoryResult = result.saved
      ? { status: "saved", memory }
      : { status: "conflict", memory }

    return c.json(answer)
  })
  .get("/routines", async (c) => {
    const user = c.get("user")
    const bots = await (await userHub(c.env, user)).listBots()

    // Each BotAgent in parallel; one bot failing does not hide the others.
    const results = await Promise.allSettled(
      bots.map(async (bot) =>
        (await getAgentByName(c.env.BOT_AGENT, botAgentName(user.id, bot.id))).listRoutines(),
      ),
    )

    const overview: BotRoutinesOverview[] = bots.map((bot, index) => {
      const result = results[index]

      if (result?.status === "fulfilled") {
        return { botId: bot.id, name: bot.name, routines: result.value, error: null }
      }

      return {
        botId: bot.id,
        name: bot.name,
        routines: null,
        error: "Could not load this bot's routines. Try refreshing.",
      }
    })

    return c.json(overview)
  })
  .get("/bots/:botId/routines", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)

    return c.json(await bot.listRoutines())
  })
  .get("/bots/:botId/memory-files", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)

    return c.json(await bot.listMemoryFiles())
  })
  .get("/bots/:botId/webhooks", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)

    return c.json(await bot.listWebhooks())
  })
  /** The bot's stored secrets: names, origins and placements, never values. */
  .get("/bots/:botId/secrets", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)

    // Parsing copies the RPC result into plain objects.
    return c.json(SecretSummary.array().parse(await bot.listSecrets()))
  })
  .post("/bots/:botId/credential-rotation", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)

    try {
      return c.json(await bot.verifyCredentialRotation())
    } catch {
      throw new HTTPException(503, { message: "Could not verify this bot's secrets. Try again." })
    }
  })
  .get("/permissions", async (c) => {
    const rules = await (await userHub(c.env, c.get("user"))).listStandingPermissions()

    return c.json(StandingPermission.array().parse(rules))
  })
  .get("/bots/:botId/permission-audits", validate("param", BotParam), async (c) => {
    const bot = await userBot(c.env, c.get("user"), c.req.valid("param").botId)
    const audits = await bot.listPermissionAudits(ListPermissionAuditsInput.parse({}))

    return c.json(audits)
  })
  .get("/bots/:botId/template", validate("param", BotParam), async (c) => {
    const { botId } = c.req.valid("param")
    const listing = await (await userHub(c.env, c.get("user"))).templateOfBot({ botId })

    return c.json(TemplateListing.nullable().parse(listing))
  })
