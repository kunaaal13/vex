// The chat prompt bar.

import { cn } from "cn"
import { MotionConfig, motion } from "motion/react"
import { type ClipboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useLatest } from "@/shared/hooks/use-latest"
import { useVoiceRecorder } from "@/shared/hooks/use-voice-recorder"
import { haptic } from "@/shared/lib/haptics"
import type { VoiceState } from "@/shared/lib/voice-recorder"
import { ArrowUp, Loader2, Mic, Paperclip, X } from "@/shared/ui/icons"

import { Button } from "./button"
import { type BeamPhase, HandoffBeam } from "./handoff-beam"
import { PromptEditor, type PromptEditorHandle } from "./prompt-editor"
import type { Tag } from "./tag"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** The composer's round buttons: one 32px size with 16px glyphs, so the row lines up. */
const CIRCLE = "size-8 shrink-0 rounded-full sm:size-8 [&_svg]:size-4"

/** Pill ↔ card: a quick spring with no bounce. */
const SPRING = { type: "spring", duration: 0.32, bounce: 0 } as const

/** A pill's radius: larger than half its height, so the ends stay round. */
const PILL_RADIUS = 999

/** The card's radius, matching --composer-radius (1.2rem). */
const EXPANDED_RADIUS = 19.2

/** The beam under the composer shows only while the mic is listening. */
const BEAM_PHASE: Record<VoiceState, BeamPhase> = {
  idle: "idle",
  starting: "idle",
  recording: "listening",
  transcribing: "idle",
}

/** What the beam announces to screen readers. */
const BEAM_LABELS = { idle: "", listening: "Recording", thinking: "Transcribing" } as const

/**
 * The prompt bar under a chat: a growing text field over a row of actions (the caller's
 * `leading` bits on the left; voice and send on the right). Enter sends, Shift+Enter breaks
 * the line; ArrowUp in an empty field recalls `history`. The mic records a voice note and drops
 * its transcript into the text. While a reply runs, the send button is Stop until there is
 * something to send, and Escape in the empty field stops too.
 */
export function Composer({
  value,
  onChange,
  onSubmit,
  label,
  placeholder,
  canSend,
  sendLabel = "Send",
  onStop,
  onShiftTab,
  attach,
  above,
  onPaste,
  onLongPaste,
  history,
  tags,
  card = false,
  children,
  className,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  label: string
  placeholder: string
  canSend: boolean
  sendLabel?: string
  /** While a reply runs: the send button stops it whenever there is nothing to send. */
  onStop?: (() => void) | undefined
  /** Shift+Tab in the field (the chat's approval mode); unset keeps the browser's focus move. */
  onShiftTab?: (() => void) | undefined
  /** A paperclip button; `disabled` with a `tooltip` saying why when the model cannot read files. */
  attach?: { onClick: () => void; disabled: boolean; tooltip: string } | undefined
  /** Over the text (attached files): the composer opens up as a card while it is set. */
  above?: ReactNode
  /** Pasting into the text field (files from the clipboard). */
  onPaste?: ((event: ClipboardEvent<HTMLElement>) => void) | undefined
  /** Takes pasted text of 32 KB or more as a file; false (or unset) pastes it as text. */
  onLongPaste?: ((text: string) => boolean) | undefined
  /** Sent prompts, newest first: ArrowUp in an empty field recalls them. */
  history?: readonly string[] | undefined
  /** What `@`, `/` and `#` can tag (bots, skills, MCP servers): a list opens, tags show as pills. */
  tags?: readonly Tag[] | undefined
  /** Always the card layout (text above, actions below), even while empty: Home's start box. */
  card?: boolean
  /** Left of the action row: small status bits such as the context ring. */
  children?: ReactNode
  className?: string
}) {
  const field = useRef<PromptEditorHandle>(null)

  const draft = useLatest(value)

  const voice = useVoiceRecorder((text) => {
    const current = draft.current.trimEnd()

    onChange(current ? `${current} ${text}` : text)
    field.current?.focus()
  })

  const recording = voice.state === "recording" || voice.state === "transcribing"
  const beamPhase = BEAM_PHASE[voice.state]
  const transcribing = voice.state === "transcribing"
  const { discard } = voice
  const listening = voice.state !== "idle"

  useHotkey("escape", discard, { enabled: listening, whileTyping: true })

  // Only from the composer's own empty field, and only when nothing else (a tag list, a dialog)
  // took the key first, so closing a menu never stops the reply.
  useEventListener(
    "keydown",
    (event) => {
      const inField = field.current?.element()?.contains(document.activeElement) ?? false

      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !inField) return

      if (value.trim()) return

      event.preventDefault()
      onStop?.()
    },
    { enabled: Boolean(onStop) && !listening },
  )

  useEventListener(
    "keydown",
    (event) => {
      const inField = field.current?.element()?.contains(document.activeElement) ?? false

      if (event.key !== "Tab" || !event.shiftKey || event.defaultPrevented || !inField) return

      event.preventDefault()
      onShiftTab?.()
    },
    { enabled: Boolean(onShiftTab) },
  )

  // Stop takes the send button's place while there is nothing to send.
  const stopping = onStop !== undefined && !canSend

  // One line of text sits in a pill beside its buttons; once it wraps, the composer stacks
  // (text above, buttons below) and stays stacked until the draft is cleared, so it never
  // flips back and forth at the wrap point.
  const [stacked, setStacked] = useState(false)

  const hasAbove = above !== undefined && above !== null && above !== false
  const expanded = card || (stacked && value.length > 0) || hasAbove

  // With files above the text, everything moves down a row.
  const editorRow = hasAbove ? "row-start-2" : "row-start-1"
  const footRow = hasAbove ? "row-start-3" : "row-start-2"

  useLayoutEffect(() => {
    const element = field.current?.element()

    if (!element || expanded || !value) return

    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)

    if (element.scrollHeight > lineHeight * 1.6 + 8) setStacked(true)
  }, [value, expanded])

  const leading = voice.error ? (
    <p
      role="alert"
      className="min-w-0 truncate px-1.5 text-xs text-destructive"
      title={voice.error}
    >
      {voice.error}
    </p>
  ) : (
    children
  )

  // In the pill, text without anything on its left sits further in from the round end.
  const pillPadding = leading ? "px-1.5 py-1" : "px-2.5 py-1"
  const editorPadding = expanded ? "w-full px-2.5 pt-2 pb-1" : pillPadding

  const editor = (
    <PromptEditor
      ref={field}
      value={value}
      onChange={onChange}
      onEnter={() => canSend && onSubmit()}
      onPaste={onPaste}
      onLongPaste={onLongPaste}
      history={history}
      placeholder={placeholder}
      label={label}
      tags={tags}
      className={editorPadding}
    />
  )

  const actions = recording ? (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        size="icon-sm"
        variant="circle"
        className={CIRCLE}
        aria-label="Discard voice note"
        title="Discard (Esc)"
        disabled={transcribing}
        onClick={discard}
      >
        <X aria-hidden="true" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="prominent"
        className={CIRCLE}
        aria-label={transcribing ? "Transcribing" : "Stop and transcribe"}
        title="Stop and transcribe"
        disabled={transcribing}
        onClick={voice.stop}
      >
        {transcribing ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
        )}
      </Button>
    </div>
  ) : (
    <div className="flex shrink-0 items-center gap-1">
      {attach ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={cn(
                  CIRCLE,
                  "text-muted-foreground hover:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:text-muted-foreground",
                )}
                aria-label="Attach files"
                // aria-disabled (not disabled) keeps it hoverable, so the tooltip can say why.
                aria-disabled={attach.disabled || undefined}
                onClick={() => !attach.disabled && attach.onClick()}
              />
            }
          >
            <Paperclip aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent className="max-w-64">{attach.tooltip}</TooltipContent>
        </Tooltip>
      ) : null}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className={cn(CIRCLE, "text-muted-foreground hover:text-foreground")}
        aria-label="Record a voice note"
        title="Record a voice note"
        disabled={voice.state === "starting"}
        onClick={() => {
          voice.clearError()
          voice.start()
        }}
      >
        {voice.state === "starting" ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <Mic aria-hidden="true" />
        )}
      </Button>
      {stopping ? (
        <Button
          type="button"
          size="icon-sm"
          variant="prominent"
          className={CIRCLE}
          aria-label="Stop the reply"
          title="Stop the reply (Esc)"
          onClick={() => {
            haptic()
            onStop?.()
          }}
        >
          <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
        </Button>
      ) : (
        <Button
          type="button"
          size="icon-sm"
          variant="prominent"
          className={CIRCLE}
          aria-label={sendLabel}
          title={sendLabel}
          disabled={!canSend}
          onClick={() => {
            haptic()
            onSubmit()
          }}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      )}
    </div>
  )

  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      <HandoffBeam
        phase={beamPhase}
        analyser={voice.analyser}
        intensity={beamPhase === "idle" ? 0 : 1}
        radius={expanded ? EXPANDED_RADIUS : PILL_RADIUS}
        phaseLabels={BEAM_LABELS}
        className="shadow-composer"
      >
        <motion.div
          layout
          // Motion animates the radius with the size; a CSS radius would snap.
          style={{ borderRadius: expanded ? EXPANDED_RADIUS : PILL_RADIUS }}
          className={cn(
            "grid border border-surface-border bg-composer-surface/92 p-1.5 backdrop-blur-xl transition-colors focus-within:border-composer-focus-border",
            expanded
              ? "grid-cols-[minmax(0,1fr)_auto] gap-y-1"
              : "grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1",
            className,
          )}
        >
          {hasAbove ? (
            <motion.div layout="position" className="col-span-2 row-start-1 px-1 pt-0.5">
              {above}
            </motion.div>
          ) : null}
          <motion.div
            layout="position"
            className={cn(
              "flex items-center",
              // An empty slot takes no room, so the text starts at the pill's edge.
              leading ? "min-w-7" : "min-w-0",
              expanded && cn("col-start-1 min-w-0", footRow),
            )}
          >
            {leading}
          </motion.div>
          <motion.div
            layout="position"
            className={cn("grid min-w-0", expanded && cn("col-span-2 col-start-1", editorRow))}
          >
            {editor}
          </motion.div>
          <motion.div
            layout="position"
            className={cn(expanded && cn("col-start-2 justify-self-end", footRow))}
          >
            {actions}
          </motion.div>
        </motion.div>
      </HandoffBeam>
    </MotionConfig>
  )
}
