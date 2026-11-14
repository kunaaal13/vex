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
  KEY_ARROW_UP_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_ENTER_COMMAND,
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

import { isPill, type Tag, TagIcon, TagPill, tagToken } from "./tag"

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

class TagOption extends MenuOption {
  tag: Tag

  constructor(tag: Tag) {
    super(tagToken(tag))
    this.tag = tag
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

/** A group's heading in the tag list: CLI commands go under their CLI's name. */
function groupTitle(tag: Tag): string {
  if (tag.kind === "command") return `${tag.engine} commands`

  return GROUP_TITLE[tag.kind]
}

/**
 * Typing `@` lists everything that can be tagged, grouped; `/` lists skills and the CLI's own
 * commands, `#` MCP servers. Picking one drops its pill in place of what was typed; a CLI command
 * goes in as plain `/name ` text, for the CLI to run.
 */
function TagMenuPlugin({ tags }: { tags: readonly Tag[] }) {
  const [query, setQuery] = useState<string | null>(null)
  const [trigger, setTrigger] = useState("@")

  const at = useBasicTypeaheadTriggerMatch("@", { minLength: 0, maxLength: 40 })
  const slash = useBasicTypeaheadTriggerMatch("/", { minLength: 0, maxLength: 40 })
  const hash = useBasicTypeaheadTriggerMatch("#", { minLength: 0, maxLength: 40 })

  const options = useMemo(() => {
    const needle = (query ?? "").toLowerCase()
    const kinds = TRIGGER_KINDS.get(trigger) ?? []

    // Grouped in kind order, so each group's rows sit together under one heading.
    return kinds.flatMap((kind) =>
      tags.flatMap((tag) =>
        tag.kind === kind && tag.name.toLowerCase().includes(needle) ? [new TagOption(tag)] : [],
      ),
    )
  }, [tags, query, trigger])

  function onSelect(option: TagOption, replace: TextNode | null, close: () => void) {
    const node = isPill(option.tag)
      ? $createTagNode(option.tag)
      : $createTextNode(tagToken(option.tag))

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

  return (
    <LexicalTypeaheadMenuPlugin<TagOption>
      options={options}
      onQueryChange={setQuery}
      onSelectOption={onSelect}
      triggerFn={(text, editor) => {
        const match = at(text, editor) ?? slash(text, editor) ?? hash(text, editor)

        if (match) setTrigger(match.replaceableString.charAt(0))

        return match
      }}
      // Ahead of Enter-to-send, so Enter picks a tag while the list is open.
      commandPriority={COMMAND_PRIORITY_NORMAL}
      anchorClassName="z-50"
      menuRenderFn={renderTagMenu}
    />
  )
}

/**
 * The tag list Lexical draws while a trigger is typed (`menuRenderFn`): grouped rows above the
 * caret, highlighted by the arrow keys or the pointer. Outside the editor, so React keeps it stable.
 */
const renderTagMenu: MenuRenderFn<TagOption> = (
  anchor,
  { options, selectedIndex, selectOptionAndCleanUp, setHighlightedIndex },
) =>
  anchor.current && options.length > 0
    ? createPortal(
        // Lexical anchors below the caret line; the list opens above it instead, since the
        // composer sits at the bottom of the screen.
        <ul
          aria-label="Tag a bot, skill or server, or pick a command"
          className="absolute bottom-[calc(200%+0.5rem)] left-0 grid max-h-80 w-80 max-w-[calc(100vw-2rem)] gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {options.map((option, index) => {
            const previous = options[index - 1]
            const heading = !previous || groupTitle(previous.tag) !== groupTitle(option.tag)

            return (
              <li key={option.key} className="grid min-w-0">
                {heading ? (
                  <span className="px-2 pt-1.5 pb-0.5 text-2xs font-medium text-muted-foreground">
                    {groupTitle(option.tag)}
                  </span>
                ) : null}
                <button
                  type="button"
                  // Arrow keys move the list from the editor; the rows never take focus.
                  tabIndex={-1}
                  ref={(element) => option.setRefElement(element)}
                  data-highlighted={selectedIndex === index || undefined}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  onMouseDown={(event) => {
                    // Keep focus in the editor so the pill lands at the caret.
                    event.preventDefault()
                    selectOptionAndCleanUp(option)
                  }}
                  className={cn(
                    "flex w-full min-w-0 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                    "data-highlighted:bg-accent data-highlighted:text-accent-foreground",
                  )}
                >
                  <span className="grid size-5 shrink-0 place-items-center text-muted-foreground [&_img]:size-4 [&_svg]:size-4">
                    <TagIcon tag={option.tag} size={20} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{option.tag.name}</span>
                  {option.tag.detail ? (
                    <span className="max-w-[55%] min-w-0 truncate text-2xs text-muted-foreground">
                      {option.tag.detail}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ul>,
        anchor.current,
      )
    : null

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
  label,
  tags,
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
  label: string
  tags?: readonly Tag[] | undefined
  className?: string
}) {
  const known = useMemo(() => tags ?? [], [tags])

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
      <div className="relative grid min-w-0">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              ref={field}
              aria-label={label}
              aria-placeholder={placeholder}
              placeholder={
                // Same size and padding as the text, so the caret sits on the placeholder's first
                // letter.
                <p
                  className={cn(
                    "pointer-events-none absolute inset-x-0 top-0 truncate text-md leading-relaxed text-muted-foreground/72",
                    className,
                  )}
                >
                  {placeholder}
                </p>
              }
              onPaste={onPaste}
              spellCheck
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
      {known.length > 0 ? <TagMenuPlugin tags={known} /> : null}
      {history ? <RecallPlugin history={history} tags={known} /> : null}
      {onLongPaste ? <LongPastePlugin onLongPaste={onLongPaste} /> : null}
    </LexicalComposer>
  )
}
