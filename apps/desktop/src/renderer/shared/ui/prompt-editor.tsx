// The composer's text field on Lexical: plain text with inline mention tokens. The text it reports
// is plain (`@Name` for a mention), so nothing downstream changes.

import { LexicalComposer } from "@lexical/react/LexicalComposer"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin"
import {
  LexicalTypeaheadMenuPlugin,
  type MenuRenderFn,
  MenuOption,
  useBasicTypeaheadTriggerMatch,
} from "@lexical/react/LexicalTypeaheadMenuPlugin"
import { cn } from "cn"
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  COMMAND_PRIORITY_NORMAL,
  DecoratorNode,
  type EditorState,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_TAB_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  PASTE_COMMAND,
  type SerializedLexicalNode,
  type Spread,
  type TextNode,
} from "lexical"
import {
  type ClipboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"

import { useLatest } from "@/shared/hooks/use-latest"
import { isLongPaste } from "@/shared/lib/long-paste"
import { type RecallDirection, type RecallState, recallStep } from "@/shared/lib/prompt-recall"

import { Check, CornerDownLeft, type IconComponent } from "./icons"
import { Kbd, ShortcutKbd } from "./kbd"
import { isPill, type Tag, TAG_PREFIX, TagIcon, TagPill, tagToken } from "./tag"

/** New on every module reload, so hot reload remounts the editor with the new node classes. */
const EDITOR_RELOAD_KEY = Math.random().toString(36).slice(2)

type SerializedTagNode = Spread<{ tag: Tag }, SerializedLexicalNode>

/** A tag inside the editor: a pill that reads as `@Name`, `/skill` or `#server` in the text. */
class TagNode extends DecoratorNode<ReactNode> {
  readonly tag: Tag

  static override getType(): string {
    return "tag"
  }

  static override clone(node: TagNode): TagNode {
    return new TagNode(node.tag, node.getKey())
  }

  static override importJSON(serialized: SerializedTagNode): TagNode {
    return new TagNode(serialized.tag)
  }

  constructor(tag: Tag, key?: NodeKey) {
    super(key)
    this.tag = tag
  }

  override exportJSON(): SerializedTagNode {
    return { ...super.exportJSON(), type: "tag", version: 1, tag: this.tag }
  }

  override createDOM(): HTMLElement {
    const dom = document.createElement("span")

    dom.className = "inline-block align-baseline"

    return dom
  }

  override updateDOM(): false {
    return false
  }

  override isInline(): true {
    return true
  }

  // Backspace removes the whole pill in one press instead of selecting it first.
  override isKeyboardSelectable(): false {
    return false
  }

  override getTextContent(): string {
    return tagToken(this.tag)
  }

  override decorate(): ReactNode {
    return <TagPill tag={this.tag} className="select-none" />
  }
}

const $createTagNode = (tag: Tag) => new TagNode(tag)

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Any known pill tag's token, not glued to a word before or after it (CLI commands stay text). */
function tagPattern(tags: readonly Tag[]): RegExp | null {
  const tokens = tags
    .flatMap((tag) => (isPill(tag) ? [escape(tagToken(tag))] : []))
    .toSorted((a, b) => b.length - a.length)

  if (tokens.length === 0) return null

  return new RegExp(`(?<![\\p{L}\\p{N}_@/#])(${tokens.join("|")})(?![\\p{L}\\p{N}_-])`, "giu")
}

/** One line's text as text nodes and tag pills. */
function lineNodes(line: string, tags: readonly Tag[]): LexicalNode[] {
  const pattern = tagPattern(tags)

  if (!pattern || !line) return line ? [$createTextNode(line)] : []

  const byToken = new Map(tags.map((tag) => [tagToken(tag).toLowerCase(), tag]))
  const nodes: LexicalNode[] = []
  let last = 0

  for (const match of line.matchAll(pattern)) {
    const tag = byToken.get(match[0].toLowerCase())

    if (!tag) continue

    if (match.index > last) nodes.push($createTextNode(line.slice(last, match.index)))

    nodes.push($createTagNode(tag))
    last = match.index + match[0].length
  }

  if (last < line.length) nodes.push($createTextNode(line.slice(last)))

  return nodes
}

/** Replaces the editor's content with `text`, known tags as pills, caret at the end. */
function $setPlainText(text: string, tags: readonly Tag[]) {
  const root = $getRoot()
  const paragraph = $createParagraphNode()

  text.split("\n").forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode())

    paragraph.append(...lineNodes(line, tags))
  })

  root.clear().append(paragraph)
  root.selectEnd()
}

/** Enter sends; Shift+Enter and IME composition keep their normal behaviour. */
function EnterPlugin({ onEnter }: { onEnter: () => void }) {
  const [editor] = useLexicalComposerContext()
  const latest = useLatest(onEnter)

  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (!event || event.shiftKey || event.isComposing) return false

          event.preventDefault()
          latest.current()

          return true
        },
        COMMAND_PRIORITY_LOW,
      ),
    [editor, latest],
  )

  return null
}

/** The nodes before and after a collapsed caret within its line's paragraph, or null for a range. */
function $caretNeighbours(): { before: LexicalNode[]; after: LexicalNode[] } | null {
  const selection = $getSelection()

  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null

  const { offset } = selection.anchor
  const node = selection.anchor.getNode()

  if ($isElementNode(node)) {
    const children = node.getChildren()

    return { before: children.slice(0, offset), after: children.slice(offset) }
  }

  return { before: node.getPreviousSiblings(), after: node.getNextSiblings() }
}

/** Whether the caret can leave the text in `direction`: on its first line going up, last going down. */
function $caretAtEdge(direction: RecallDirection): boolean {
  const around = $caretNeighbours()

  if (!around) return false

  const side = direction === "older" ? around.before : around.after

  return !side.some((node) => $isLineBreakNode(node))
}

/**
 * ArrowUp in an empty composer fills the newest prompt in `history`; more presses walk back and
 * ArrowDown forward, past the newest to the empty draft. Only while the recalled text is unchanged
 * and the caret is on its first (up) or last (down) line, so editing and the tag list keep the
 * arrows.
 */
function RecallPlugin({ history, tags }: { history: readonly string[]; tags: readonly Tag[] }) {
  const [editor] = useLexicalComposerContext()
  const latest = useLatest({ history, tags })
  const recall = useRef<RecallState | null>(null)

  useEffect(() => {
    function walk(direction: RecallDirection, event: KeyboardEvent | null): boolean {
      if (!event || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false

      const current = editor.getEditorState().read(() => $getRoot().getTextContent())
      const atEdge = editor.getEditorState().read(() => $caretAtEdge(direction))

      if (current !== "" && !atEdge) return false

      const step = recallStep(latest.current.history, recall.current, current, direction)

      if (!step) return false

      event.preventDefault()
      recall.current = step.state
      editor.update(() => $setPlainText(step.text, latest.current.tags))

      return true
    }

    const up = editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      (event) => walk("older", event),
      COMMAND_PRIORITY_LOW,
    )
    const down = editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      (event) => walk("newer", event),
      COMMAND_PRIORITY_LOW,
    )

    return () => {
      up()
      down()
    }
  }, [editor, latest])

  return null
}

/**
 * Tab or → in the empty field takes the ghost `suggestion` as the draft, caret at its end. Typing
 * anything else ignores it: the placeholder that shows it goes away.
 */
function SuggestionPlugin({ suggestion, tags }: { suggestion: string; tags: readonly Tag[] }) {
  const [editor] = useLexicalComposerContext()
  const latest = useLatest({ suggestion, tags })

  useEffect(() => {
    function accept(event: KeyboardEvent | null): boolean {
      if (!event || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false

      const empty = editor.getEditorState().read(() => $getRoot().getTextContent() === "")

      if (!empty || !latest.current.suggestion) return false

      event.preventDefault()
      editor.update(() => $setPlainText(latest.current.suggestion, latest.current.tags))

      return true
    }

    const tab = editor.registerCommand(KEY_TAB_COMMAND, accept, COMMAND_PRIORITY_LOW)
    const right = editor.registerCommand(KEY_ARROW_RIGHT_COMMAND, accept, COMMAND_PRIORITY_LOW)

    return () => {
      tab()
      right()
    }
  }, [editor, latest])

  return null
}

/** A paste this soon after ⌘⇧V goes in as text, however long. */
const INLINE_PASTE_MS = 1000

/**
 * Pasted text of `LONG_PASTE_BYTES` or more goes to `onLongPaste` (a text file) instead of the
 * field, unless it answers false. ⌘⇧V (Ctrl+Shift+V) pastes it inline anyway.
 */
function LongPastePlugin({ onLongPaste }: { onLongPaste: (text: string) => boolean }) {
  const [editor] = useLexicalComposerContext()
  const latest = useLatest(onLongPaste)
  const inlineUntil = useRef(0)

  useEffect(() => {
    // ⌘⇧V still pastes natively (the Edit menu's Paste and Match Style); this only marks it.
    const keys = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        const mod = event.metaKey || event.ctrlKey

        if (mod && event.shiftKey && event.code === "KeyV") {
          inlineUntil.current = Date.now() + INLINE_PASTE_MS
        }

        return false
      },
      COMMAND_PRIORITY_HIGH,
    )

    const paste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        const inline = Date.now() < inlineUntil.current

        inlineUntil.current = 0

        if (inline || !("clipboardData" in event) || !event.clipboardData) return false

        // Files take the attachment path; only plain text is measured.
        if (event.clipboardData.files.length > 0) return false

        const text = event.clipboardData.getData("text/plain")

        if (!isLongPaste(text) || !latest.current(text)) return false

        event.preventDefault()

        return true
      },
      COMMAND_PRIORITY_HIGH,
    )

    return () => {
      keys()
      paste()
    }
  }, [editor, latest])

  return null
}

/**
 * Something `/` can do right away instead of writing text: start a chat, attach files, switch the
 * approval mode. Picking one clears what was typed and calls `run`.
 */
export interface SlashAction {
  id: string
  label: string
  /** One line on what it does, shown beside the label. */
  detail?: string | undefined
  icon: IconComponent
  /** The heading it sits under; "Chat" when unset. */
  group?: string | undefined
  /** Words it also matches, besides its label. */
  keywords?: string | undefined
  /** The key that does the same from the composer, as a hint ("⇧Tab"). */
  shortcut?: string | undefined
  /** Already in effect (the current approval mode): marked with a tick. */
  active?: boolean | undefined
  run: () => void
}

/** One row of the list: a tag to insert, or an action to run. */
type SlashItem = { type: "tag"; tag: Tag } | { type: "action"; action: SlashAction }

class SlashOption extends MenuOption {
  item: SlashItem

  constructor(item: SlashItem) {
    super(item.type === "tag" ? tagToken(item.tag) : `action:${item.action.id}`)
    this.item = item
  }
}

/** What each trigger lists: `@` everything, `/` skills and the CLI's commands, `#` MCP servers. */
const TRIGGER_KINDS = new Map<string, readonly Tag["kind"][]>([
  ["@", ["bot", "skill", "server"]],
  ["/", ["skill", "command"]],
  ["#", ["server"]],
])

const GROUP_TITLE: Record<Exclude<Tag["kind"], "command">, string> = {
  bot: "Bots",
  skill: "Skills",
  server: "Connectors",
}

/** A row's group heading: actions under "Chat", CLI commands under their CLI's name. */
function groupTitle(item: SlashItem): string {
  if (item.type === "action") return item.action.group ?? "Chat"

  if (item.tag.kind === "command") return `${item.tag.engine} commands`

  return GROUP_TITLE[item.tag.kind]
}

const matchesAction = (action: SlashAction, needle: string) =>
  `${action.label} ${action.keywords ?? ""}`.toLowerCase().includes(needle)

/**
 * Typing `@` lists everything that can be tagged, grouped; `/` lists the chat's actions, skills
 * and the CLI's own commands, `#` MCP servers. Picking a tag drops its pill in place of what was
 * typed (a CLI command goes in as plain `/name ` text, for the CLI to run); picking an action
 * clears what was typed and runs it. With `host`, the list spans that element (the composer card).
 */
function SlashMenuPlugin({
  tags,
  actions,
  host,
}: {
  tags: readonly Tag[]
  actions: readonly SlashAction[]
  host: RefObject<HTMLElement | null> | undefined
}) {
  const [query, setQuery] = useState<string | null>(null)
  const [trigger, setTrigger] = useState("@")

  const at = useBasicTypeaheadTriggerMatch("@", { minLength: 0, maxLength: 40 })
  const slash = useBasicTypeaheadTriggerMatch("/", { minLength: 0, maxLength: 40 })
  const hash = useBasicTypeaheadTriggerMatch("#", { minLength: 0, maxLength: 40 })

  const options = useMemo(() => {
    const needle = (query ?? "").toLowerCase()
    const kinds = TRIGGER_KINDS.get(trigger) ?? []

    const acting =
      trigger === "/"
        ? actions.flatMap((action) =>
            matchesAction(action, needle) ? [new SlashOption({ type: "action", action })] : [],
          )
        : []

    // Grouped in kind order, so each group's rows sit together under one heading.
    const tagging = kinds.flatMap((kind) =>
      tags.flatMap((tag) =>
        tag.kind === kind && tag.name.toLowerCase().includes(needle)
          ? [new SlashOption({ type: "tag", tag })]
          : [],
      ),
    )

    return [...acting, ...tagging]
  }, [tags, actions, query, trigger])

  function onSelect(option: SlashOption, replace: TextNode | null, close: () => void) {
    const { item } = option

    if (item.type === "action") {
      replace?.remove()
      close()
      // After this editor update, so the action may move focus or change the draft.
      queueMicrotask(item.action.run)

      return
    }

    const node = isPill(item.tag) ? $createTagNode(item.tag) : $createTextNode(tagToken(item.tag))
    const space = $createTextNode(" ")

    if (replace) {
      replace.replace(node)
      node.insertAfter(space)
    } else {
      $insertNodes([node, space])
    }

    space.select(1, 1)
    close()
  }

  const renderMenu: MenuRenderFn<SlashOption> = (anchor, menu) => {
    const target = host?.current ?? anchor.current

    if (!target || menu.options.length === 0) return null

    return createPortal(<SlashMenu {...menu} spans={Boolean(host?.current)} />, target)
  }

  return (
    <LexicalTypeaheadMenuPlugin<SlashOption>
      options={options}
      onQueryChange={setQuery}
      onSelectOption={onSelect}
      triggerFn={(text, current) => {
        const match = at(text, current) ?? slash(text, current) ?? hash(text, current)

        if (match) setTrigger(match.replaceableString.charAt(0))

        return match
      }}
      // Ahead of Enter-to-send, so Enter picks a row while the list is open.
      commandPriority={COMMAND_PRIORITY_NORMAL}
      anchorClassName="z-50"
      menuRenderFn={renderMenu}
    />
  )
}

/** A row's leading tile: the tag's face or the action's glyph. */
function SlashIcon({ item }: { item: SlashItem }) {
  if (item.type === "tag") return <TagIcon tag={item.tag} size={18} />

  const Icon = item.action.icon

  return <Icon aria-hidden="true" />
}

/** One row: tile, name, its one-line detail, then a shortcut or a tick on the right. */
function SlashRow({
  item,
  highlighted,
  onHover,
  onPick,
  setRef,
}: {
  item: SlashItem
  highlighted: boolean
  onHover: () => void
  onPick: () => void
  setRef: (element: HTMLElement | null) => void
}) {
  const name = item.type === "tag" ? item.tag.name : item.action.label
  const detail = item.type === "tag" ? item.tag.detail : item.action.detail
  const prefix = item.type === "tag" ? TAG_PREFIX[item.tag.kind] : null
  const action = item.type === "action" ? item.action : null

  return (
    <button
      type="button"
      // Arrow keys move the list from the editor; the rows never take focus.
      tabIndex={-1}
      ref={setRef}
      data-highlighted={highlighted || undefined}
      onMouseEnter={onHover}
      onMouseDown={(event) => {
        // Keep focus in the editor so a pill lands at the caret.
        event.preventDefault()
        onPick()
      }}
      className="group/row flex h-10 w-full min-w-0 cursor-default items-center gap-3 rounded-xl px-2 text-left text-sm transition-colors duration-75 data-highlighted:bg-foreground/6"
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground/5 text-muted-foreground ring-1 ring-foreground/5 transition-colors group-data-highlighted/row:bg-background group-data-highlighted/row:text-foreground [&_img]:size-4 [&_svg]:size-4">
        <SlashIcon item={item} />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <span className="shrink-0 font-medium text-foreground">
          {prefix ? <span className="text-muted-foreground/60">{prefix}</span> : null}
          {name}
        </span>
        {detail ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </span>
      {action?.active ? (
        <Check aria-label="Current" className="size-4 shrink-0 text-foreground" />
      ) : null}
      {action?.shortcut && !action.active ? (
        <ShortcutKbd keys={action.shortcut} className="shrink-0" />
      ) : null}
      <CornerDownLeft
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-data-highlighted/row:opacity-100"
      />
    </button>
  )
}

/**
 * The list Lexical draws while a trigger is typed: grouped rows over a hint bar. With `spans` it
 * fills the composer card's width just above it; otherwise it opens above the caret.
 */
function SlashMenu({
  options,
  selectedIndex,
  selectOptionAndCleanUp,
  setHighlightedIndex,
  spans,
}: {
  options: SlashOption[]
  selectedIndex: number | null
  selectOptionAndCleanUp: (option: SlashOption) => void
  setHighlightedIndex: (index: number) => void
  spans: boolean
}) {
  return (
    <div
      className={cn(
        "absolute z-50 grid animate-pane-enter overflow-hidden rounded-(--composer-radius) border border-surface-border bg-popover/96 text-popover-foreground shadow-composer backdrop-blur-xl",
        spans
          ? "inset-x-0 bottom-[calc(100%+0.5rem)]"
          : "bottom-[calc(200%+0.5rem)] left-0 w-96 max-w-[calc(100vw-2rem)]",
      )}
    >
      <ul
        aria-label="Run an action, tag a bot, skill or server, or pick a command"
        className="grid max-h-[min(22rem,50vh)] gap-px overflow-x-hidden overflow-y-auto overscroll-contain p-1.5"
      >
        {options.map((option, index) => {
          const previous = options[index - 1]
          const title = groupTitle(option.item)
          const heading = !previous || groupTitle(previous.item) !== title

          return (
            <li key={option.key} className="grid min-w-0">
              {heading ? (
                <span
                  className={cn(
                    "px-2 pb-1 text-2xs font-medium text-muted-foreground",
                    previous ? "pt-2.5" : "pt-1",
                  )}
                >
                  {title}
                </span>
              ) : null}
              <SlashRow
                item={option.item}
                highlighted={selectedIndex === index}
                onHover={() => setHighlightedIndex(index)}
                onPick={() => selectOptionAndCleanUp(option)}
                setRef={(element) => option.setRefElement(element)}
              />
            </li>
          )
        })}
      </ul>
      <p className="flex items-center gap-3 border-t border-border-light px-3 py-1.5 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Kbd className="h-4 min-w-4 text-2xs">↑</Kbd>
          <Kbd className="h-4 min-w-4 text-2xs">↓</Kbd>
          Move
        </span>
        <span className="flex items-center gap-1">
          <Kbd className="h-4 min-w-4 text-2xs">↵</Kbd>
          Pick
        </span>
        <span className="flex items-center gap-1">
          <Kbd className="h-4 px-1 text-2xs">esc</Kbd>
          Close
        </span>
      </p>
    </div>
  )
}

/** What the composer reaches into: focus, and the field's element for measuring. */
export interface PromptEditorHandle {
  focus: () => void
  element: () => HTMLElement | null
}

/**
 * A plain-text prompt field. Enter calls `onEnter`; Shift+Enter breaks the line. With `tags`, `@`
 * (all), `/` (skills) and `#` (servers) open a list and tags show as pills; `onChange` still gets
 * plain text (`@Muse`, `/skill`, `#server`). With `history`, ArrowUp recalls sent prompts; with
 * `onLongPaste`, long pastes become files.
 */
export function PromptEditor({
  ref,
  value,
  onChange,
  onEnter,
  onPaste,
  onLongPaste,
  history,
  placeholder,
  suggestion,
  label,
  tags,
  actions,
  menuHost,
  className,
}: {
  ref?: Ref<PromptEditorHandle>
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  onPaste?: ((event: ClipboardEvent<HTMLElement>) => void) | undefined
  /** Takes a paste of `LONG_PASTE_BYTES` or more (as a file); false puts it in the text after all. */
  onLongPaste?: ((text: string) => boolean) | undefined
  /** Prompts ArrowUp recalls, newest first (`recallHistory`). */
  history?: readonly string[] | undefined
  placeholder: string
  /** A suggested next prompt, shown in grey in the empty field; Tab or → takes it. */
  suggestion?: string | null | undefined
  label: string
  tags?: readonly Tag[] | undefined
  /** What `/` can do besides tagging (start a chat, switch the approval mode). */
  actions?: readonly SlashAction[] | undefined
  /** The element the `/`, `@` and `#` list spans (the composer card); unset: above the caret. */
  menuHost?: RefObject<HTMLElement | null> | undefined
  className?: string
}) {
  const known = useMemo(() => tags ?? [], [tags])
  const doable = useMemo(() => actions ?? [], [actions])

  const reported = useRef(value)
  const field = useRef<HTMLDivElement>(null)
  const editorRef = useRef<LexicalEditor>(null)

  // Read only when the editor mounts. Built every render, not kept in state, so a hot reload
  // (which remounts the editor through EDITOR_RELOAD_KEY) registers the reloaded TagNode class.
  const initialConfig = {
    namespace: "prompt",
    nodes: [TagNode],
    onError: (error: Error) => {
      throw error
    },
    editorState: () => $setPlainText(value, known),
  }

  // The parent's `value` goes into the editor only when it changed from outside (sent, voice,
  // starter prompts), never as an echo of what was typed.
  useEffect(() => {
    if (value === reported.current) return

    reported.current = value
    editorRef.current?.update(() => $setPlainText(value, known))
  }, [value, known])

  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    element: () => field.current,
  }))

  function onEditorChange(state: EditorState) {
    const text = state.read(() => $getRoot().getTextContent())

    if (text === reported.current) return

    reported.current = text
    onChange(text)
  }

  return (
    <LexicalComposer key={EDITOR_RELOAD_KEY} initialConfig={initialConfig}>
      <div data-slot="prompt-editor" className="relative grid min-w-0">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              ref={field}
              aria-label={label}
              aria-placeholder={suggestion ? `${suggestion} (Tab to use)` : placeholder}
              placeholder={
                // Same size and padding as the text, so the caret sits on the placeholder's first
                // letter.
                <p
                  className={cn(
                    "pointer-events-none absolute inset-x-0 top-0 flex items-baseline gap-2 text-md leading-relaxed text-muted-foreground/72",
                    className,
                  )}
                >
                  <span className="min-w-0 truncate">{suggestion || placeholder}</span>
                  {suggestion ? (
                    <Kbd className="h-4 shrink-0 px-1 text-2xs" aria-hidden="true">
                      Tab
                    </Kbd>
                  ) : null}
                </p>
              }
              onPaste={onPaste}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              className={cn(
                "max-h-60 min-w-0 overflow-y-auto overscroll-contain text-md leading-relaxed break-words whitespace-pre-wrap text-foreground outline-none",
                className,
              )}
            />
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <HistoryPlugin />
      <OnChangePlugin onChange={onEditorChange} ignoreSelectionChange />
      <EditorRefPlugin editorRef={editorRef} />
      <EnterPlugin onEnter={onEnter} />
      {known.length > 0 || doable.length > 0 ? (
        <SlashMenuPlugin tags={known} actions={doable} host={menuHost} />
      ) : null}
      {history ? <RecallPlugin history={history} tags={known} /> : null}
      {suggestion ? <SuggestionPlugin suggestion={suggestion} tags={known} /> : null}
      {onLongPaste ? <LongPastePlugin onLongPaste={onLongPaste} /> : null}
    </LexicalComposer>
  )
}
