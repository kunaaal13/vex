import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

import { COLLECT_PAGE } from "./page-snapshot"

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
