import { z } from "zod"

import { normalizeOrigin, type RunnerConfig } from "./config"

const PairResponse = z
  .object({ userId: z.string(), runnerId: z.string(), secret: z.string() })
  .or(z.object({ error: z.string() }))

/**
 * Spends a one-time pairing token from Settings → Runners at `POST /runner/pair` and returns the
 * runner's credentials. Throws with Kriya's reason when the token is wrong or expired.
 */
export async function pairRunner(input: {
  url: string
  pairToken: string
  name: string
}): Promise<RunnerConfig> {
  const url = normalizeOrigin(input.url)

  const response = await fetch(`${url}/runner/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairToken: input.pairToken, name: input.name }),
  })

  const parsed = PairResponse.safeParse(await response.json().catch(() => null))

  if (!parsed.success) throw new Error(`Kriya answered the pairing with HTTP ${response.status}`)

  const body = parsed.data

  if ("error" in body) throw new Error(body.error)

  return { url, name: input.name, ...body }
}
