import { describe, expect, test } from "bun:test"

import { McpDirectoryEntry } from "@vex/core/protocol/hub-socket"

import { FEATURED_MCP_SERVERS, serverSlug } from "./mcp-directory"

describe("FEATURED_MCP_SERVERS", () => {
  test("every entry parses and sits on a shelf", () => {
    for (const entry of FEATURED_MCP_SERVERS) {
      expect(McpDirectoryEntry.parse(entry)).toEqual(entry)
      expect(entry.category).toBeDefined()
    }
  })

  test("ids are unique connection names", () => {
    const ids = FEATURED_MCP_SERVERS.map((entry) => entry.id)

    expect(new Set(ids).size).toBe(ids.length)

    for (const id of ids) expect(serverSlug(id)).toBe(id)
  })

  test("urls are unique, so a connected server maps back to one entry", () => {
    const urls = FEATURED_MCP_SERVERS.map((entry) => entry.url)

    expect(new Set(urls).size).toBe(urls.length)
  })

  test("token servers say where to get a token", () => {
    for (const entry of FEATURED_MCP_SERVERS) {
      if (entry.auth === "token") expect(entry.tokenHint).toBeTruthy()
    }
  })

  test("vendor skills name each skill once", () => {
    for (const entry of FEATURED_MCP_SERVERS) {
      const names = entry.skills?.names ?? []

      expect(new Set(names).size).toBe(names.length)
    }
  })
})
