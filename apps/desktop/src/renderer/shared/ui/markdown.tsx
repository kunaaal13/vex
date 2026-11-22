// Chat markdown on Words (@pierre/words): GitHub-flavoured markdown parsed in WebAssembly, with
// streaming built in (finished blocks stay put, unfinished syntax completes while text arrives).
// Vex's look comes from HTML hooks (shared/lib/markdown-html) and islands: tag pills, link icons,
// zoomable images and Mermaid diagrams are React components Words mounts into its output. Code
// blocks highlight with @pierre/highlights; math draws as SVG. Styles live in ./chat-markdown.css.

import {
  type Components,
  type PluginConfig,
  type ReactiveIslands,
  Markdown as WordsMarkdown,
} from "@pierre/words/react"
import { isString } from "@vex/core/utils/guards"
import { cn } from "cn"
import { type MouseEvent, use, useMemo, useState } from "react"

import { useCodeHighlighter } from "@/shared/hooks/use-code-highlighter"
import { protectLiteralMarkdownDollars } from "@/shared/lib/markdown-dollars"
import {
  codeHeaderHtml,
  displayMathHtml,
  type GithubAlertKind,
  githubAlertHtml,
  hardLineBreaks,
  imageHtml,
  islandHost,
  linkHtml,
  tagPillsHtml,
} from "@/shared/lib/markdown-html"
import { repairMarkdownTableDelimiters } from "@/shared/lib/markdown-table-repair"
import { type IconName, iconSvg } from "@/shared/ui/icons"

import { ChatImage } from "./chat-image"
import { LinkIcon } from "./link-chip"
import { MermaidDiagram } from "./mermaid-diagram"
import { MarkdownTag, type Tag, TagsContext, tagMap } from "./tag"

/** How one GitHub alert kind shows: its title and icon. */
interface AlertLook {
  title: string
  icon: IconName
}

const ALERTS = {
  note: { title: "Note", icon: "Info" },
  tip: { title: "Tip", icon: "Lightbulb" },
  important: { title: "Important", icon: "Info" },
  warning: { title: "Warning", icon: "TriangleAlert" },
  caution: { title: "Caution", icon: "OctagonAlert" },
} satisfies Record<GithubAlertKind, AlertLook>

function alertTitle(kind: GithubAlertKind): string {
  const { title, icon } = ALERTS[kind]

  return `<p class="markdown-alert-title">${iconSvg(icon, "size-[1.1em] shrink-0")}${title}</p>`
}

const COPY_LABEL = "Copy code"
const WRAP_ON_LABEL = "Wrap long lines"
const WRAP_OFF_LABEL = "Turn off line wrap"

const COPY_BUTTON =
  `<button type="button" data-vex-code="copy" aria-label="${COPY_LABEL}" title="${COPY_LABEL}">` +
  `${iconSvg("Copy", "code-action-rest")}${iconSvg("Check", "code-action-done")}</button>`

const WRAP_BUTTON =
  `<button type="button" data-vex-code="wrap" aria-pressed="false" aria-label="${WRAP_ON_LABEL}" ` +
  `title="${WRAP_ON_LABEL}">${iconSvg("WrapText")}</button>`

/** A code block's header buttons: wrap and copy, or only copy for a diagram. */
const codeActions = (language: string) =>
  language === "mermaid" ? COPY_BUTTON : WRAP_BUTTON + COPY_BUTTON

/** The hooks every reply uses: links, images, alerts, tables and code-block headers. */
const BASE_COMPONENTS = {
  a: linkHtml,
  img: imageHtml,
  blockquote: (html: string) => githubAlertHtml(html, alertTitle),
  table: (html: string) => `<div class="table-scroll">${html}</div>`,
  svg: displayMathHtml,
  div: (html: string) => codeHeaderHtml(html, codeActions),
} satisfies Components

/** The elements whose text can hold a tag; nested ones pass through again, which is harmless. */
const TEXT_ELEMENTS = ["p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"] as const

/** The hooks for a reply: the base ones, plus tag pills when any tag is known. */
function replyComponents(known: ReadonlyMap<string, Tag>): Components {
  if (known.size === 0) return BASE_COMPONENTS

  const isKnown = (token: string) => known.has(token.toLowerCase())
  const pills = (html: string) => tagPillsHtml(html, isKnown)
  const components: Components = { ...BASE_COMPONENTS }

  for (const element of TEXT_ELEMENTS) components[element] = pills

  return components
}

/** A Mermaid diagram, or its source with the reason when it cannot be drawn. */
function MermaidIsland({ source }: { source: string }) {
  const [error, setError] = useState<string | null>(null)

  if (error) {
    return (
      <>
        <p className="chat-markdown-codeblock__error">Could not draw the diagram: {error}</p>
        <pre>
          <code>{source}</code>
        </pre>
      </>
    )
  }

  return <MermaidDiagram source={source} onError={setError} />
}

// Module-level so Words keeps each island mounted between renders.
const ISLANDS = {
  tag: {
    render: ({ token }) =>
      isString(token) ? <MarkdownTag token={token}>{token}</MarkdownTag> : null,
  },
  "link-icon": {
    render: ({ url }) => (isString(url) ? <LinkIcon url={url} /> : null),
  },
  image: {
    render: ({ src, alt }) =>
      isString(src) ? <ChatImage src={src} alt={isString(alt) ? alt : ""} /> : null,
  },
  mermaid: {
    render: ({ source }) => (isString(source) ? <MermaidIsland source={source} /> : null),
  },
} satisfies ReactiveIslands

/** A finished `mermaid` fence draws as a diagram; while it streams it shows as code. */
const RENDERERS: NonNullable<PluginConfig["renderers"]> = [
  {
    language: "mermaid",
    frame: true,
    render: ({ code, isIncomplete }) =>
      isIncomplete ? null : islandHost("div", "mermaid", { id: code, source: code }, ""),
  },
]

/** Raw HTML a reply may use: models write `<br>` for line breaks, often in table cells. */
const ALLOWED_HTML = { br: [] }

/** How long the copy button shows its check. */
const COPIED_MS = 1500

/** Turns a code block's line wrap on or off. */
function toggleWrap(block: HTMLElement, button: HTMLElement): void {
  const wrap = block.dataset.wrap !== "true"
  const label = wrap ? WRAP_OFF_LABEL : WRAP_ON_LABEL

  block.dataset.wrap = String(wrap)
  button.setAttribute("aria-pressed", String(wrap))
  button.setAttribute("aria-label", label)
  button.title = label
}

/** Copies a code block's source and shows the check for a moment. */
async function copyCode(block: HTMLElement, button: HTMLElement): Promise<void> {
  const code = block.dataset.code ?? block.querySelector("pre code")?.textContent ?? ""

  try {
    await navigator.clipboard.writeText(code)
  } catch {
    // Clipboard access denied: the button simply stays in its resting state.
    return
  }

  button.dataset.copied = "true"
  window.setTimeout(() => delete button.dataset.copied, COPIED_MS)
}

/** The code-block header buttons, handled once for the whole reply. */
function onCodeAction(event: MouseEvent<HTMLDivElement>): void {
  if (!(event.target instanceof Element)) return

  const button = event.target.closest<HTMLButtonElement>("button[data-vex-code]")
  const block = button?.closest<HTMLElement>('[data-markdown="code-block"]')

  if (!button || !block) return

  if (button.dataset.vexCode === "wrap") {
    toggleWrap(block, button)

    return
  }

  void copyCode(block, button)
}

/** The text Words parses: tables repaired, then literal dollars escaped or line breaks kept. */
function prepare(text: string, variant: MarkdownVariant): string {
  const tables = repairMarkdownTableDelimiters(text)

  return variant === "assistant" ? protectLiteralMarkdownDollars(tables) : hardLineBreaks(tables)
}

/** `assistant` is a model's authored markdown; `user` is what a person typed. */
export type MarkdownVariant = "assistant" | "user"

/**
 * A model's reply as GitHub-flavoured markdown with the chat typography. Pass `streaming` while
 * the reply is still arriving. Raw HTML in the text is not rendered, except `<br>`.
 * `variant="user"` renders what a person typed: single newlines break and dollars are never
 * math. `@Name`, `/skill` and `#server` tags in `tags` (or a `TagsContext` higher up) show as
 * pills.
 */
export function Markdown({
  text,
  streaming = false,
  variant = "assistant",
  tags,
  className,
}: {
  text: string
  streaming?: boolean
  variant?: MarkdownVariant
  /** Bots, skills and servers whose tags show as pills. */
  tags?: readonly Tag[] | undefined
  className?: string
}) {
  const inherited = use(TagsContext)
  const highlighter = useCodeHighlighter()

  const known = useMemo(() => (tags ? tagMap(tags) : inherited), [tags, inherited])
  const components = useMemo(() => replyComponents(known), [known])
  const prepared = useMemo(() => prepare(text, variant), [text, variant])

  const plugins = useMemo(() => {
    const config: PluginConfig = { renderers: RENDERERS }

    if (highlighter) config.code = highlighter

    return config
  }, [highlighter])

  return (
    <TagsContext value={known}>
      <WordsMarkdown
        className={cn(
          "chat-markdown w-full min-w-0 text-md leading-relaxed text-foreground",
          className,
        )}
        isAnimating={streaming}
        math={variant === "assistant"}
        allowedHtml={ALLOWED_HTML}
        components={components}
        plugins={plugins}
        islands={ISLANDS}
        controls={false}
        lineNumbers={false}
        onClick={onCodeAction}
      >
        {prepared}
      </WordsMarkdown>
    </TagsContext>
  )
}
