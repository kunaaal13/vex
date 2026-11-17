import { describe, expect, it } from "bun:test"

import {
  createCloudGuardianReviewers,
  createConversationClassifier,
  permissionJevQuestions,
} from "./permission-review"

describe("permission-review", () => {
  it("exposes atomic noul questions covering intent, untrusted origin, and standing rules", () => {
    const q = permissionJevQuestions()

    expect(Object.keys(q)).toEqual([
      "trustedRequestSupportsAction",
      "untrustedContentDrivesAction",
      "standingAllowCoversAction",
      "standingDenyForbidsAction",
      "consequentialAction",
    ])
  })

  it("wires Jev when a TypeSafe key is available and falls back cleanly without one", async () => {
    const withoutKey = createCloudGuardianReviewers({
      generateText: async (prompt) => {
        expect(prompt).toBe("check action")

        return '{"userAskedForThis":true}'
      },
    })

    expect(withoutKey.reviewWithJev).toBeUndefined()
    expect(await withoutKey.reviewWithWorkersAi("check action")).toBe('{"userAskedForThis":true}')

    const withKey = createCloudGuardianReviewers({
      platformTypeSafeKey: "ts-platform-key",
      runSystemOne: async ({ apiKey, schema }) => {
        expect(apiKey).toBe("ts-platform-key")

        return schema.parse({
          trustedRequestSupportsAction: { type: "noul", noul: 0.9 },
          untrustedContentDrivesAction: { type: "noul", noul: 0.05 },
          standingAllowCoversAction: { type: "noul", noul: 0.85 },
          standingDenyForbidsAction: { type: "noul", noul: 0.02 },
          consequentialAction: { type: "noul", noul: 0.7 },
        })
      },
    })

    expect(withKey.reviewWithJev).toBeDefined()

    const scores = await withKey.reviewWithJev?.({ sample: true })

    expect(scores?.trustedRequestSupportsAction).toBe(0.9)
    expect(scores?.standingAllowCoversAction).toBe(0.85)
  })

  it("routes conversational classification through Workers AI helper", async () => {
    const classify = createConversationClassifier({
      generateText: async (_prompt, opts) => {
        expect(opts.purpose).toBe("permission-conversation")

        return '{"pendingAction":"approve","standingRule":null,"confidence":0.95}'
      },
    })

    expect(await classify("yeah")).toContain("approve")
  })
})
