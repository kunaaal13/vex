import type { BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec } from "@vex/core/sandbox/spec"
import { z } from "zod"

import { callJson, callVoid, type ProviderHttp } from "./http"

/** Orble bills per second, charges nothing for a suspended box, and $0.05 a GiB-month for disk. */
export const ORBLE_INFO: ProviderInfo = {
  id: "orble",
  verified: true,
  card: { runningPerHour: 0.015, suspendedPerHour: 0, storagePerGbMonth: 0.05 },
}

const OrbleBox = z.object({
  id: z.string().min(1),
  state: z.enum(["starting", "running", "suspended"]),
  address: z.url().nullish(),
})

type OrbleBox = z.infer<typeof OrbleBox>

/** Orble's answer as a status. A running box with no address cannot be reached, so it fails here. */
function statusOf(box: OrbleBox): BoxStatus {
  if (box.state !== "running") return { state: box.state, endpoint: null }

  if (!box.address) throw new Error(`Orble says box ${box.id} is running but returned no address`)

  return { state: "running", endpoint: box.address }
}

/** Orble over its HTTP API. Suspended boxes are free, so its card is known in full. */
export function orbleProvider(options: { token: string; base?: string }): SandboxProvider {
  const http: ProviderHttp = {
    provider: "Orble",
    base: options.base ?? "https://api.orble.dev",
    token: options.token,
  }

  return {
    id: ORBLE_INFO.id,

    async create(spec: BoxSpec) {
      const answer = await callJson(http, "POST", "/v1/boxes", z.object({ box: OrbleBox }), {
        vcpus: spec.size.cpu,
        memory_gib: spec.size.memoryGb,
        disk_gib: spec.size.diskGb,
        image: spec.image,
      })

      return answer.box.id
    },

    resume: (boxId) => callVoid(http, "POST", `/v1/boxes/${boxId}/resume`),
    suspend: (boxId) => callVoid(http, "POST", `/v1/boxes/${boxId}/suspend`),
    destroy: (boxId) => callVoid(http, "DELETE", `/v1/boxes/${boxId}`),

    async status(boxId) {
      const answer = await callJson(http, "GET", `/v1/boxes/${boxId}`, z.object({ box: OrbleBox }))

      return statusOf(answer.box)
    },
  }
}
