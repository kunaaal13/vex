import { readFileSync } from "node:fs"
import { connect } from "node:net"

import { ClientApp, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk"
import { errorMessage } from "@vex/core/utils/errors"
import { spawnAdapter, stopAllAdapters } from "@vex/runner/adapter"
import { z } from "zod"

const Arguments = z.tuple([z.enum(["codex", "claude-code"]), z.string(), z.string(), z.string()])
const [engine, script, sentinel, codexBinary] = Arguments.parse(process.argv.slice(2))
const SystemError = z.object({ code: z.string() })

async function verifyIsolation(): Promise<void> {
  let deniedRead = false

  try {
    readFileSync(sentinel)
  } catch (cause) {
    deniedRead = SystemError.safeParse(cause).data?.code === "EPERM"
  }

  if (!deniedRead) throw new Error("Refusing adapter startup: file isolation was not enforced")

  const deniedNetwork = await new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port: 9 })

    socket.once("error", (cause) => {
      socket.destroy()
      resolve(SystemError.safeParse(cause).data?.code === "EPERM")
    })
    socket.once("connect", () => {
      socket.destroy()
      resolve(false)
    })
    socket.setTimeout(2000, () => {
      socket.destroy()
      resolve(false)
    })
  })

  if (!deniedNetwork)
    throw new Error("Refusing adapter startup: network isolation was not enforced")
}

// A supervisor timeout must still stop the adapter's detached process group before exiting.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void stopAllAdapters().finally(() => process.exit(1))
  })
}

await verifyIsolation()

const env: Record<string, string> = {}

if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1"

if (codexBinary) env.CODEX_PATH = codexBinary

let stderrLines = 0
const adapter = spawnAdapter(
  {
    command: process.execPath,
    args: [
      "--input-type=module",
      "-e",
      'const script = process.argv[1]; delete process.env.ELECTRON_RUN_AS_NODE; const { pathToFileURL } = await import("node:url"); await import(pathToFileURL(script).href)',
      script,
    ],
    env,
  },
  process.cwd(),
  { info: () => stderrLines++, error: () => stderrLines++ },
)
let timer: ReturnType<typeof setTimeout> | undefined

try {
  const initialized = new ClientApp()
    .onRequest("session/request_permission", async () => ({ outcome: { outcome: "cancelled" } }))
    .connectWith(ndJsonStream(adapter.io.stdin, adapter.io.stdout), async (context) => {
      const result = await context.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: "vex-local-startup-smoke", version: "1" },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      })

      if (result.protocolVersion !== PROTOCOL_VERSION) throw new Error("ACP protocol mismatch")

      return {
        engine,
        runtime: process.versions.electron ? "electron-run-as-node" : "node",
        node: process.versions.node,
        protocolVersion: result.protocolVersion,
        agent: result.agentInfo?.name ?? null,
        agentVersion: result.agentInfo?.version ?? null,
        isolation: "sandbox-exec: file-read and network EPERM verified",
        request: "initialize only",
      }
    })
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("ACP initialize timed out")), 15_000)
  })
  const result = await Promise.race([initialized, deadline])

  console.log(JSON.stringify(result))
} catch (cause) {
  console.error(
    JSON.stringify({ engine, error: errorMessage(cause, "ACP startup failed"), stderrLines }),
  )
  process.exitCode = 1
} finally {
  clearTimeout(timer)
  void adapter.stop()
  await stopAllAdapters()
}
