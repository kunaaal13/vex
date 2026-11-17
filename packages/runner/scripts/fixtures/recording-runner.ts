import { appendFile } from "node:fs/promises"
import { createInterface } from "node:readline"

import { z } from "zod"

import { startRunner } from "../../src/runner"

// Only the vendor adapter is synthetic. Record prompts (not process launches or hub sends).
if (process.argv[2] === "adapter") {
  const request = z.object({ id: z.number(), method: z.string() })

  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = request.parse(JSON.parse(line))
    const answer = async () => {
      if (method === "initialize") return { protocolVersion: 1, agentCapabilities: {} }

      if (method === "session/new") return { sessionId: "recording-session" }

      if (method !== "session/prompt")
        throw new Error(`Unexpected recording adapter call: ${method}`)

      await appendFile("prompts.log", "session/prompt\n")

      return { stopReason: "end_turn" }
    }
    const result = await answer()

    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`)
  }
} else {
  const [url, root] = z.tuple([z.url(), z.string()]).parse(process.argv.slice(2))
  const runner = startRunner({
    config: { url, userId: "user", runnerId: "runner", secret: "fixture", name: "recording" },
    root,
    version: "fixture",
    launch: () => ({
      command: process.execPath,
      args: ["--no-env-file", import.meta.path, "adapter"],
      env: {},
    }),
    log: { info: () => {}, error: (line) => console.error(line) },
  })

  process.stdin.resume()
  await new Promise<void>((resolve) => process.stdin.once("end", resolve))
  await runner.stop()
}
