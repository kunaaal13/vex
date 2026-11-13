import { describe, expect, test } from "bun:test"

import { vendorSite } from "./link-chips"

describe("vendorSite", () => {
  test("drops service labels in front of the vendor's domain", () => {
    expect(vendorSite("https://mcp.zapier.com/api/v1/connect")).toBe("https://zapier.com")
    expect(vendorSite("https://mcp.api.getguru.com/mcp")).toBe("https://getguru.com")
    expect(vendorSite("https://app.circleback.ai/api/mcp")).toBe("https://circleback.ai")
    expect(vendorSite("https://coda.io/apis/mcp")).toBe("https://coda.io")
    expect(vendorSite("https://mcp.otter.ai/mcp")).toBe("https://otter.ai")
  })
})
