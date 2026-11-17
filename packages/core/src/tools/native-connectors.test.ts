import { describe, expect, test } from "bun:test"

import { FEATURED_MCP_SERVERS } from "./mcp-directory"
import { NATIVE_CONNECTORS, nativeConnectorOf, nativeUrl } from "./native-connectors"

describe("nativeConnectorOf", () => {
  test("reads a kriya:// address", () => {
    expect(nativeConnectorOf("kriya://gmail")).toBe("gmail")
    expect(nativeConnectorOf(nativeUrl("google-calendar"))).toBe("google-calendar")
  })

  test("ignores real server URLs and unknown connectors", () => {
    expect(nativeConnectorOf("https://gmail.example/mcp")).toBeNull()
    expect(nativeConnectorOf("kriya://drive")).toBeNull()
    expect(nativeConnectorOf("not a url")).toBeNull()
  })

  test("every Google directory entry is a native connector", () => {
    for (const entry of FEATURED_MCP_SERVERS) {
      if (entry.category === "google") expect(nativeConnectorOf(entry.url)).not.toBeNull()
    }
  })

  test("tool names are unique per connector", () => {
    for (const connector of Object.values(NATIVE_CONNECTORS)) {
      const names = connector.tools.map((tool) => tool.name)

      expect(new Set(names).size).toBe(names.length)
    }
  })
})
