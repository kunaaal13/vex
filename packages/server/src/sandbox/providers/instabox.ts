import type { BoxState, BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec } from "@vex/core/sandbox/spec"
import { z } from "zod"

import { callJson, callVoid, type ProviderHttp } from "./http"

/**
 * InstaBox's plan is $20 a month with $20 of credits, 200 GiB of disk and machines up to 8 vCPU /
 * 16 GiB at $0.017 an hour. It does not publish what a paused machine bills, so that rate is null
 * and the cost policy keeps its idle boxes running until the number is confirmed.
 */
export const INSTABOX_INFO: ProviderInfo = {
  id: "instabox",
  verified: true,
  card: { runningPerHour: 0.017, suspendedPerHour: null, storagePerGbMonth: 0 },
}

const InstaBoxMachine = z.object({
  id: z.string().min(1),
  status: z.enum(["created", "started", "paused"]),
  url: z.url().nullish(),
})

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

  return { state, endpoint: machine.url }
}

/** InstaBox over its HTTP API, addressed in megabytes and with start and pause rather than resume. */
export function instaboxProvider(options: { token: string; base?: string }): SandboxProvider {
  const http: ProviderHttp = {
    provider: "InstaBox",
    base: options.base ?? "https://api.instabox.dev",
    token: options.token,
  }

  return {
    id: INSTABOX_INFO.id,

    async create(spec: BoxSpec) {
      const answer = await callJson(
        http,
        "POST",
        "/1/machines",
        z.object({ machine: InstaBoxMachine }),
        {
          vcpu: spec.size.cpu,
          memory_mb: spec.size.memoryGb * 1024,
          disk_gb: spec.size.diskGb,
          image: spec.image,
        },
      )

      return answer.machine.id
    },

    resume: (boxId) => callVoid(http, "POST", `/1/machines/${boxId}/start`),
    suspend: (boxId) => callVoid(http, "POST", `/1/machines/${boxId}/pause`),
    destroy: (boxId) => callVoid(http, "DELETE", `/1/machines/${boxId}`),

    async status(boxId) {
      const answer = await callJson(
        http,
        "GET",
        `/1/machines/${boxId}`,
        z.object({ machine: InstaBoxMachine }),
      )

      return statusOf(answer.machine)
    },
  }
}
