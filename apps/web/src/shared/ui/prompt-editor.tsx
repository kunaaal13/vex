// The composer's text field on Lexical, after synara's ComposerPromptEditor: plain text with
// inline mention tokens. The text it reports is plain (`@Name` for a mention), so nothing
// downstream changes.
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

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
  MenuOption,
  useBasicTypeaheadTriggerMatch,
} from "@lexical/react/LexicalTypeaheadMenuPlugin"
import { cn } from "cn"
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $insertNodes,
  COMMAND_PRIORITY_LOW,
  COMMAND_PRIORITY_NORMAL,
  DecoratorNode,
  type EditorState,
  KEY_ENTER_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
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

import { type Tag, TagIcon, TagPill, tagToken } from "./tag"

/** New on every module reload, so hot reload remounts the editor with the new node classes. */
const EDITOR_RELOAD_KEY = Math.random().toString(36).slice(2)

type SerializedTagNode = Spread<{ tag: Tag }, SerializedLexicalNode>

/** A tag inside the editor: a pill that reads as `@Name`, `/skill` or `#server` in the text. */
class TagNode extends DecoratorNode<ReactNode> {
  __tag: Tag

  static override getType(): string {
    return "tag"
  }

  static override clone(node: TagNode): TagNode {
    return new TagNode(node.__tag, node.__key)
  }

  static override importJSON(serialized: SerializedTagNode): TagNode {
    return new TagNode(serialized.tag)
  }

  constructor(tag: Tag, key?: NodeKey) {
    super(key)
    this.__tag = tag
  }

  override exportJSON(): SerializedTagNode {
    return { ...super.exportJSON(), type: "tag", version: 1, tag: this.__tag }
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
    return tagToken(this.__tag)
  }

  override decorate(): ReactNode {
    return <TagPill tag={this.__tag} className="select-none" />
  }
}

const $createTagNode = (tag: Tag) => new TagNode(tag)

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Any known tag's token, not glued to a word before or after it. */
function tagPattern(tags: readonly Tag[]): RegExp | null {
  if (tags.length === 0) return null

  const tokens = tags.map((tag) => escape(tagToken(tag))).toSorted((a, b) => b.length - a.length)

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

class TagOption extends MenuOption {
  tag: Tag

  constructor(tag: Tag) {
    super(tagToken(tag))
    this.tag = tag
  }
}

/** What each trigger lists: `@` everything, `/` skills, `#` MCP servers. */
const TRIGGER_KINDS: Record<string, readonly Tag["kind"][]> = {
  "@": ["bot", "skill", "server"],
  "/": ["skill"],
  "#": ["server"],
}

const GROUP_TITLE: Record<Tag["kind"], string> = {
  bot: "Bots",
  skill: "Skills",
  server: "MCP servers",
}

/**
 * Typing `@` lists everything that can be tagged, grouped; `/` lists skills and `#` MCP servers.
 * Picking one drops its pill in place of what was typed.
 */
function TagMenuPlugin({ tags }: { tags: readonly Tag[] }) {
  const [query, setQuery] = useState<string | null>(null)

  const [trigger, setTrigger] = useState("@")

  const at = useBasicTypeaheadTriggerMatch("@", { minLength: 0, maxLength: 40 })

  const slash = useBasicTypeaheadTriggerMatch("/", { minLength: 0, maxLength: 40 })

  const hash = useBasicTypeaheadTriggerMatch("#", { minLength: 0, maxLength: 40 })

  const options = useMemo(() => {
    const needle = (query ?? "").toLowerCase()

    const kinds = TRIGGER_KINDS[trigger] ?? []

    // Grouped in kind order, so each group's rows sit together under one heading.
    return kinds.flatMap((kind) =>
      tags
        .filter((tag) => tag.kind === kind && tag.name.toLowerCase().includes(needle))
        .map((tag) => new TagOption(tag)),
    )
  }, [tags, query, trigger])

  function onSelect(option: TagOption, replace: TextNode | null, close: () => void) {
    const pill = $createTagNode(option.tag)

    const space = $createTextNode(" ")

    if (replace) {
      replace.replace(pill)
      pill.insertAfter(space)
    } else {
      $insertNodes([pill, space])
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
      menuRenderFn={(anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        anchor.current && options.length > 0
          ? createPortal(
              // Lexical anchors below the caret line; the list opens above it instead, since the
              // composer sits at the bottom of the screen.
              <ul
                aria-label="Tag a bot, skill or server"
                className="absolute bottom-[calc(200%+0.5rem)] left-0 grid max-h-80 w-80 max-w-[calc(100vw-2rem)] gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
              >
                {options.map((option, index) => {
                  const heading = options[index - 1]?.tag.kind !== option.tag.kind

                  return (
                    <li key={option.key} className="grid min-w-0">
                      {heading ? (
                        <span className="px-2 pt-1.5 pb-0.5 text-2xs font-medium text-muted-foreground">
                          {GROUP_TITLE[option.tag.kind]}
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
                          <span className="shrink-0 text-2xs text-muted-foreground">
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
      }
    />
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
 * plain text (`@Muse`, `/skill`, `#server`).
 */
export function PromptEditor({
  ref,
  value,
  onChange,
  onEnter,
  onPaste,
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
    </LexicalComposer>
  )
}
