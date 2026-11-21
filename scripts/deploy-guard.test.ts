import { describe, expect, test } from "bun:test"

import { LOCAL_DEPLOY_OVERRIDE, localDeployRefusal } from "./deploy-guard"

describe("localDeployRefusal", () => {
  test("refuses without the override and points at the release workflow", () => {
    expect(localDeployRefusal({})).toContain(".github/workflows/release.yml")
  })

  test("refuses an override set to anything but 1", () => {
    expect(localDeployRefusal({ [LOCAL_DEPLOY_OVERRIDE]: "true" })).not.toBeNull()
  })

  test("allows a deliberate break-glass deploy", () => {
    expect(localDeployRefusal({ [LOCAL_DEPLOY_OVERRIDE]: "1" })).toBeNull()
  })
})
