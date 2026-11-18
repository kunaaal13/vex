import type { BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec } from "@vex/core/sandbox/spec"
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

const OrbleAnswer = z.object({ box: OrbleBox })

type OrbleBox = z.infer<typeof OrbleBox>

/** Orble's answer as a status. A running box with no address cannot be reached, so it fails here. */
function statusOf(box: OrbleBox): BoxStatus {
  if (box.state !== "running") return { state: box.state, endpoint: null }

  if (!box.address) throw new Error(`Orble says box ${box.id} is running but returned no address`)

  return { state: "running", endpoint: boxEndpoint("Orble", box.id, box.address) }
}

/** Orble over its HTTP API. Suspended boxes are free, so its card is known in full. */
export function orbleProvider(options: ProviderOptions): SandboxProvider {
  const http = providerHttp({ ...options, provider: "Orble", host: "api.orble.dev" })

  async function read(boxId: string): Promise<BoxStatus> {
    const answer = await callJsonOrNull(http, "GET", boxPath("/v1/boxes", boxId), OrbleAnswer)

    return answer === null ? { state: "gone", endpoint: null } : statusOf(answer.box)
  }

  return {
    id: ORBLE_INFO.id,

    async create(spec: BoxSpec, idempotencyKey: string) {
      const answer = await createJson(
        http,
        "/v1/boxes",
        OrbleAnswer,
        {
          vcpus: spec.size.cpu,
          memory_gib: spec.size.memoryGb,
          disk_gib: spec.size.diskGb,
          image: spec.image,
        },
        idempotencyKey,
      )

      return answer.box.id
    },

    async resume(boxId) {
      await callVoid(http, "POST", boxPath("/v1/boxes", boxId, "resume"))
      requireState(http, boxId, await read(boxId), "running")
    },

    async suspend(boxId) {
      await callVoid(http, "POST", boxPath("/v1/boxes", boxId, "suspend"))
      requireState(http, boxId, await read(boxId), "suspended")
    },

    destroy: (boxId) => callVoid(http, "DELETE", boxPath("/v1/boxes", boxId)),

    status: read,
  }
}
