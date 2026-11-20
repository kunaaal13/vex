import { isUndefined } from "@vex/core/shared/guards"
import { GitHubCiStore } from "@vex/server/github-automation/ci-store"
import { GitHubAutomation } from "@vex/server/github-automation/github"
import { GitHubAutomationStore } from "@vex/server/github-automation/store"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"

import { githubApp } from "../../github-config"
import { type ApiEnv, userHub, validate } from "../context"

const ProjectPath = z.object({ projectId: z.coerce.number().int().positive() })
const CiJobPath = ProjectPath.extend({ jobId: z.uuid() })
const Repository = z.object({
  repository: z
    .string()
    .trim()
    .max(142)
    .regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/),
  install: z.boolean().default(true),
})
const Callback = z.object({
  state: z.uuid(),
  code: z.string().min(1).max(256).optional(),
  installation_id: z.coerce.number().int().positive().optional(),
})
const CiSelection = z.object({ enabled: z.boolean() })
const CALLBACK_PATH = "/api/github/callback"

type AuthorizationSession = Omit<Parameters<GitHubAutomationStore["beginConnect"]>[0], "verifier">

function projectLocation(projectId: number, status: "connected" | "failed") {
  return `/projects/${projectId}?tab=settings&github=${status}`
}

async function verifierChallenge(verifier: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))

  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

async function authorizationUrl(
  store: GitHubAutomationStore,
  session: AuthorizationSession,
  clientId: string,
  redirectUri: string,
) {
  const verifier = crypto.randomUUID() + crypto.randomUUID()
  const [state, challenge] = await Promise.all([
    store.beginConnect({ ...session, verifier }),
    verifierChallenge(verifier),
  ])
  const url = new URL("https://github.com/login/oauth/authorize")

  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", challenge)
  url.searchParams.set("code_challenge_method", "S256")

  return url.toString()
}

/** Signed-in project owners can view, link, and disconnect their GitHub repository. */
export const githubProject = new Hono<ApiEnv>()
  .get("/projects/:projectId/github", validate("param", ProjectPath), async (c) => {
    const { projectId } = c.req.valid("param")
    const user = c.get("user")
    const projects = await (await userHub(c.env, user)).listProjects()

    const project = projects.find((entry) => entry.id === projectId)

    if (!project) throw new HTTPException(404, { message: "Project not found." })

    const store = new GitHubAutomationStore(c.env.DB)
    const available = Boolean(githubApp(c.env))
    const connection = await store.connection({ userId: user.id, projectId })
    const runnerId = connection?.ciRunnerId ?? null
    const ciActive = available && !project.archived && runnerId && project.runnerId === runnerId
    const [runs, ciRuns, nativeRuns, runnerSeen] = connection
      ? await Promise.all([
          store.history(connection.id),
          store.workflows(connection.id),
          new GitHubCiStore(c.env.DB).history(connection.id),
          ciActive
            ? c.env.RUNNER_HUB.getByName(user.id)
                .hasRecentCiContact({ runnerId })
                .catch(() => false)
            : false,
        ])
      : [[], [], [], false]

    return c.json({
      available,
      connection: connection
        ? {
            owner: connection.owner,
            name: connection.name,
            defaultBranch: connection.defaultBranch,
          }
        : null,
      runs,
      ciRuns,
      nativeCi: { runnerId, runnerSeen, runs: nativeRuns },
    })
  })
  .post(
    "/projects/:projectId/github",
    validate("param", ProjectPath),
    validate("json", Repository),
    async (c) => {
      const { projectId } = c.req.valid("param")
      const { repository, install } = c.req.valid("json")
      const user = c.get("user")
      const projects = await (await userHub(c.env, user)).listProjects()

      if (!projects.some((project) => project.id === projectId && !project.archived))
        throw new HTTPException(404, { message: "Project not found." })

      const settings = githubApp(c.env)

      if (!settings)
        throw new HTTPException(503, { message: "GitHub automation is not configured." })

      const store = new GitHubAutomationStore(c.env.DB)
      const connection = await store.connection({ userId: user.id, projectId })

      if (connection)
        throw new HTTPException(409, { message: "Disconnect the current repository first." })

      const session = {
        userId: user.id,
        projectId,
        repository,
        sessionHash: c.get("sessionTokenHash"),
        installationId: null,
      }

      if (!install) {
        const redirectUri = new URL(CALLBACK_PATH, c.env.VEX_ORIGIN).toString()
        const url = await authorizationUrl(store, session, settings.clientId, redirectUri)

        return c.json({ url })
      }

      const state = await store.beginConnect({ ...session, verifier: null })
      const url = new URL(`https://github.com/apps/${settings.appSlug}/installations/new`)

      url.searchParams.set("state", state)

      return c.json({ url: url.toString() })
    },
  )
  .patch(
    "/projects/:projectId/github/ci",
    validate("param", ProjectPath),
    validate("json", CiSelection),
    async (c) => {
      const { projectId } = c.req.valid("param")
      const { enabled } = c.req.valid("json")
      const user = c.get("user")
      const projects = await (await userHub(c.env, user)).listProjects()
      const project = projects.find((entry) => entry.id === projectId)

      if (!project || (enabled && project.archived))
        throw new HTTPException(404, { message: "Project not found." })

      const connection = await new GitHubAutomationStore(c.env.DB).connection({
        userId: user.id,
        projectId,
      })

      if (!connection)
        throw new HTTPException(409, { message: "Connect a GitHub repository first." })

      if (enabled) {
        if (!githubApp(c.env))
          throw new HTTPException(503, { message: "GitHub automation is not configured." })

        const runners = await c.env.RUNNER_HUB.getByName(user.id).listRunners()

        if (!runners.some((runner) => runner.id === project.runnerId))
          throw new HTTPException(409, { message: "Pair the project computer before enabling CI." })
      }

      const runnerId = enabled ? project.runnerId : null

      await new GitHubCiStore(c.env.DB).configure(connection, runnerId)

      return c.json({ runnerId })
    },
  )
  .post(
    "/projects/:projectId/github/ci/jobs/:jobId/credential",
    validate("param", CiJobPath),
    async (c) => {
      const { projectId, jobId } = c.req.valid("param")
      const user = c.get("user")
      const projects = await (await userHub(c.env, user)).listProjects()
      const project = projects.find((entry) => entry.id === projectId && !entry.archived)

      if (!project) throw new HTTPException(404, { message: "Project not found." })

      if (!githubApp(c.env))
        throw new HTTPException(503, { message: "GitHub automation is not configured." })

      const connection = await new GitHubAutomationStore(c.env.DB).connection({
        userId: user.id,
        projectId,
      })

      if (!connection || connection.ciRunnerId !== project.runnerId)
        throw new HTTPException(409, { message: "Enable native CI for this project first." })

      const ci = new GitHubCiStore(c.env.DB)
      const grant = await ci.issueCredential(connection, jobId)

      if (!grant) throw new HTTPException(409, { message: "Choose a queued CI job." })

      const currentProjects = await (await userHub(c.env, user)).listProjects()
      const active = currentProjects.some((entry) => entry.id === projectId && !entry.archived)

      if (!active) {
        await ci.revokeCredential(connection.id, jobId)

        throw new HTTPException(409, { message: "Restore this project before issuing a CI token." })
      }

      c.header("Cache-Control", "no-store")

      return c.json(grant)
    },
  )
  .delete(
    "/projects/:projectId/github/ci/jobs/:jobId/credential",
    validate("param", CiJobPath),
    async (c) => {
      const { projectId, jobId } = c.req.valid("param")
      const user = c.get("user")
      const connection = await new GitHubAutomationStore(c.env.DB).connection({
        userId: user.id,
        projectId,
      })

      if (!connection) throw new HTTPException(404, { message: "Project connection not found." })

      const revoked = await new GitHubCiStore(c.env.DB).revokeCredential(connection.id, jobId)

      c.header("Cache-Control", "no-store")

      return c.json({ revoked })
    },
  )
  .delete("/projects/:projectId/github", validate("param", ProjectPath), async (c) => {
    const { projectId } = c.req.valid("param")
    const user = c.get("user")
    const projects = await (await userHub(c.env, user)).listProjects()

    if (!projects.some((project) => project.id === projectId))
      throw new HTTPException(404, { message: "Project not found." })

    const disconnected = await new GitHubAutomationStore(c.env.DB).disconnect({
      userId: user.id,
      projectId,
    })

    return c.json({ disconnected })
  })

/** GitHub's installation and authorization callbacks both require the session that started them. */
export const githubCallback = new Hono<ApiEnv>().get(
  "/github/callback",
  validate("query", Callback),
  async (c) => {
    const query = c.req.valid("query")
    const user = c.get("user")
    const settings = githubApp(c.env)

    if (!settings) return c.json({ error: "GitHub automation is not configured." }, 503)

    const sessionHash = c.get("sessionTokenHash")
    const store = new GitHubAutomationStore(c.env.DB)
    const state = await store.takeConnect(query.state, user.id, sessionHash)

    if (!state) return c.json({ error: "GitHub authorization expired. Start again in Vex." }, 400)

    const projects = await (await userHub(c.env, user)).listProjects()

    if (!projects.some((project) => project.id === state.projectId && !project.archived))
      return c.json({ error: "Project not found." }, 404)

    const redirectUri = new URL(CALLBACK_PATH, c.env.VEX_ORIGIN).toString()

    if (!query.code) {
      if (state.verifier || isUndefined(query.installation_id))
        return c.redirect(projectLocation(state.projectId, "failed"))

      const session = {
        userId: user.id,
        projectId: state.projectId,
        repository: state.repository,
        sessionHash,
        installationId: query.installation_id,
      }
      const url = await authorizationUrl(store, session, settings.clientId, redirectUri)

      return c.redirect(url)
    }

    try {
      const installationId = state.verifier
        ? (state.installationId ?? undefined)
        : query.installation_id
      const repository = await new GitHubAutomation(settings).connect({
        code: query.code,
        ...(isUndefined(installationId) ? {} : { installationId }),
        repository: state.repository,
        redirectUri,
        ...(state.verifier ? { codeVerifier: state.verifier } : {}),
      })
      const latest = await (await userHub(c.env, user)).listProjects()

      if (!latest.some((project) => project.id === state.projectId && !project.archived))
        return c.redirect(projectLocation(state.projectId, "failed"))

      const linked = await store.connect({
        ...repository,
        projectId: state.projectId,
        userId: user.id,
      })

      return c.redirect(projectLocation(state.projectId, linked ? "connected" : "failed"))
    } catch {
      return c.redirect(projectLocation(state.projectId, "failed"))
    }
  },
)
