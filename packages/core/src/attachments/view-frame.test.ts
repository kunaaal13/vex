import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

import { VIEW_CDN, VIEW_METHODS } from "@vex/core/attachments/html-view-schema"

import { prepareView } from "./html-view"
import {
  pinLibraryScripts,
  VIEW_CSP,
  VIEW_FRAME_HTML,
  VIEW_LIBRARY_SCRIPTS,
  viewFileName,
} from "./view-frame"

/** The policy's directives, by name. */
const directives = new Map(
  VIEW_CSP.split("; ").map((directive) => {
    const [name = "", ...sources] = directive.split(" ")

    return [name, sources] as const
  }),
)

describe("the view policy", () => {
  test("scripts load only from the pinned library folders, each ending in /", () => {
    const sources = directives.get("script-src") ?? []

    expect(sources).not.toContain(VIEW_CDN)
    expect(sources.filter((source) => source.startsWith("https:"))).toHaveLength(
      VIEW_LIBRARY_SCRIPTS.length,
    )

    for (const source of sources.filter((value) => value.startsWith("https:"))) {
      expect(source).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/[^/]+@\d+\.\d+\.\d+\/$/)
    }

    for (const script of VIEW_LIBRARY_SCRIPTS) {
      expect(sources.some((source) => script.startsWith(source))).toBe(true)
    }
  })

  test("styles and fonts load only from the font packages", () => {
    for (const name of ["style-src", "font-src"]) {
      const sources = directives.get(name) ?? []

      expect(sources).not.toContain(VIEW_CDN)
      expect(sources.some((source) => source.includes("@fontsource-variable/"))).toBe(true)
    }
  })

  test("frames, workers and connections fall back to none", () => {
    expect(directives.get("default-src")).toEqual(["'none'"])
    expect(directives.get("connect-src")).toEqual(["'none'"])

    for (const name of ["frame-src", "child-src", "worker-src", "object-src"]) {
      expect(directives.has(name)).toBe(false)
    }
  })
})

/** Fresh fakes of the DOM the frame page's script reaches for (it locks down their prototypes). */
function fakeDom() {
  class FakeNode {
    constructor(private readonly kind: number) {}

    get nodeType(): number {
      return this.kind
    }
  }

  class FakeNodeList {
    constructor(private readonly nodes: FakeNode[]) {}

    get length(): number {
      return this.nodes.length
    }

    item(index: number): FakeNode | null {
      return this.nodes[index] ?? null
    }
  }

  class FakeElement extends FakeNode {
    removed = false

    constructor(
      private readonly name: string,
      private readonly children: FakeElement[] = [],
    ) {
      super(1)
    }

    get tagName(): string {
      return this.name
    }

    remove(): void {
      this.removed = true
    }

    attachShadow(): void {}

    setHTMLUnsafe(): void {}

    querySelectorAll(selector: string): FakeNodeList {
      const names = new Set(selector.toUpperCase().split(","))
      const found: FakeElement[] = []
      const visit = (element: FakeElement) => {
        for (const child of element.children) {
          if (names.has(child.name)) found.push(child)

          visit(child)
        }
      }

      visit(this)

      return new FakeNodeList(found)
    }
  }

  class FakeRecord {
    constructor(private readonly nodes: FakeNode[]) {}

    get addedNodes(): FakeNodeList {
      return new FakeNodeList(this.nodes)
    }
  }

  class FakeDocument {
    static parseHTMLUnsafe(): void {}

    readonly calls: string[] = []

    open(): void {
      this.calls.push("open")
    }

    write(html: string): void {
      this.calls.push(`write ${html}`)
    }

    writeln(): void {}

    close(): void {
      this.calls.push("close")
    }
  }

  class FakeShadowRoot {
    setHTMLUnsafe(): void {}
  }

  class FakeParent {
    readonly posted: string[] = []

    postMessage(message: { method: string }): void {
      this.posted.push(message.method)
    }
  }

  return {
    FakeNode,
    FakeNodeList,
    FakeElement,
    FakeRecord,
    FakeDocument,
    FakeShadowRoot,
    FakeParent,
  }
}

interface ContentEvent {
  data: { jsonrpc: "2.0"; method: string; params: { html: string } }
  source: unknown
}

type Listener = (event: ContentEvent) => void

/** Runs the frame page's script against the fakes. */
function runFramePage() {
  const dom = fakeDom()
  const {
    FakeNode,
    FakeNodeList,
    FakeElement,
    FakeRecord,
    FakeDocument,
    FakeShadowRoot,
    FakeParent,
  } = dom
  const script = /<script>([\s\S]*)<\/script>/.exec(VIEW_FRAME_HTML)?.[1] ?? ""
  const parent = new FakeParent()
  const listeners: Listener[] = []
  const observers: ((records: InstanceType<typeof FakeRecord>[]) => void)[] = []
  const document = new FakeDocument()

  const window = {
    parent,
    RTCPeerConnection: {},
    webkitRTCPeerConnection: {},
    RTCDataChannel: {},
    RTCSessionDescription: {},
    RTCIceCandidate: {},
    WebTransport: {},
    XSLTProcessor: {},
    ShadowRoot: FakeShadowRoot,
    addEventListener: (_type: string, listener: Listener) => listeners.push(listener),
  }

  class FakeObserver {
    constructor(callback: (records: InstanceType<typeof FakeRecord>[]) => void) {
      observers.push(callback)
    }

    observe(): void {}
  }

  runInNewContext(script, {
    window,
    document,
    Document: FakeDocument,
    Element: FakeElement,
    Node: FakeNode,
    NodeList: FakeNodeList,
    MutationRecord: FakeRecord,
    MutationObserver: FakeObserver,
    ShadowRoot: FakeShadowRoot,
  })

  const send = (html: string) => {
    for (const listener of listeners)
      listener({
        data: { jsonrpc: "2.0", method: VIEW_METHODS.content, params: { html } },
        source: parent,
      })
  }

  return { ...dom, window, document, parent, observers, send }
}

describe("the view frame page", () => {
  test("takes WebRTC away for good before it writes the view", () => {
    const { window, parent } = runFramePage()

    for (const name of [
      "RTCPeerConnection",
      "webkitRTCPeerConnection",
      "RTCDataChannel",
      "RTCSessionDescription",
      "RTCIceCandidate",
      "WebTransport",
      "XSLTProcessor",
    ] as const) {
      expect(window[name]).toBeUndefined()
      expect(Object.getOwnPropertyDescriptor(window, name)).toMatchObject({
        configurable: false,
        writable: false,
      })
    }

    expect(parent.posted).toEqual([VIEW_METHODS.ready])
  })

  test("takes away what could hide a frame from it, and document.write", () => {
    const { FakeElement, FakeShadowRoot, FakeDocument } = runFramePage()

    const gone = { value: undefined, writable: false, configurable: false }

    for (const name of ["attachShadow", "setHTMLUnsafe"]) {
      expect(Object.getOwnPropertyDescriptor(FakeElement.prototype, name)).toMatchObject(gone)
    }

    for (const name of ["write", "writeln", "open", "close"]) {
      expect(Object.getOwnPropertyDescriptor(FakeDocument.prototype, name)).toMatchObject(gone)
    }

    expect(
      Object.getOwnPropertyDescriptor(FakeShadowRoot.prototype, "setHTMLUnsafe"),
    ).toMatchObject(gone)
    expect(Object.getOwnPropertyDescriptor(FakeDocument, "parseHTMLUnsafe")).toMatchObject(gone)
  })

  test("writes the first view once, with declarative shadow roots renamed", () => {
    const { document, send } = runFramePage()

    send('<template shadowrootmode="closed"><p>hi</p></template>')
    send("<p>second</p>")

    expect(document.calls).toEqual([
      "open",
      'write <template data-shadowrootmode="closed"><p>hi</p></template>',
      "close",
    ])
  })

  test("removes every nested frame the moment it is added, even with remove patched", () => {
    const { FakeElement, FakeNode, FakeRecord, observers, send } = runFramePage()

    send("<p>view</p>")

    const frame = new FakeElement("IFRAME")
    const nested = new FakeElement("IFRAME")
    const object = new FakeElement("OBJECT")
    const holder = new FakeElement("DIV", [new FakeElement("P", [nested, object])])
    const plain = new FakeElement("CANVAS")

    // A view could patch the prototype; the page saved the real `remove` first.
    Object.defineProperty(FakeElement.prototype, "remove", { value: () => {} })

    for (const observer of observers) {
      observer([new FakeRecord([frame, holder, plain, new FakeNode(3)])])
    }

    expect(observers).toHaveLength(1)
    expect([frame.removed, nested.removed, object.removed, plain.removed]).toEqual([
      true,
      true,
      true,
      false,
    ])
  })
})

/** A view with `head` in its head, through `prepareView`. */
const view = (head: string) => prepareView({ title: "T", html: `<head>${head}</head><p>x` })

describe("script URLs in a view", () => {
  test("the pinned libraries pass", () => {
    const tags = VIEW_LIBRARY_SCRIPTS.map((src) => `<script src="${src}"></script>`).join("")

    expect(view(tags)).toHaveProperty("view")
  })

  test("any other script URL is refused with the ones that work", () => {
    const result = view(`<script src='${VIEW_CDN}/npm/chart.js@4'></script>`)

    expect(result).toHaveProperty("error")
    expect(JSON.stringify(result)).toContain(VIEW_LIBRARY_SCRIPTS[0] ?? "")
  })

  test("a data-src attribute is not a script URL", () => {
    expect(view('<script data-src="x">var a = 1</script>')).toHaveProperty("view")
  })
})

describe("viewport heights in a view", () => {
  test("a vh length in a sheet or style attribute is refused", () => {
    expect(view("<style>main{min-height:100vh}</style>")).toHaveProperty("error")
    expect(view('<style></style><div style="height:.5svh"></div>')).toHaveProperty("error")
  })

  test("vh in script text, a comment or a base64 run passes", () => {
    expect(view('<script>var size = "100vh"</script>')).toHaveProperty("view")
    expect(view("<!-- 100vh --><style>a{color:red}</style>")).toHaveProperty("view")
    expect(view("<style>a{background:url(data:image/png;base64,ab+1vh)}</style>")).toHaveProperty(
      "view",
    )
  })
})

describe("pinLibraryScripts", () => {
  test("points unpinned Chart.js and D3 scripts at the pinned copies", () => {
    const html = [
      '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>',
      "<script src='https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.js'></script>",
      '<script src="https://unpkg.com/d3@7"></script>',
      '<script defer src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.0/chart.umd.min.js"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/lodash"></script>',
    ].join("\n")

    const pinned = pinLibraryScripts(html)

    for (const url of VIEW_LIBRARY_SCRIPTS) expect(pinned).toContain(url)

    expect(pinned.match(/chart\.js@4\.5\.1/g)?.length).toBe(3)
    expect(pinned).toContain("https://cdn.jsdelivr.net/npm/lodash")
  })

  test("leaves already pinned scripts as they are", () => {
    const html = `<script src="${VIEW_LIBRARY_SCRIPTS[0] ?? ""}"></script>`

    expect(pinLibraryScripts(html)).toBe(html)
  })
})

describe("viewFileName", () => {
  test("folds characters file systems refuse and adds .html", () => {
    expect(viewFileName('Q3 / revenue: "draft"')).toBe("Q3 revenue draft.html")
  })

  test("an empty title becomes View.html", () => {
    expect(viewFileName(" \n ")).toBe("View.html")
  })
})
