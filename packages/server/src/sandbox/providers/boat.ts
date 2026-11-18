import type { BoxStatus, ProviderInfo, SandboxProvider } from "@vex/core/sandbox/provider"
import type { BoxSpec } from "@vex/core/sandbox/spec"
import { z } from "zod"

import { callJson, callVoid, type ProviderHttp } from "./http"

/**
 * Boat's pricing page is gone, so its rates are unknown: no card, and nothing places a box on it
 * by default. The wire shape below is our reading of its API, not a shape we have seen answer.
 */
export const BOAT_INFO: ProviderInfo = { id: "boat", verified: false, card: null }

const BoatBox = z.object({
  id: z.string().min(1),
  state: z.enum(["pending", "running", "paused"]),
  endpoint: z.url().nullish(),
})

type BoatBox = z.infer<typeof BoatBox>

/** Boat's answer as a status. A running box with no endpoint cannot be reached, so it fails here. */
function statusOf(box: BoatBox): BoxStatus {
  if (box.state !== "running")
    return { state: box.state === "paused" ? "suspended" : "starting", endpoint: null }

  if (!box.endpoint) throw new Error(`Boat says box ${box.id} is running but returned no endpoint`)

  return { state: "running", endpoint: box.endpoint }
}

/** Boat over its HTTP API. Unverified: no rate we could read, and no answer we have seen. */
export function boatProvider(options: { token: string; base?: string }): SandboxProvider {
  const http: ProviderHttp = {
    provider: "Boat",
    base: options.base ?? "https://api.boat.dev",
    token: options.token,
  }

  return {
    id: BOAT_INFO.id,

    async create(spec: BoxSpec) {
      const answer = await callJson(http, "POST", "/machines", BoatBox, {
        cpu: spec.size.cpu,
        memory_gb: spec.size.memoryGb,
        disk_gb: spec.size.diskGb,
        image: spec.image,
      })

      return answer.id
    },

    resume: (boxId) => callVoid(http, "POST", `/machines/${boxId}/start`),
    suspend: (boxId) => callVoid(http, "POST", `/machines/${boxId}/pause`),
    destroy: (boxId) => callVoid(http, "DELETE", `/machines/${boxId}`),

    async status(boxId) {
      const answer = await callJson(http, "GET", `/machines/${boxId}`, BoatBox)

      return statusOf(answer)
    },
  }
}
