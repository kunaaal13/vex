import { describe, expect, test } from "bun:test"

import { isPrivateHost, isPrivateIpv4, isPrivateIpv6 } from "./private-host"

describe("isPrivateHost", () => {
  test("private, loopback, link-local and metadata hosts in every spelling", () => {
    for (const host of [
      "localhost",
      "localhost.",
      "app.localhost",
      "printer.local",
      "metadata.google.internal",
      "metadata.google.internal.",
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "100.127.255.255",
      "192.0.0.8",
      "0.0.0.0",
      "[::1]",
      "[::]",
      "[::127.0.0.1]",
      "[::7f00:1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:a9fe:a9fe]",
      "[fe80::1]",
      "[fd12:3456::1]",
      "[64:ff9b::10.0.0.1]",
    ]) {
      expect(isPrivateHost(host)).toBe(true)
    }
  })

  test("public hosts, including names that start like a private address", () => {
    for (const host of [
      "example.com",
      "10.example.com",
      "127.0.0.1.nip.example",
      "100.128.0.1",
      "8.8.8.8",
      "[2606:4700::1111]",
      "[::ffff:8.8.8.8]",
      "",
    ]) {
      expect(isPrivateHost(host)).toBe(false)
    }
  })

  test("the family checks reject malformed literals", () => {
    expect(isPrivateIpv4("10.0.0")).toBe(false)
    expect(isPrivateIpv4("10.0.0.256")).toBe(false)
    expect(isPrivateIpv6("fe80::1::2")).toBe(false)
  })
})
