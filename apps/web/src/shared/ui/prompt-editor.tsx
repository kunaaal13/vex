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

import { BotAvatar } from "./bot-avatar"
import { type Mentionable, MentionPill } from "./mention"

/** New on every module reload, so hot reload remounts the editor with the new node classes. */
const EDITOR_RELOAD_KEY = Math.random().toString(36).slice(2)

type SerializedMentionNode = Spread<{ bot: Mentionable }, SerializedLexicalNode>

/** A bot mention inside the editor: a pill that reads as `@Name` in the text. */
class MentionNode extends DecoratorNode<ReactNode> {
  __bot: Mentionable

  static override getType(): string {
    return "bot-mention"
  }

  static override clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__bot, node.__key)
  }

  static override importJSON(serialized: SerializedMentionNode): MentionNode {
    return new MentionNode(serialized.bot)
  }

  constructor(bot: Mentionable, key?: NodeKey) {
    super(key)
    this.__bot = bot
  }

  override exportJSON(): SerializedMentionNode {
    return { ...super.exportJSON(), type: "bot-mention", version: 1, bot: this.__bot }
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
    return `@${this.__bot.name}`
  }

  override decorate(): ReactNode {
    return <MentionPill bot={this.__bot} className="select-none" />
  }
}

const $createMentionNode = (bot: Mentionable) => new MentionNode(bot)

/** `@Name` of a known bot, not glued to a word before or after it. */
function mentionPattern(bots: readonly Mentionable[]): RegExp | null {
  if (bots.length === 0) return null

  const names = bots
    .map((bot) => bot.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .toSorted((a, b) => b.length - a.length)

  return new RegExp(`(?<![\\p{L}\\p{N}_@])@(${names.join("|")})(?![\\p{L}\\p{N}_-])`, "giu")
}

/** One line's text as text nodes and mention pills. */
function lineNodes(line: string, bots: readonly Mentionable[]): LexicalNode[] {
  const pattern = mentionPattern(bots)

  if (!pattern || !line) return line ? [$createTextNode(line)] : []

  const nodes: LexicalNode[] = []
  let last = 0

  for (const match of line.matchAll(pattern)) {
    const bot = bots.find((candidate) => candidate.name.toLowerCase() === match[1]?.toLowerCase())

    if (!bot) continue

    if (match.index > last) nodes.push($createTextNode(line.slice(last, match.index)))

    nodes.push($createMentionNode(bot))
    last = match.index + match[0].length
  }

  if (last < line.length) nodes.push($createTextNode(line.slice(last)))

  return nodes
}

/** Replaces the editor's content with `text`, known `@Name`s as pills, caret at the end. */
function $setPlainText(text: string, bots: readonly Mentionable[]) {
  const root = $getRoot()
  const paragraph = $createParagraphNode()

  text.split("\n").forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode())

    paragraph.append(...lineNodes(line, bots))
  })

  root.clear().append(paragraph)
  root.selectEnd()
}

/** Enter sends; Shift+Enter and IME composition keep their normal behaviour. */
function EnterPlugin({ onEnter }: { onEnter: () => void }) {
  const [editor] = useLexicalComposerContext()
  const latest = useRef(onEnter)

  useEffect(() => {
    latest.current = onEnter
  }, [onEnter])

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
    [editor],
  )

  return null
}

class BotOption extends MenuOption {
  bot: Mentionable

  constructor(bot: Mentionable) {
    super(bot.name)
    this.bot = bot
  }
}

/** Typing `@` lists the bots; picking one drops its pill in place of what was typed. */
function MentionMenuPlugin({ bots }: { bots: readonly Mentionable[] }) {
  const [query, setQuery] = useState<string | null>(null)
  const trigger = useBasicTypeaheadTriggerMatch("@", { minLength: 0, maxLength: 40 })
  const options = useMemo(() => {
    const needle = (query ?? "").toLowerCase()

    return bots
      .filter((bot) => bot.name.toLowerCase().includes(needle))
      .map((bot) => new BotOption(bot))
  }, [bots, query])

  function onSelect(option: BotOption, replace: TextNode | null, close: () => void) {
    const pill = $createMentionNode(option.bot)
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
    <LexicalTypeaheadMenuPlugin<BotOption>
      options={options}
      onQueryChange={setQuery}
      onSelectOption={onSelect}
      triggerFn={trigger}
      // Ahead of Enter-to-send, so Enter picks a bot while the list is open.
      commandPriority={COMMAND_PRIORITY_NORMAL}
      anchorClassName="z-50"
      menuRenderFn={(anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        anchor.current && options.length > 0
          ? createPortal(
              // Lexical anchors below the caret line; the list opens above it instead, since the
              // composer sits at the bottom of the screen.
              <ul
                aria-label="Bots"
                className="absolute bottom-[calc(200%+0.5rem)] left-0 grid w-56 gap-0.5 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
              >
                <li className="px-2 pt-1 pb-0.5 text-2xs font-medium text-muted-foreground">
                  Mention a bot
                </li>
                {options.map((option, index) => (
                  <li key={option.key}>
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
                        "flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                        "data-highlighted:bg-accent data-highlighted:text-accent-foreground",
                      )}
                    >
                      <BotAvatar avatar={option.bot.avatar} size={20} />
                      <span className="min-w-0 flex-1 truncate">{option.bot.name}</span>
                      {option.bot.detail ? (
                        <span className="shrink-0 text-2xs text-muted-foreground">
                          {option.bot.detail}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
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
 * A plain-text prompt field. Enter calls `onEnter`; Shift+Enter breaks the line. With `mentions`,
 * `@` opens a bot list and mentions show as pills; `onChange` still gets plain `@Name` text.
 */
export function PromptEditor({
  ref,
  value,
  onChange,
  onEnter,
  onPaste,
  placeholder,
  label,
  mentions,
  className,
}: {
  ref?: Ref<PromptEditorHandle>
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  onPaste?: ((event: ClipboardEvent<HTMLElement>) => void) | undefined
  placeholder: string
  label: string
  mentions?: readonly Mentionable[] | undefined
  className?: string
}) {
  const bots = useMemo(() => mentions ?? [], [mentions])
  const reported = useRef(value)
  const field = useRef<HTMLDivElement>(null)
  const editorRef = useRef<LexicalEditor>(null)
  const [initialConfig] = useState(() => ({
    namespace: "prompt",
    nodes: [MentionNode],
    onError: (error: Error) => {
      throw error
    },
    editorState: () => $setPlainText(value, bots),
  }))

  // The parent's `value` goes into the editor only when it changed from outside (sent, voice,
  // starter prompts), never as an echo of what was typed.
  useEffect(() => {
    if (value === reported.current) return

    reported.current = value
    editorRef.current?.update(() => $setPlainText(value, bots))
  }, [value, bots])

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
      {bots.length > 0 ? <MentionMenuPlugin bots={bots} /> : null}
    </LexicalComposer>
  )
}
