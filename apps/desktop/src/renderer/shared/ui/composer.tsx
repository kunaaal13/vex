// The chat prompt bar.

import { cn } from "cn"
import { type ClipboardEvent, type ReactNode, useRef } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useLatest } from "@/shared/hooks/use-latest"
import { useVoiceRecorder } from "@/shared/hooks/use-voice-recorder"
import { haptic } from "@/shared/lib/haptics"
import type { VoiceState } from "@/shared/lib/voice-recorder"
import { ArrowUp, Loader2, Mic, Plus, X } from "@/shared/ui/icons"

import { Button } from "./button"
import { SilverMetal } from "./effects/metal"
import { type BeamPhase, HandoffBeam } from "./handoff-beam"
import { PromptEditor, type PromptEditorHandle, type SlashAction } from "./prompt-editor"
import type { Tag } from "./tag"
import { IconTooltip, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** The composer's round buttons: one 32px size with 16px glyphs, so the row lines up. */
const CIRCLE = "size-8 shrink-0 rounded-full sm:size-8 [&_svg]:size-4"

/** The card's radius in px, matching --composer-radius (1.2rem), for the beam drawn around it. */
const RADIUS = 19.2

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
 * The prompt bar under a chat: a growing text field over one row of actions (attach and the
 * caller's `children` on the left; `trailing`, voice and send on the right). Enter sends, Shift+Enter breaks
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
  suggestion,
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
  actions,
  trailing,
  children,
  className,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  label: string
  placeholder: string
  /** A suggested next prompt, in grey in the empty field; Tab or → takes it. */
  suggestion?: string | null | undefined
  canSend: boolean
  sendLabel?: string
  /** While a reply runs: the send button stops it whenever there is nothing to send. */
  onStop?: (() => void) | undefined
  /** Shift+Tab in the field (the chat's approval mode); unset keeps the browser's focus move. */
  onShiftTab?: (() => void) | undefined
  /** A paperclip button; `disabled` with a `tooltip` saying why when the model cannot read files. */
  attach?: { onClick: () => void; disabled: boolean; tooltip: string } | undefined
  /** Over the text: attached files. */
  above?: ReactNode
  /** Pasting into the text field (files from the clipboard). */
  onPaste?: ((event: ClipboardEvent<HTMLElement>) => void) | undefined
  /** Takes pasted text of 32 KB or more as a file; false (or unset) pastes it as text. */
  onLongPaste?: ((text: string) => boolean) | undefined
  /** Sent prompts, newest first: ArrowUp in an empty field recalls them. */
  history?: readonly string[] | undefined
  /** What `@`, `/` and `#` can tag (bots, skills, MCP servers): a list opens, tags show as pills. */
  tags?: readonly Tag[] | undefined
  /** What `/` can do besides tagging: the chat's actions, listed first. */
  actions?: readonly SlashAction[] | undefined
  /** Left of the action row, after the attach button: the chat's mode pill and such. */
  children?: ReactNode
  /** Right of the action row, before the mic: the model picker, the context ring. */
  trailing?: ReactNode
  className?: string
}) {
  const field = useRef<PromptEditorHandle>(null)
  const card = useRef<HTMLDivElement>(null)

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

  const hasAbove = above !== undefined && above !== null && above !== false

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
      suggestion={suggestion}
      label={label}
      tags={tags}
      actions={actions}
      menuHost={card}
      className="min-h-11 w-full px-2.5 pt-2 pb-1"
    />
  )

  const attachButton = attach ? (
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
        <Plus aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{attach.tooltip}</TooltipContent>
    </Tooltip>
  ) : null

  const voiceActions = (
    <>
      <IconTooltip label="Discard (Esc)">
        <Button
          type="button"
          size="icon-sm"
          variant="circle"
          className={CIRCLE}
          aria-label="Discard voice note"
          disabled={transcribing}
          onClick={discard}
        >
          <X aria-hidden="true" />
        </Button>
      </IconTooltip>
      <IconTooltip label="Stop and transcribe">
        <Button
          type="button"
          size="icon-sm"
          variant="prominent"
          className={CIRCLE}
          aria-label={transcribing ? "Transcribing" : "Stop and transcribe"}
          disabled={transcribing}
          onClick={voice.stop}
        >
          {transcribing ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
          )}
        </Button>
      </IconTooltip>
    </>
  )

  const sendActions = (
    <>
      <IconTooltip label="Record a voice note">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className={cn(CIRCLE, "text-muted-foreground hover:text-foreground")}
          aria-label="Record a voice note"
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
      </IconTooltip>
      {stopping ? (
        <IconTooltip label="Stop the reply (Esc)">
          <Button
            type="button"
            size="icon-sm"
            variant="prominent"
            className={CIRCLE}
            aria-label="Stop the reply"
            onClick={() => {
              haptic()
              onStop?.()
            }}
          >
            <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
          </Button>
        </IconTooltip>
      ) : (
        <IconTooltip label={sendLabel}>
          {/* The one metal ring in a chat: the action that matters. Paused while there is nothing
              to send, so an idle composer costs nothing. */}
          <SilverMetal variant="circle" active={canSend} strength={0.55} ringCssPx={1.5}>
            <Button
              type="button"
              size="icon-sm"
              variant="prominent"
              className={CIRCLE}
              aria-label={sendLabel}
              disabled={!canSend}
              onClick={() => {
                haptic()
                onSubmit()
              }}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          </SilverMetal>
        </IconTooltip>
      )}
    </>
  )

  // The `/` list hangs off this wrapper: the beam clips whatever leaves the card.
  return (
    <div ref={card} className="relative">
      <HandoffBeam
        phase={beamPhase}
        analyser={voice.analyser}
        intensity={beamPhase === "idle" ? 0 : 1}
        radius={RADIUS}
        phaseLabels={BEAM_LABELS}
        className="shadow-composer"
      >
        <div
          className={cn(
            "grid gap-1 rounded-(--composer-radius) border border-surface-border bg-composer-surface p-1.5 shadow-(--glass-edge) backdrop-blur-xl transition-colors focus-within:border-composer-focus-border",
            className,
          )}
        >
          {hasAbove ? <div className="px-1 pt-0.5">{above}</div> : null}
          {editor}
          <div className="flex items-center gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {attachButton}
              {voice.error ? (
                <p
                  role="alert"
                  className="min-w-0 truncate px-1.5 text-xs text-destructive"
                  title={voice.error}
                >
                  {voice.error}
                </p>
              ) : (
                children
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {trailing}
              {recording ? voiceActions : sendActions}
            </div>
          </div>
        </div>
      </HandoffBeam>
    </div>
  )
}
