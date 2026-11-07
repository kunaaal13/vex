// The chat prompt bar, after synara's composer (ComposerVoiceButton, ComposerVoiceRecorderBar).
// Portions derived from Synara, MIT License, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro.

import { cn } from "cn"
import { ArrowUp, Loader2, Mic, Paperclip, X } from "lucide-react"
import { MotionConfig, motion } from "motion/react"
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import {
  durationLabel,
  MAX_WAVEFORM_SAMPLES,
  useVoiceRecorder,
  type VoiceState,
  type WaveSample,
} from "@/shared/lib/voice-recorder"

import { Button } from "./button"
import { type BeamPhase, HandoffBeam } from "./handoff-beam"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** The composer's round buttons: one 32px size with 16px glyphs, so the row lines up. */
const CIRCLE = "size-8 shrink-0 rounded-full sm:size-8 [&_svg]:size-4"

/** Pill ↔ card: a quick spring with no bounce. */
const SPRING = { type: "spring", duration: 0.32, bounce: 0 } as const

/** A pill's radius: larger than half its height, so the ends stay round. */
const PILL_RADIUS = 999

/** The card's radius, matching --composer-radius (1.2rem). */
const EXPANDED_RADIUS = 19.2

/** The beam under the composer follows the mic: listening, then thinking while it transcribes. */
const BEAM_PHASE: Record<VoiceState, BeamPhase> = {
  idle: "idle",
  starting: "idle",
  recording: "listening",
  transcribing: "thinking",
}

/** What the beam announces to screen readers. */
const BEAM_LABELS = { idle: "", listening: "Recording", thinking: "Transcribing" } as const

const BAR_MIN = 3
const BAR_MAX = 22

/** Live waveform while recording, newest bars on the right. */
function Waveform({ levels, dim }: { levels: readonly WaveSample[]; dim: boolean }) {
  return (
    <div
      className="relative flex h-7 min-w-0 flex-1 items-center overflow-hidden"
      aria-hidden="true"
    >
      <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
      <div className={cn("relative ml-auto flex h-full items-center gap-0.5", dim && "opacity-55")}>
        {levels.slice(-MAX_WAVEFORM_SAMPLES).map(({ id, level }) => (
          <span
            key={id}
            className="w-0.5 shrink-0 rounded-[1px] bg-foreground"
            style={{
              height: `${Math.round(BAR_MIN + Math.max(0.04, level) * (BAR_MAX - BAR_MIN))}px`,
            }}
          />
        ))}
      </div>
    </div>
  )
}

/**
 * The prompt bar under a chat: a growing text field over a row of actions (the caller's
 * `leading` bits on the left; voice, stop and send on the right). Enter sends, Shift+Enter breaks
 * the line. The mic records a voice note and drops its transcript into the text.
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
  attach,
  above,
  onPaste,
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
  /** Shown as a Stop button while a reply runs. */
  onStop?: (() => void) | undefined
  /** A paperclip button; `disabled` with a `tooltip` saying why when the model cannot read files. */
  attach?: { onClick: () => void; disabled: boolean; tooltip: string } | undefined
  /** Over the text (attached files): the composer opens up as a card while it is set. */
  above?: ReactNode
  /** Pasting into the text field (files from the clipboard). */
  onPaste?: ((event: ClipboardEvent<HTMLTextAreaElement>) => void) | undefined
  /** Left of the action row: small status bits such as the context ring. */
  children?: ReactNode
  className?: string
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const draft = useRef(value)

  useEffect(() => {
    draft.current = value
  }, [value])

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

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (listening && event.key === "Escape") discard()
    }

    document.addEventListener("keydown", onKey)

    return () => document.removeEventListener("keydown", onKey)
  }, [listening, discard])

  // One line of text sits in a pill beside its buttons; once it wraps, the composer stacks
  // (text above, buttons below) and stays stacked until the draft is cleared, so it never
  // flips back and forth at the wrap point.
  const [stacked, setStacked] = useState(false)
  const hasAbove = above !== undefined && above !== null && above !== false
  const expanded = (stacked && value.length > 0) || hasAbove
  // With files above the text, everything moves down a row.
  const editorRow = hasAbove ? "row-start-2" : "row-start-1"
  const footRow = hasAbove ? "row-start-3" : "row-start-2"

  useLayoutEffect(() => {
    const element = field.current

    if (!element || expanded || !value) return

    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)

    if (element.scrollHeight > lineHeight * 1.6 + 8) setStacked(true)
  }, [value, expanded])

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return

    event.preventDefault()

    if (canSend) onSubmit()
  }

  const editor = recording ? (
    <div className="flex min-w-0 items-center gap-2.5 px-2">
      <Waveform levels={voice.levels} dim={transcribing} />
      <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
        {transcribing ? "Transcribing…" : durationLabel(voice.seconds)}
      </span>
    </div>
  ) : (
    <textarea
      ref={field}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      placeholder={placeholder}
      aria-label={label}
      autoComplete="off"
      rows={1}
      className={cn(
        "field-sizing-content max-h-60 min-w-0 resize-none bg-transparent text-md leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/72",
        expanded ? "w-full px-2.5 pt-2 pb-1" : "px-1.5 py-1",
      )}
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
      {onStop ? (
        <Button
          type="button"
          size="icon-sm"
          variant="circle"
          className={CIRCLE}
          aria-label="Stop the reply"
          title="Stop the reply"
          onClick={onStop}
        >
          <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
        </Button>
      ) : null}
      <Button
        type="button"
        size="icon-sm"
        variant="prominent"
        className={CIRCLE}
        aria-label={sendLabel}
        title={sendLabel}
        disabled={!canSend}
        onClick={onSubmit}
      >
        <ArrowUp aria-hidden="true" />
      </Button>
    </div>
  )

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
              "flex min-w-7 items-center",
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
