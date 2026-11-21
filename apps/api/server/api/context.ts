import { zValidator } from "@hono/zod-validator"
import { botAgentName } from "@vex/core/auth/access"
import { type Identity, identifySession } from "@vex/server/auth/workos"
import { getAgentByName } from "agents"
import type { ValidationTargets } from "hono"
import { createMiddleware } from "hono/factory"
import { HTTPException } from "hono/http-exception"
import type { z } from "zod"

import { isOutdatedClient } from "./client-version"

/** Hono's environment for the API: the Worker's bindings, and the signed-in user once checked. */
export interface ApiEnv {
  Bindings: Env
  Variables: { user: Identity; sessionTokenHash: string }
}

/**
 * The oldest desktop app the API still serves. Raise it when an API change breaks older apps;
 * they then get 426 and offer their update.
 */
const MIN_DESKTOP_VERSION = "0.2.0"

/** Answers 426 to a desktop app older than {@link MIN_DESKTOP_VERSION}; other clients pass. */
export const versionGate = createMiddleware<ApiEnv>(async (c, next) => {
  if (isOutdatedClient(c.req.header("X-Kriyabot-Client"), MIN_DESKTOP_VERSION)) {
    return c.json({ error: "Update Vex to keep using it." }, 426)
  }

  return next()
})

/** Account data never sits in a shared cache; see {@link noStore}. */
export { noStore } from "./no-store"

/**
 * Requires a signed-in user (session cookie or `Authorization: Bearer`), refused when the owner
 * turned them off. Sets `user` for the handlers.
 */
export const requireUser = createMiddleware<ApiEnv>(async (c, next) => {
  const session = await identifySession(c.req.raw, c.env)

  if (!session) throw new HTTPException(401, { message: "Sign in again." })

  c.set("user", session.identity)
  c.set("sessionTokenHash", session.tokenHash)
  await next()
})

/** The signed-in user's hub. */
export function userHub(env: Env, user: Identity) {
  return getAgentByName(env.USER_HUB, user.id)
}

/**
 * A bot of the signed-in user. Ownership comes from the DO name (`<userId>:<botId>`); the hub's
 * `hasBot` keeps an unknown or deleted id from waking an empty BotAgent.
 */
export async function userBot(env: Env, user: Identity, botId: number) {
  const known = await (await userHub(env, user)).hasBot(botId)

  if (!known) throw new HTTPException(404, { message: "Bot not found." })

  return getAgentByName(env.BOT_AGENT, botAgentName(user.id, botId))
}

/**
 * Validates a request part with its zod schema; a bad request is a 400 with a plain message, so
 * the typed client's results stay the handlers' own.
 */
export function validate<Target extends keyof ValidationTargets, Schema extends z.ZodType>(
  target: Target,
  schema: Schema,
) {
  return zValidator(target, schema, (result) => {
    if (!result.success) throw new HTTPException(400, { message: "That request is not valid." })
  })
}
