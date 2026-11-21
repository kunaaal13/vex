import { z } from "zod"

import { isRunnerOrigin, normalizeOrigin, type RunnerConfig } from "./config"

const PairResponse = z
  .object({ userId: z.string(), runnerId: z.string(), secret: z.string() })
  .or(z.object({ error: z.string() }))

/**
 * Spends a one-time pairing token from Settings → Computers at `POST /runner/pair` and returns the
 * runner's credentials. Throws with Vex's reason when the token is wrong or expired.
 */
export async function pairRunner(input: {
  url: string
  pairToken: string
  name: string
}): Promise<RunnerConfig> {
  const url = normalizeOrigin(input.url)

  if (!isRunnerOrigin(url))
    throw new Error("Vex's address must use https (http only for localhost)")

  const response = await fetch(`${url}/runner/pair`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairToken: input.pairToken, name: input.name }),
  })

  const parsed = PairResponse.safeParse(await response.json().catch(() => null))

  if (!parsed.success) throw new Error(`Vex answered the pairing with HTTP ${response.status}`)

  const body = parsed.data

  if ("error" in body) throw new Error(body.error)

  if (!response.ok) throw new Error(`Vex answered the pairing with HTTP ${response.status}`)

  return { url, name: input.name, ...body }
}
