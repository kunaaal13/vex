import { SecretRedactor } from "@vex/core/vault/redact"
import { z } from "zod"

import { readJson, type ReviewInput } from "./protocol"

const DESTINATION = "https://opencode.ai/inference/go/openai/v1/chat/completions"
const MODEL = "hy4-flash-free"
const OUTPUT_TOKENS = 2400
const MAX_RESPONSE_BYTES = 65_536
const TIMEOUT_MS = 30_000
const Completion = z.object({
  choices: z.tuple([z.object({ message: z.object({ content: z.string().max(16_000) }) })]),
})

/** Invoke the sole allowed model operation and return only bounded, redacted text. */
export async function review(
  key: string,
  input: z.infer<typeof ReviewInput>,
  session: string,
): Promise<string | null> {
  const response = await fetch(DESTINATION, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "User-Agent": "Vex",
      "X-Opencode-Session": session,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.prompt },
      ],
      max_tokens: OUTPUT_TOKENS,
      stream: false,
    }),
  })

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)

    return null
  }

  const value = await readJson(response, Completion, MAX_RESPONSE_BYTES)

  return value ? new SecretRedactor([key]).text(value.choices[0].message.content) : null
}
