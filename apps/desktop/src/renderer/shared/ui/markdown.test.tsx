import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { Markdown } from "./markdown"

afterEach(cleanup)

/** Words draws math as an SVG labelled with its TeX. */
const math = (container: HTMLElement) => container.querySelector('svg[role="img"][aria-label]')

test("plain markdown and literal prices keep their text without math", () => {
  const view = render(<Markdown text="**Total:** $5 to $10, or $5-$10" />)

  expect(view.container.textContent).toContain("Total: $5 to $10, or $5-$10")
  expect(view.container.querySelector("strong")?.textContent).toBe("Total:")
  expect(math(view.container)).toBeNull()
})

test("authored math draws as SVG", () => {
  const view = render(<Markdown text="Answer: $x^2$" />)

  expect(math(view.container)?.getAttribute("aria-label")).toBe("x^2")
})

test("user text never reads dollars as math and keeps single line breaks", () => {
  const view = render(<Markdown variant="user" text={"$x^2$\nnext"} />)

  expect(view.container.textContent).toContain("$x^2$")
  expect(math(view.container)).toBeNull()
  expect(view.container.querySelector("br")).not.toBeNull()
})

test("a known tag shows as a pill and an unknown one stays text", () => {
  const view = render(
    <Markdown text="Ask /research, not /other" tags={[{ kind: "skill", name: "research" }]} />,
  )

  expect(view.container.querySelector('[data-tag="/research"]')).not.toBeNull()
  expect(view.container.textContent).toContain("not /other")
})

test("a GitHub alert gets its title", () => {
  const view = render(<Markdown text={"> [!TIP]\n> Use the cache"} />)
  const alert = view.container.querySelector('blockquote[data-github-alert="tip"]')

  expect(alert?.querySelector(".markdown-alert-title")?.textContent).toBe("Tip")
  expect(alert?.textContent).toContain("Use the cache")
})

test("a typed message renders a GitHub alert too", () => {
  const view = render(<Markdown variant="user" text={"> [!NOTE]\n> Read this"} />)
  const alert = view.container.querySelector('blockquote[data-github-alert="note"]')

  expect(alert?.querySelector(".markdown-alert-title")?.textContent).toBe("Note")
  expect(alert?.textContent).toContain("Read this")
})

test("a streaming reply keeps its settled paragraph node as text arrives", () => {
  const view = render(<Markdown streaming text={"First paragraph.\n\nSecond"} />)
  const first = view.container.querySelector("p")

  view.rerender(<Markdown streaming text={"First paragraph.\n\nSecond and more"} />)

  expect(view.container.querySelector("p")).toBe(first)
  expect(view.container.textContent).toContain("Second and more")
})

test("a code block has wrap and copy buttons in its header", () => {
  const view = render(<Markdown text={"```ts\nconst a = 1\n```"} />)
  const header = view.container.querySelector('[data-markdown="code-header"]')

  expect(header?.querySelector('[data-vex-code="wrap"]')).not.toBeNull()
  expect(header?.querySelector('[data-vex-code="copy"]')).not.toBeNull()
})

test("an image from another site waits for the reader, naming its host", async () => {
  const view = render(<Markdown text="![Chart](https://tracker.example/pixel.png)" />)
  const open = await view.findByRole("link", { name: "Open image" })

  expect(view.container.querySelector('img[src^="https://tracker.example"]')).toBeNull()
  expect(view.container.textContent).toContain("tracker.example")
  expect(open.getAttribute("href")).toBe("https://tracker.example/pixel.png")
})

test("an image the app serves itself shows at once", async () => {
  const view = render(<Markdown text="![Plot](/api/attachments/plot.png)" />)

  await view.findByRole("img", { name: "Plot" })
  expect(view.container.querySelector('img[src="/api/attachments/plot.png"]')).not.toBeNull()
})

test("a link's site icon is not fetched until the reader points at the link", async () => {
  const requested: string[] = []
  const RealImage = globalThis.Image

  // The favicon probe loads through `new Image()`; record what it would fetch.
  globalThis.Image = class extends RealImage {
    override set src(value: string) {
      requested.push(value)
    }
  }

  try {
    const view = render(<Markdown text="See [the docs](https://docs.example/start)" />)
    const link = await view.findByRole("link", { name: /the docs/ })

    expect(requested).toEqual([])
    fireEvent.pointerEnter(link)
    await waitFor(() => expect(requested).toEqual(["/api/site-favicon?domain=docs.example"]))
  } finally {
    globalThis.Image = RealImage
  }
})
