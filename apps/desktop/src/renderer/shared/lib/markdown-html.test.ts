import { describe, expect, test } from "bun:test"

import {
  codeHeaderHtml,
  githubAlertHtml,
  hardLineBreaks,
  imageHtml,
  linkHtml,
  tagPillsHtml,
} from "./markdown-html"

const known = (token: string) => ["@muse", "/research", "#linear"].includes(token.toLowerCase())

describe("tagPillsHtml", () => {
  test("turns known tags into tag islands and leaves the rest as text", () => {
    const html = tagPillsHtml('<p data-markdown="p">Ask @Muse and @nobody</p>', known)

    expect(html).toContain('data-words-island="tag"')
    expect(html).toContain("&quot;token&quot;:&quot;@Muse&quot;")
    expect(html).toContain("and @nobody</p>")
  })

  test("leaves code, links and paths alone", () => {
    const html =
      '<p data-markdown="p"><code data-markdown="code">@Muse</code> ' +
      '<a data-markdown="a" href="https://x.dev">@Muse</a> src/research</p>'

    expect(tagPillsHtml(html, known)).toBe(html)
  })

  test("running twice changes nothing", () => {
    const once = tagPillsHtml('<li data-markdown="li">use /research on #linear</li>', known)

    expect(tagPillsHtml(once, known)).toBe(once)
    expect(once.match(/data-words-island="tag"/g)).toHaveLength(2)
  })
})

describe("linkHtml", () => {
  test("a bare URL becomes a chip with a short label and an icon island", () => {
    const url = "https://github.com/acme/app/pull/12"
    const html = linkHtml(`<a data-markdown="a" href="${url}">${url}</a>`)

    expect(html).toContain('data-link="chip"')
    expect(html).toContain('data-words-island="link-icon"')
    expect(html).toContain("acme/app#12")
    expect(html).toContain('target="_blank"')
  })

  test("an authored external link keeps its label", () => {
    const html = linkHtml('<a data-markdown="a" href="https://example.com">the docs</a>')

    expect(html).toContain('data-link="external"')
    expect(html).toContain("the docs</a>")
  })

  test("a non-http link only opens in a new tab", () => {
    expect(linkHtml('<a data-markdown="a" href="mailto:a@b.c">mail</a>')).toBe(
      '<a data-markdown="a" href="mailto:a@b.c" target="_blank" rel="noopener noreferrer">mail</a>',
    )
  })
})

test("imageHtml wraps an image in an island whose fallback never loads it", () => {
  const img = '<img data-markdown="img" src="https://x.dev/a.png" alt="A &amp; B" loading="lazy">'
  const html = imageHtml(img)

  expect(html).toContain('data-words-island="image"')
  expect(html).toContain("&quot;alt&quot;:&quot;A &amp; B&quot;")
  expect(html).toContain("<span data-words-island-fallback>A &amp; B</span>")
  expect(html).not.toContain("<img")
})

/** How a test renders an alert's title: its kind in a paragraph. */
const alertTitle = (kind: string) => `<p class="title">${kind}</p>`

describe("githubAlertHtml", () => {
  test("a marker on its own line becomes an alert", () => {
    const html = githubAlertHtml(
      '<blockquote data-markdown="blockquote">\n<p data-markdown="p">[!NOTE]\nRead this</p>\n</blockquote>',
      alertTitle,
    )

    expect(html).toBe(
      '<blockquote data-markdown="blockquote" data-github-alert="note">\n<p class="title">note</p>' +
        '<p data-markdown="p">Read this</p>\n</blockquote>',
    )
  })

  test("a marker alone in its paragraph drops that paragraph", () => {
    const html = githubAlertHtml(
      '<blockquote data-markdown="blockquote">\n<p data-markdown="p">[!WARNING]</p>\n<p data-markdown="p">Careful</p>\n</blockquote>',
      alertTitle,
    )

    expect(html).toContain('data-github-alert="warning"')
    expect(html).toContain('<p class="title">warning</p><p data-markdown="p">Careful</p>')
  })

  test("a marker ending in a hard break, as typed messages have, becomes an alert", () => {
    const html = githubAlertHtml(
      '<blockquote data-markdown="blockquote">\n<p data-markdown="p">[!TIP]<br data-markdown="br">\nUse the cache</p>\n</blockquote>',
      alertTitle,
    )

    expect(html).toBe(
      '<blockquote data-markdown="blockquote" data-github-alert="tip">\n<p class="title">tip</p>' +
        '<p data-markdown="p">Use the cache</p>\n</blockquote>',
    )
  })

  test("a marker followed by text on the same line is a plain quote", () => {
    const html =
      '<blockquote data-markdown="blockquote">\n<p data-markdown="p">[!NOTE] hi</p>\n</blockquote>'

    expect(githubAlertHtml(html, alertTitle)).toBe(html)
  })
})

test("codeHeaderHtml fills the button slot for the block's language", () => {
  const html = codeHeaderHtml(
    '<div data-markdown="code-header"><span>ts</span><span></span></div>',
    (language) => `<button>${language}</button>`,
  )

  expect(html).toBe(
    '<div data-markdown="code-header"><span>ts</span><span data-code-actions><button>ts</button></span></div>',
  )
  expect(codeHeaderHtml('<div data-markdown="code-block"></div>', () => "x")).toBe(
    '<div data-markdown="code-block"></div>',
  )
})

test("hardLineBreaks breaks single newlines outside fences", () => {
  expect(hardLineBreaks("one\ntwo\n\nthree")).toBe("one  \ntwo\n\nthree")
  expect(hardLineBreaks("```\na\nb\n```\nc\nd")).toBe("```\na\nb\n```\nc  \nd")
})
