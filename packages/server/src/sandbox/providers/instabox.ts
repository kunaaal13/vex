import type { BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec, BoxState } from "@vex/core/sandbox/spec"
import { z } from "zod"

import {
  boxEndpoint,
  boxPath,
  callJsonOrNull,
  callVoid,
  createJson,
  type ProviderOptions,
  providerHttp,
  requireState,
} from "./http"

/**
 * InstaBox's plan is $20 a month with $20 of credits, 200 GiB of disk and machines up to 8 vCPU /
 * 16 GiB at $0.017 an hour. It publishes neither what a paused machine bills nor what disk past
 * 200 GiB costs, so both rates are null: nothing here suspends an InstaBox box on a guess, and a
 * box whose destroy window has passed keeps running because a destroy needs it suspended first.
 */
export const INSTABOX_INFO: ProviderInfo = {
  id: "instabox",
  verified: true,
  card: { runningPerHour: 0.017, suspendedPerHour: null, storagePerGbMonth: null },
}

const InstaBoxMachine = z.object({
  id: z.string().min(1),
  status: z.enum(["created", "started", "paused"]),
  url: z.url().nullish(),
})

const InstaBoxAnswer = z.object({ machine: InstaBoxMachine })

type InstaBoxMachine = z.infer<typeof InstaBoxMachine>

const STATES = {
  created: "starting",
  started: "running",
  paused: "suspended",
} satisfies Record<InstaBoxMachine["status"], BoxState>

/** InstaBox's answer as a status. A started machine with no url cannot be reached, so it fails here. */
function statusOf(machine: InstaBoxMachine): BoxStatus {
  const state = STATES[machine.status]

  if (state !== "running") return { state, endpoint: null }

  if (!machine.url)
    throw new Error(`InstaBox says machine ${machine.id} is started but returned no url`)

  return { state, endpoint: boxEndpoint("InstaBox", machine.id, machine.url) }
}

/** InstaBox over its HTTP API, addressed in megabytes and with start and pause rather than resume. */
export function instaboxProvider(options: ProviderOptions): SandboxProvider {
  const http = providerHttp({ ...options, provider: "InstaBox", host: "api.instabox.dev" })

  async function read(boxId: string): Promise<BoxStatus> {
    const answer = await callJsonOrNull(http, "GET", boxPath("/1/machines", boxId), InstaBoxAnswer)

    return answer === null ? { state: "gone", endpoint: null } : statusOf(answer.machine)
  }

  return {
    id: INSTABOX_INFO.id,

    async create(spec: BoxSpec, idempotencyKey: string) {
      const answer = await createJson(
        http,
        "/1/machines",
        InstaBoxAnswer,
        {
          vcpu: spec.size.cpu,
          memory_mb: spec.size.memoryGb * 1024,
          disk_gb: spec.size.diskGb,
          image: spec.image,
        },
        idempotencyKey,
      )

      return answer.machine.id
    },

    async resume(boxId) {
      await callVoid(http, "POST", boxPath("/1/machines", boxId, "start"))
      requireState(http, boxId, await read(boxId), "running")
    },

    async suspend(boxId) {
      await callVoid(http, "POST", boxPath("/1/machines", boxId, "pause"))
      requireState(http, boxId, await read(boxId), "suspended")
    },

    destroy: (boxId) => callVoid(http, "DELETE", boxPath("/1/machines", boxId)),

    status: read,
  }
}
