import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

import { checkUrl, COLLECT_PAGE } from "./page-snapshot"

type Snapshot = {
  url: string
  title: string
  text: string
  controls: Array<{ label: string; href: string | null }>
}

function isSnapshot(value: unknown): value is Snapshot {
  return (
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string" &&
    "controls" in value &&
    Array.isArray(value.controls)
  )
}

/** Runs the real in-page script with just the DOM surface it touches. */
function collect(document: unknown, location: unknown, getComputedStyle: unknown): Snapshot {
  const value: unknown = runInNewContext(COLLECT_PAGE, { document, location, getComputedStyle })

  if (!isSnapshot(value)) throw new Error("The page script did not return a snapshot")

  return value
}

function styleMock() {
  let display = ""
  let priority = ""

  return {
    get display() {
      return display
    },
    set display(value: string) {
      display = value
      priority = ""
    },
    getPropertyPriority(name: string) {
      return name === "display" ? priority : ""
    },
    setProperty(name: string, value: string, newPriority = "") {
      if (name === "display") {
        display = value
        priority = value ? newPriority : ""
      }
    },
  }
}

function element(init: Record<string, unknown> = {}) {
  const attributes: Record<string, string> = {}

  return {
    tagName: "BUTTON",
    disabled: false,
    style: styleMock(),
    isContentEditable: false,
    innerText: "",
    checked: false,
    getAttribute(name: string) {
      return attributes[name] ?? null
    },
    setAttribute(name: string, value: string) {
      attributes[name] = value
    },
    removeAttribute(name: string) {
      delete attributes[name]
    },
    getBoundingClientRect() {
      return { width: 100, height: 20 }
    },
    ...init,
  }
}

function documentMock(editables: unknown[], controls: unknown[], title: string) {
  return {
    title,
    body: { innerText: "Page text" },
    querySelectorAll(selector: string) {
      if (selector === "[data-kb-ref]") return []

      if (selector === "[contenteditable]") return editables

      return [...editables, ...controls]
    },
  }
}

const visible = () => ({ visibility: "visible", display: "block" })
const location = { href: "https://example.com/" }

describe("COLLECT_PAGE redaction", () => {
  test("a short editable value masks an ordinary line containing it", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "a" })
    const button = element({ innerText: "About a page" })

    const page = collect(
      {
        title: "About a page",
        body: {
          get innerText() {
            return editable.style.display === "none" ? "About a page" : "a\nAbout a page"
          },
        },
        querySelectorAll(selector: string) {
          if (selector === "[data-kb-ref]") return []

          if (selector === "[contenteditable]") return [editable]

          return [editable, button]
        },
      },
      { href: "https://example.com/" },
      () => ({ visibility: "visible", display: "block" }),
    )

    // Security first: a line with any editable value is hidden, even a one-character one.
    expect(page.text).toBe("[hidden]")
    expect(page.title).toBe("[hidden]")
    expect(page.controls.find((control) => control.label === "[hidden]")).toBeDefined()
    expect(editable.style.display).toBe("")
  })

  test("an editable value mirrored into an attribute is masked", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hunter2" })
    const button = element({ innerText: "Sign in" })

    button.setAttribute("aria-label", "Password: hunter2")

    const page = collect(documentMock([editable], [button], "Sign in"), location, visible)

    expect(page.controls.find((control) => control.label === "[hidden]")).toBeDefined()
  })

  test("an editable value mirrored into the title is masked", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hunter2" })

    const page = collect(
      documentMock([editable], [], "Account hunter2 dashboard"),
      location,
      visible,
    )

    expect(page.title).toBe("[hidden]")
  })

  test("an ordinary label without the editable value survives", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hunter2" })
    const button = element({ innerText: "Sign in" })

    const page = collect(documentMock([editable], [button], "Sign in"), location, visible)

    expect(page.controls.find((control) => control.label === "Sign in")).toBeDefined()
  })

  test("a one-character editable value in a label masks the whole label", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "a" })
    const button = element({ innerText: "Sign in" })

    button.setAttribute("aria-label", "Code: a")

    const page = collect(documentMock([editable], [button], "Page"), location, visible)

    expect(page.controls.find((control) => control.label === "[hidden]")).toBeDefined()
  })

  test("an editable value mirrored into body text masks the whole line", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hunter2" })

    const page = collect(
      {
        title: "Page",
        body: {
          get innerText() {
            return editable.style.display === "none"
              ? "Visible line\nPassword: hunter2\nAnother line"
              : "hunter2\nVisible line\nPassword: hunter2\nAnother line"
          },
        },
        querySelectorAll(selector: string) {
          if (selector === "[data-kb-ref]") return []

          if (selector === "[contenteditable]") return [editable]

          return [editable]
        },
      },
      location,
      visible,
    )

    expect(page.text).toBe("Visible line\n[hidden]\nAnother line")
  })

  test("an inline !important display value is restored after collection", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hunter2" })

    editable.style.setProperty("display", "block", "important")

    collect(
      {
        title: "Page",
        body: { innerText: "Page text" },
        querySelectorAll(selector: string) {
          if (selector === "[data-kb-ref]") return []

          if (selector === "[contenteditable]") return [editable]

          return [editable]
        },
      },
      location,
      visible,
    )

    expect(editable.style.display).toBe("block")
    expect(editable.style.getPropertyPriority("display")).toBe("important")
  })

  test("a short editable value mirrored into body text masks the whole line", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "hi" })

    const page = collect(
      {
        title: "Page",
        body: {
          get innerText() {
            return editable.style.display === "none"
              ? "Visible line\nCode: hi\nAnother line"
              : "hi\nVisible line\nCode: hi\nAnother line"
          },
        },
        querySelectorAll(selector: string) {
          if (selector === "[data-kb-ref]") return []

          if (selector === "[contenteditable]") return [editable]

          return [editable]
        },
      },
      location,
      visible,
    )

    expect(page.text).toBe("Visible line\n[hidden]\nAnother line")
  })

  test("an editable value mirrored into a link href masks the whole href", () => {
    const editable = element({ tagName: "DIV", isContentEditable: true, innerText: "secret" })
    const link = element({ tagName: "A" })

    link.setAttribute("href", "/reset?token=secret")

    const page = collect(documentMock([editable], [link], "Page"), location, visible)

    expect(page.controls.find((control) => control.href === "[hidden]")).toBeDefined()
  })

  test("a multiline editable mirrored across lines masks every line it touches", () => {
    const editable = element({
      tagName: "DIV",
      isContentEditable: true,
      innerText: "secret one\nsecret two",
    })

    const page = collect(
      {
        title: "Page",
        body: {
          get innerText() {
            return editable.style.display === "none"
              ? "Visible\nsecret one\nsecret two\nTail"
              : "secret one\nsecret two\nVisible\nsecret one\nsecret two\nTail"
          },
        },
        querySelectorAll(selector: string) {
          if (selector === "[data-kb-ref]") return []

          if (selector === "[contenteditable]") return [editable]

          return [editable]
        },
      },
      location,
      visible,
    )

    expect(page.text).toBe("Visible\n[hidden]\n[hidden]\nTail")
  })

  test("a multiline editable mirrored into a title is masked as a whole field", () => {
    const editable = element({
      tagName: "DIV",
      isContentEditable: true,
      innerText: "first\nsecond",
    })

    const page = collect(
      documentMock([editable], [], "Account first second here"),
      location,
      visible,
    )

    expect(page.title).toBe("[hidden]")
  })
})

/** Mocks Cloudflare's DNS JSON API so the default DoH resolver can be tested offline. */
function mockDoh(answers: Record<string, unknown>) {
  const calls: Array<{ url: string; accept: string }> = []
  const original = globalThis.fetch

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const type = new URL(url).searchParams.get("type") ?? ""

    calls.push({ url, accept: new Headers(init?.headers).get("accept") ?? "" })

    return new Response(JSON.stringify(answers[type] ?? { Answer: [] }), {
      status: 200,
      headers: { "content-type": "application/dns-json" },
    })
  }) as typeof fetch

  return {
    calls,
    restore() {
      globalThis.fetch = original
    },
  }
}

describe("checkUrl", () => {
  test("rejects a hostname that resolves to a private address", async () => {
    const result = await checkUrl("http://looks-public.example.com/", async () => ["127.0.0.1"])

    expect(result).toEqual({ error: "Private and local addresses cannot be opened." })
  })

  test("rejects a hostname that resolves to a private IPv6 address", async () => {
    const result = await checkUrl("http://looks-public.example.com/", async () => ["::1"])

    expect(result).toEqual({ error: "Private and local addresses cannot be opened." })
  })

  test("allows a hostname that resolves to public addresses", async () => {
    const result = await checkUrl("http://example.com/page", async () => ["93.184.216.34"])

    expect(result).toEqual({ url: "http://example.com/page" })
  })

  test("keeps literal-IP and invalid-URL checks before resolution", async () => {
    expect(await checkUrl("http://127.0.0.1/")).toEqual({
      error: "Private and local addresses cannot be opened.",
    })
    expect(await checkUrl("not a url")).toEqual({
      error: "Not a URL. Give a full http or https address.",
    })
  })

  test("a resolution failure returns a clear error", async () => {
    const result = await checkUrl("http://down.example.com/", async () => {
      throw new Error("offline")
    })

    expect(result).toEqual({ error: "The host could not be resolved." })
  })

  test("no resolved addresses is a resolution failure", async () => {
    expect(await checkUrl("http://empty.example.com/", async () => [])).toEqual({
      error: "The host could not be resolved.",
    })
  })

  test("a public IP literal skips resolution", async () => {
    let called = false

    const result = await checkUrl("http://93.184.216.34/", async () => {
      called = true

      return []
    })

    expect(result).toEqual({ url: "http://93.184.216.34/" })
    expect(called).toBe(false)
  })

  test("default resolver queries DoH A and AAAA and refuses a private answer", async () => {
    const doh = mockDoh({
      A: { Answer: [{ type: 1, data: "93.184.216.34" }] },
      AAAA: { Answer: [{ type: 28, data: "::1" }] },
    })

    try {
      const result = await checkUrl("http://doh-private.example.com/")

      expect(result).toEqual({ error: "Private and local addresses cannot be opened." })

      const types = doh.calls.map((call) => new URL(call.url).searchParams.get("type"))

      expect(types).toContain("A")
      expect(types).toContain("AAAA")
      expect(
        doh.calls.every((call) => call.url.startsWith("https://cloudflare-dns.com/dns-query?")),
      ).toBe(true)
      expect(doh.calls.every((call) => call.accept === "application/dns-json")).toBe(true)
    } finally {
      doh.restore()
    }
  })

  test("default resolver allows a host whose DoH answers are all public", async () => {
    const doh = mockDoh({
      A: {
        Answer: [
          { type: 5, data: "cdn.example.com" },
          { type: 1, data: "93.184.216.34" },
        ],
      },
      AAAA: { Answer: [{ type: 28, data: "2606:2800:220:1:248:1893:25c8:1946" }] },
    })

    try {
      expect(await checkUrl("http://doh-public.example.com/page")).toEqual({
        url: "http://doh-public.example.com/page",
      })
    } finally {
      doh.restore()
    }
  })

  test("default resolver caches DoH answers within the TTL", async () => {
    const doh = mockDoh({
      A: { Answer: [{ type: 1, data: "93.184.216.34" }] },
      AAAA: { Answer: [] },
    })

    try {
      const first = await checkUrl("http://cached-host.example.com/")
      const second = await checkUrl("http://cached-host.example.com/")

      expect(first).toEqual({ url: "http://cached-host.example.com/" })
      expect(second).toEqual(first)
      expect(doh.calls.length).toBe(2)
    } finally {
      doh.restore()
    }
  })
})
