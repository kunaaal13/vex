// @ts-expect-error bun:test is a runtime module; its types are not in the worker tsconfig.
import { expect, test } from "bun:test"

import { clientIpFrom } from "./waitlist"

/** Cloudflare fills in `cf` on the request it hands the Worker; a test sets it the same way. */
function request(headers: Record<string, string>, clientIp?: string): Request {
  const built = new Request("https://tryvex.cc/", { headers })

  if (clientIp) Object.defineProperty(built, "cf", { value: { clientIp } })

  return built
}

test("the field Cloudflare sets outranks the header a caller can send", () => {
  const sent = request({ "cf-connecting-ip": "198.51.100.9" }, "203.0.113.7")

  expect(clientIpFrom(sent)).toBe("203.0.113.7")
})

test("the connecting-IP header is the fallback when the field is absent", () => {
  expect(clientIpFrom(request({ "cf-connecting-ip": "198.51.100.9" }))).toBe("198.51.100.9")
  expect(clientIpFrom(request({}))).toBeNull()
})
