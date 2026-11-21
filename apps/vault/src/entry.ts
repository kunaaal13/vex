import { WorkerEntrypoint } from "cloudflare:workers"

import { SealKey, type VaultAccount } from "./custody"
import {
  AccountId,
  GrantId,
  GrantInput,
  GrantToken,
  KeyInput,
  MachineToken,
  ReviewInput,
  readJson,
} from "./protocol"

export { VaultAccount } from "./custody"

interface Env {
  ACCOUNTS: DurableObjectNamespace<VaultAccount>
  VAULT_CONTROL_TOKEN?: string
  VAULT_INFERENCE_TOKEN?: string
  VAULT_INFERENCE_ORIGIN?: string
  VAULT_SEAL_KEY?: string
}

const headers = { "Cache-Control": "no-store" }
const encoder = new TextEncoder()

function empty(status: number) {
  return new Response(null, { status, headers })
}

function callerAccount(request: Request, env: Env, role: "control" | "inference") {
  const control = MachineToken.safeParse(env.VAULT_CONTROL_TOKEN)
  const inference = MachineToken.safeParse(env.VAULT_INFERENCE_TOKEN)
  const master = SealKey.safeParse(env.VAULT_SEAL_KEY)
  const raw = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("Authorization") ?? "")
  const token = raw?.[1]

  if (!control.success || !inference.success || !master.success || !token) return null

  if (control.data === inference.data) return null

  const expected = role === "control" ? control.data : inference.data
  const valid = crypto.subtle.timingSafeEqual(encoder.encode(token), encoder.encode(expected))

  if (!valid) return null

  const account = AccountId.safeParse(request.headers.get("X-Vex-Account"))

  return account.success ? account.data : null
}

/** Private entrypoint for the independent controller that enrolls keys and issues grants. */
export class VaultControl extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    const id = callerAccount(request, this.env, "control")

    if (!id) return empty(401)

    const account = this.env.ACCOUNTS.getByName(id)
    const { pathname } = new URL(request.url)
    const method = request.method

    try {
      if (pathname === "/v1/keys/opencode-go" && method === "PUT") {
        const input = await readJson(request, KeyInput, 8192)

        if (!input) return empty(400)

        await account.enroll(input)

        return empty(204)
      }

      if (pathname === "/v1/keys/opencode-go" && method === "DELETE") {
        await account.remove()

        return empty(204)
      }

      if (pathname === "/v1/grants" && method === "POST") {
        const input = await readJson(request, GrantInput, 1024)

        if (!input) return empty(400)

        const grant = await account.issue(input)

        return grant ? Response.json(grant, { status: 201, headers }) : empty(409)
      }

      if (method === "DELETE" && pathname.startsWith("/v1/grants/")) {
        const grant = GrantId.safeParse(pathname.slice("/v1/grants/".length))

        if (!grant.success) return empty(404)

        await account.revoke(grant.data)

        return empty(204)
      }
    } catch {
      return empty(503)
    }

    return empty(404)
  }
}

/** Private entrypoint for an application with permission to spend existing grants. */
export class VaultInference extends WorkerEntrypoint<Env> {
  override fetch(request: Request): Promise<Response> {
    return serveInference(request, this.env)
  }
}

async function serveInference(request: Request, env: Env): Promise<Response> {
  if (new URL(request.url).pathname !== "/v1/review" || request.method !== "POST") return empty(404)

  const id = callerAccount(request, env, "inference")
  const grant = GrantToken.safeParse(request.headers.get("X-Vex-Vault-Grant"))

  if (!id || !grant.success) return empty(401)

  const input = await readJson(request, ReviewInput, 512 * 1024)

  if (!input) return empty(400)

  try {
    const result = await env.ACCOUNTS.getByName(id).infer({ ...input, grant: grant.data })

    if (result.kind === "denied") return empty(403)

    if (result.kind === "success") return Response.json({ text: result.text }, { headers })

    return empty(502)
  } catch {
    return empty(503)
  }
}

export default {
  fetch(request: Request, env: Env) {
    const origin = env.VAULT_INFERENCE_ORIGIN

    if (!origin?.startsWith("https://") || new URL(request.url).origin !== origin) return empty(404)

    return serveInference(request, env)
  },
}
