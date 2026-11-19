// Chat markdown: compact headings, tinted inline code, fenced code blocks with a language
// label, wrap toggle, copy button and Shiki highlighting, GFM tables and task lists, GitHub alerts,
// KaTeX math, and streaming-safe parsing (settled blocks are parsed once). Styles live in ./chat-
// markdown.css.

// KaTeX's stylesheet is imported once in app/styles/index.css (tokens.css).
import { hasKey, isArray, isNil, isNull, isString, isUndefined } from "@vex/core/shared/guards"
import { cn } from "cn"
import {
  createContext,
  Fragment,
  isValidElement,
  memo,
  type ReactNode,
  use,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import ReactMarkdown, { type Components, type Options } from "react-markdown"
import remarkBreaks from "remark-breaks"
import remarkGfm from "remark-gfm"

import { useNearViewport } from "@/shared/hooks/use-near-viewport"
import { useStreamingMarkdownChildren } from "@/shared/hooks/use-streaming-markdown-children"
import { useThrottledValue } from "@/shared/hooks/use-throttled-value"
import { currentCodeTheme, type CodeThemeId, subscribeCodeTheme } from "@/shared/lib/code-theme"
import { isBareLink, isExternalHttp } from "@/shared/lib/link-chips"
import {
  markdownUrlTransform,
  protectLiteralMarkdownDollars,
  rehypeRestoreLiteralDollars,
} from "@/shared/lib/markdown-dollars"
import { repairMarkdownTableDelimiters } from "@/shared/lib/markdown-table-repair"
import type { HastContent, HastElement } from "@/shared/lib/markdown-tree"
import { type GithubAlertKind, remarkGithubAlerts } from "@/shared/lib/remark-github-alerts"
import { remarkHtmlBreaks } from "@/shared/lib/remark-html-breaks"
import { remarkTags } from "@/shared/lib/remark-tags"
import type { StreamingMarkdownBlock } from "@/shared/lib/streaming-markdown-blocks"
import {
  cachedHighlightHtml,
  highlightHtml,
  MAX_HIGHLIGHT_CHARS,
  retainHighlightWorker,
  streamingHighlightIntervalMs,
} from "@/shared/lib/syntax-highlight"
import { Button } from "@/shared/ui/button"
import {
  Code,
  Flowchart,
  InfoIcon,
  LightbulbIcon,
  type IconComponent,
  OctagonAlertIcon,
  TriangleAlertIcon,
  WrapTextIcon,
} from "@/shared/ui/icons"
import { IconTooltip } from "@/shared/ui/tooltip"

import { CopyButton } from "./copy-button"
import { ZoomableImage } from "./image-viewer"
import { EXTERNAL_LINK_CLASS, InlineLinkChip, LinkIcon } from "./link-chip"
import { MermaidDiagram } from "./mermaid-diagram"
import { MarkdownTag, type Tag, TagsContext, tagMap } from "./tag"

type RemarkPlugins = NonNullable<Options["remarkPlugins"]>

type RehypePlugins = NonNullable<Options["rehypePlugins"]>

// Math is not here: withMath (shared/lib/markdown-math) adds remark-math and KaTeX, loaded only
// for replies with a dollar sign. protectLiteralMarkdownDollars keeps prices ("$5 to $10")
// literal before parsing, and rehypeRestoreLiteralDollars puts them back afterwards.
const REMARK_PLUGINS: RemarkPlugins = [remarkGfm, remarkGithubAlerts, remarkHtmlBreaks, remarkTags]
const REHYPE_PLUGINS: RehypePlugins = [rehypeRestoreLiteralDollars]

// What people type is casual, not authored markdown: single newlines break, and there is no math.
const USER_REMARK_PLUGINS: RemarkPlugins = [remarkGfm, remarkBreaks, remarkHtmlBreaks, remarkTags]

/** How one GitHub alert kind shows: its title and icon. */
interface AlertLook {
  title: string
  icon: IconComponent
}

const ALERTS = {
  note: { title: "Note", icon: InfoIcon },
  tip: { title: "Tip", icon: LightbulbIcon },
  important: { title: "Important", icon: InfoIcon },
  warning: { title: "Warning", icon: TriangleAlertIcon },
  caution: { title: "Caution", icon: OctagonAlertIcon },
} satisfies Record<GithubAlertKind, AlertLook>

const LANGUAGE_CLASS = /(?:^|\s)language-(\S+)/

// Whether the reply is still streaming; code blocks throttle their re-highlighting then.
const StreamingContext = createContext(false)

function isAlertKind(value: unknown): value is GithubAlertKind {
  return isString(value) && hasKey(ALERTS, value)
}

// Plain text of a hast node.
function hastText(node: HastElement | HastContent | undefined): string {
  if (isUndefined(node)) return ""

  if (node.type === "element") {
    return node.children.map((child) => hastText(child)).join("")
  }

  return node.value
}

// The fenced code element inside a `pre`: its language and source text.
function fencedCode(preNode: HastElement | undefined): { language: string; code: string } | null {
  const child = preNode?.children[0]

  if (child?.type !== "element" || child.tagName !== "code") {
    return null
  }

  const { className } = child.properties
  const classNames = isArray(className) ? className.join(" ") : ""
  const language = LANGUAGE_CLASS.exec(classNames)?.[1] ?? "text"

  return { language, code: hastText(child).replace(/\n$/, "") }
}

function PlainCode({ code }: { code: string }) {
  return (
    <pre>
      <code>{code}</code>
    </pre>
  )
}

/**
 * A block's highlighted HTML: the cached markup for these exact inputs if it is in memory, else
 * the last HTML the worker sent for this block, which stays up while the next one is tokenised so
 * a re-highlight mid-stream never flashes unhighlighted text. Null until the first result.
 */
function useHighlightedHtml(language: string, codeTheme: CodeThemeId, code: string): string | null {
  const cached = useMemo(
    () => cachedHighlightHtml(language, codeTheme, code),
    [language, codeTheme, code],
  )
  const [arrived, setArrived] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function fill() {
      const html = await highlightHtml(language, codeTheme, code, controller.signal)

      if (!isNull(html) && !controller.signal.aborted) setArrived(html)
    }

    void fill()

    return () => controller.abort()
  }, [language, codeTheme, code])

  return cached ?? arrived
}

function HighlightedCode({ code, language }: { code: string; language: string }) {
  const streaming = use(StreamingContext)

  const throttledCode = useThrottledValue(
    code,
    streaming,
    streamingHighlightIntervalMs(code.length),
  )

  const codeTheme = useSyncExternalStore(subscribeCodeTheme, currentCodeTheme)

  // The tokenising worker lives as long as a block is on screen.
  useEffect(() => retainHighlightWorker(), [])

  const html = useHighlightedHtml(language, codeTheme, throttledCode)

  // Shiki escapes the code; the HTML holds only its own <pre>/<span> markup.
  const markup = useMemo(() => (isNull(html) ? null : { __html: html }), [html])

  if (isNull(markup)) {
    return <PlainCode code={code} />
  }

  return <div dangerouslySetInnerHTML={markup} />
}

/**
 * A `mermaid` fence: the diagram once the reply has finished streaming, with a toggle back to the
 * code and the code shown with the reason when it cannot be drawn.
 */
function MermaidBlock({ code }: { code: string }) {
  const streaming = use(StreamingContext)

  const [showCode, setShowCode] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const diagram = !streaming && !showCode && isNull(error) && code.trim().length > 0
  const label = showCode ? "Show diagram" : "Show code"

  return (
    <div className="chat-markdown-codeblock">
      <div className="chat-markdown-codeblock__header">
        <span className="chat-markdown-codeblock__lang">mermaid</span>
        <div className="chat-markdown-codeblock__actions">
          {streaming || error ? null : (
            <IconTooltip label={label}>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setShowCode((value) => !value)}
                aria-label={label}
              >
                {showCode ? (
                  <Flowchart aria-hidden="true" className="size-3" />
                ) : (
                  <Code aria-hidden="true" className="size-3" />
                )}
              </Button>
            </IconTooltip>
          )}
          <CopyButton text={code} label="Copy code" />
        </div>
      </div>
      {error ? (
        <p className="chat-markdown-codeblock__error">Could not draw the diagram: {error}</p>
      ) : null}
      <div className="chat-markdown-codeblock__body">
        {diagram ? (
          <MermaidDiagram source={code} onError={setError} />
        ) : (
          <HighlightedCode code={code} language="mermaid" />
        )}
      </div>
    </div>
  )
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [wrap, setWrap] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const near = useNearViewport(body)

  const label = wrap ? "Turn off line wrap" : "Wrap long lines"
  const plain = useMemo(() => <PlainCode code={code} />, [code])

  return (
    <div className="chat-markdown-codeblock" data-wrap={wrap}>
      <div className="chat-markdown-codeblock__header">
        <span className="chat-markdown-codeblock__lang">{language}</span>
        <div className="chat-markdown-codeblock__actions">
          <IconTooltip label={label}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setWrap((value) => !value)}
              aria-pressed={wrap}
              aria-label={label}
            >
              <WrapTextIcon aria-hidden="true" className="size-3" />
            </Button>
          </IconTooltip>
          <CopyButton text={code} label="Copy code" />
        </div>
      </div>
      <div ref={body} className="chat-markdown-codeblock__body">
        {code.length > MAX_HIGHLIGHT_CHARS || !near ? (
          plain
        ) : (
          <HighlightedCode code={code} language={language} />
        )}
      </div>
    </div>
  )
}

// Module-level so React keeps each code block's wrap and copy state between renders.
const COMPONENTS: Components = {
  a: ({ node, href, children, ...props }) => {
    if (!isExternalHttp(href)) {
      return (
        <a target="_blank" rel="noopener noreferrer" href={href} {...props}>
          {children}
        </a>
      )
    }

    // A pasted or autolinked URL reads as a chip; an authored [label](url) keeps its label.
    if (isBareLink(hastText(node), href)) return <InlineLinkChip url={href} />

    return (
      <a
        {...props}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={EXTERNAL_LINK_CLASS}
      >
        <LinkIcon url={href} />
        {children}
      </a>
    )
  },
  span: ({ node: _node, children, ...props }) => {
    const token: unknown = hasKey(props, "data-tag") ? props["data-tag"] : null

    if (!isString(token)) return <span {...props}>{children}</span>

    return <MarkdownTag token={token}>{children}</MarkdownTag>
  },
  // Task-list checkboxes show state; the reply is not a form.
  input: ({ node: _node, type, checked }) =>
    type === "checkbox" ? (
      <input type="checkbox" checked={checked === true} disabled readOnly />
    ) : null,
  img: ({ src, alt }) => (isString(src) ? <ZoomableImage src={src} alt={alt ?? ""} /> : null),
  pre: ({ node, children, ...props }) => {
    const fenced = fencedCode(node)

    if (isNull(fenced)) {
      return <pre {...props}>{children}</pre>
    }

    if (fenced.language === "mermaid") return <MermaidBlock code={fenced.code} />

    return <CodeBlock code={fenced.code} language={fenced.language} />
  },
  table: ({ node: _node, ...props }) => (
    <div className="table-scroll">
      <table {...props} />
    </div>
  ),
  blockquote: ({ node: _node, children, ...props }) => {
    const kind: unknown = hasKey(props, "data-github-alert") ? props["data-github-alert"] : null

    if (!isAlertKind(kind)) {
      return <blockquote {...props}>{children}</blockquote>
    }

    const { title, icon: Icon } = ALERTS[kind]

    return (
      <blockquote {...props}>
        <p className="markdown-alert-title">
          <Icon aria-hidden="true" className="size-[1.1em] shrink-0" />
          {title}
        </p>
        {children}
      </blockquote>
    )
  },
}

function isNodeList(value: ReactNode): value is readonly ReactNode[] {
  return isArray(value)
}

// One block's top-level elements. react-markdown's default export is synchronous and
// hook-free, so calling it yields the same tree it renders as a component.
function parseBlock(block: StreamingMarkdownBlock, options: Options): readonly ReactNode[] {
  const root = ReactMarkdown({ ...options, children: block.text })

  if (
    isValidElement<{ children?: ReactNode }>(root) &&
    root.type === Fragment &&
    isNull(root.key)
  ) {
    const children = root.props.children

    if (isNodeList(children)) {
      return children
    }

    return isNil(children) ? [] : [children]
  }

  return isNull(root) ? [] : [root]
}

/** `assistant` is a model's authored markdown; `user` is what a person typed. */
export type MarkdownVariant = "assistant" | "user"

const PARSE_OPTIONS: Record<MarkdownVariant, Options> = {
  assistant: {
    remarkPlugins: REMARK_PLUGINS,
    rehypePlugins: REHYPE_PLUGINS,
    components: COMPONENTS,
    urlTransform: markdownUrlTransform,
  },
  user: { remarkPlugins: USER_REMARK_PLUGINS, components: COMPONENTS },
}

/** The math-enabled assistant options once loaded; `null` until then or after a failed load. */
let mathOptions: Options | null = null
let mathLoad: Promise<Options | null> | null = null

/** Loads KaTeX once; a failed load is forgotten so a later reply can try again. */
function loadMathOptions(): Promise<Options | null> {
  mathLoad ??= import("@/shared/lib/markdown-math").then(
    (module) => {
      mathOptions = module.withMath(PARSE_OPTIONS.assistant)

      return mathOptions
    },
    () => {
      mathLoad = null

      return null
    },
  )

  return mathLoad
}

/**
 * Assistant parse options for text that may hold math: plain markdown until KaTeX has loaded
 * (or if it cannot), then the math options. Once a message asks for math it keeps them, so a
 * streaming reply never flips back and forth as dollar signs come and go.
 */
function useAssistantOptions(hasMath: boolean): Options {
  const [wantsMath, setWantsMath] = useState(hasMath)
  const [loaded, setLoaded] = useState(mathOptions)

  if (!wantsMath && hasMath) setWantsMath(true)

  useEffect(() => {
    if (!wantsMath || loaded) return undefined

    const controller = new AbortController()

    async function upgrade() {
      const options = await loadMathOptions()

      if (options && !controller.signal.aborted) setLoaded(options)
    }

    void upgrade()

    return () => controller.abort()
  }, [wantsMath, loaded])

  return wantsMath && loaded ? loaded : PARSE_OPTIONS.assistant
}

const ParsedMarkdown = memo(function ParsedMarkdown({
  text,
  streaming,
  options,
}: {
  text: string
  streaming: boolean
  options: Options
}) {
  const children = useStreamingMarkdownChildren(text, streaming, options, parseBlock)

  return <>{children}</>
})

/**
 * A model's reply as GitHub-flavoured markdown with the chat typography. Pass `streaming`
 * while the reply is still arriving: settled blocks are then parsed once and only the growing
 * tail re-parses per token. Raw HTML in the text is not rendered. `variant="user"` renders what a
 * person typed: single newlines break and dollars are never math. `@Name`, `/skill` and `#server`
 * tags in `tags` show as pills.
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
  // Without `tags`, a `TagsContext` set higher up (a whole chat) still applies.
  const known = useMemo(() => (tags ? tagMap(tags) : null), [tags])

  const repaired = useMemo(() => {
    const tables = repairMarkdownTableDelimiters(text)

    return variant === "assistant" ? protectLiteralMarkdownDollars(tables) : tables
  }, [text, variant])

  const deferred = useDeferredValue(repaired)

  const rendered = streaming ? deferred : repaired

  // Protection replaces every dollar that cannot open math, so one that survives it is math.
  const assistant = useAssistantOptions(variant === "assistant" && repaired.includes("$"))

  // One component for every option set, so upgrading to math re-parses without a remount.
  const body = (
    <ParsedMarkdown
      text={rendered}
      streaming={streaming}
      options={variant === "assistant" ? assistant : PARSE_OPTIONS.user}
    />
  )

  return (
    <div
      className={cn(
        "chat-markdown w-full min-w-0 text-md leading-relaxed text-foreground",
        className,
      )}
    >
      {known ? (
        <TagsContext value={known}>
          <StreamingContext value={streaming}>{body}</StreamingContext>
        </TagsContext>
      ) : (
        <StreamingContext value={streaming}>{body}</StreamingContext>
      )}
    </div>
  )
}
