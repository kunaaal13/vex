// The chat prompt bar.

import { cn } from "cn"
import { type ClipboardEvent, type ReactNode, useMemo, useRef } from "react"

import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useComposerMetal } from "@/shared/hooks/use-composer-metal"
import { useEventListener } from "@/shared/hooks/use-event-listener"
import { useHotkey } from "@/shared/hooks/use-hotkey"
import { useLatest } from "@/shared/hooks/use-latest"
import { useVoiceRecorder } from "@/shared/hooks/use-voice-recorder"
import { haptic } from "@/shared/lib/haptics"
import { Loader2, Mic, X } from "@/shared/ui/icons"

import { SilverMetal } from "./effects/metal"
import { PromptEditor, type PromptEditorHandle, type SlashAction } from "./prompt-editor"
import type { Tag } from "./tag"
import { IconTooltip, Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/*
 * Arrow, plus and square geometry: Lucide Icons and Contributors, derived from Feather.
 * ISC License, Copyright (c) 2026 Lucide Icons and Contributors.
 * Permission to use, copy, modify, and/or distribute this software for any purpose with or
 * without fee is hereby granted, provided that the above copyright notice and this permission
 * notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
 * WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
 * AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR
 * CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
 * WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
 * CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * MIT License, Copyright (c) 2013-present Cole Bemis.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the "Software"), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions: The above copyright
 * notice and this permission notice shall be included in all copies or substantial portions of
 * the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
 * BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT
 * OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 */

// Coarse pointers get a 44px hit area, centred on the 26px visual control.
const touchTarget =
  "relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2"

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
  onCycleApproval,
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
  /** Mod+Shift+M in the field cycles the chat's approval mode. */
  onCycleApproval?: (() => void) | undefined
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
  const [advanced] = useAdvancedMode()
  const [metalPreference] = useComposerMetal()
  const metalEnabled = advanced && metalPreference
  const field = useRef<PromptEditorHandle>(null)
  const card = useRef<HTMLDivElement>(null)
  const mic = useRef<HTMLButtonElement>(null)
  const reflectionTargets = useMemo(() => [{ ref: mic, strength: 0.35 }], [])

  const draft = useLatest(value)

  const voice = useVoiceRecorder((text) => {
    const current = draft.current.trimEnd()

    onChange(current ? `${current} ${text}` : text)
    field.current?.focus()
  })

  const recording = voice.state === "recording" || voice.state === "transcribing"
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

      if (
        event.key.toLowerCase() !== "m" ||
        !event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.defaultPrevented ||
        event.isComposing ||
        !inField
      )
        return

      event.preventDefault()
      onCycleApproval?.()
    },
    { enabled: Boolean(onCycleApproval) },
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
          <button
            type="button"
            className={cn(touchTarget, "composer-tool")}
            aria-label="Attach files"
            // aria-disabled (not disabled) keeps it hoverable, so the tooltip can say why.
            aria-disabled={attach.disabled || undefined}
            onClick={() => !attach.disabled && attach.onClick()}
          />
        }
      >
        <svg
          className="size-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </svg>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{attach.tooltip}</TooltipContent>
    </Tooltip>
  ) : null

  const voiceActions = (
    <>
      <IconTooltip label="Discard (Esc)">
        <button
          type="button"
          className={cn(touchTarget, "composer-tool")}
          aria-label="Discard voice note"
          disabled={transcribing}
          onClick={discard}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </IconTooltip>
      <IconTooltip label="Stop and transcribe">
        <button
          type="button"
          className={cn(touchTarget, "composer-tool composer-tool-active")}
          aria-label={transcribing ? "Transcribing" : "Stop and transcribe"}
          disabled={transcribing}
          onClick={voice.stop}
        >
          {transcribing ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <span aria-hidden="true" className="block size-2.5 rounded-[2px] bg-current" />
          )}
        </button>
      </IconTooltip>
    </>
  )

  const sendButton = (
    <IconTooltip label={sendLabel}>
      <button
        type="button"
        className={cn(
          touchTarget,
          "composer-send",
          canSend ? "composer-send-armed" : "composer-primary",
        )}
        aria-label={sendLabel}
        disabled={!canSend}
        onClick={() => {
          haptic()
          onSubmit()
          field.current?.focus()
        }}
      >
        <svg
          className="size-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.25}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m5 12 7-7 7 7" />
          <path d="M12 19V5" />
        </svg>
      </button>
    </IconTooltip>
  )

  const sendActions = (
    <>
      <IconTooltip label="Record a voice note">
        <button
          ref={mic}
          type="button"
          className={cn(touchTarget, "composer-tool")}
          aria-label="Record a voice note"
          disabled={voice.state === "starting"}
          onClick={() => {
            voice.clearError()
            voice.start()
          }}
        >
          {voice.state === "starting" ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Mic className="size-3.5" aria-hidden="true" />
          )}
        </button>
      </IconTooltip>
      {stopping ? (
        <IconTooltip label="Stop the reply (Esc)">
          <button
            type="button"
            className={cn(touchTarget, "composer-stop")}
            aria-label="Stop the reply"
            onClick={() => {
              haptic()
              onStop?.()
            }}
          >
            <svg
              className="size-2.5"
              viewBox="0 0 24 24"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth={0}
              aria-hidden="true"
            >
              <rect width="18" height="18" x="3" y="3" rx="2" />
            </svg>
          </button>
        </IconTooltip>
      ) : (
        <>
          {canSend && metalEnabled ? (
            <SilverMetal
              variant="circle"
              strength={0.8}
              className="vex-silver"
              reflectionTargets={reflectionTargets}
            >
              {sendButton}
            </SilverMetal>
          ) : (
            sendButton
          )}
        </>
      )}
    </>
  )

  const box = (
    <div
      data-composer-box
      className={cn("composer-box relative z-10 grid w-full gap-1 p-1.5", className)}
    >
      {hasAbove ? (
        <div data-slot="composer-attachments" className="px-1 pt-0.5">
          {above}
        </div>
      ) : null}
      {editor}
      <div data-slot="composer-actions" className="flex items-center gap-1">
        <div
          data-slot="composer-leading"
          className="flex min-w-0 flex-1 items-center gap-1 pointer-coarse:gap-[18px]"
        >
          {metalEnabled && attachButton ? (
            <SilverMetal variant="circle" strength={0.7}>
              {attachButton}
            </SilverMetal>
          ) : (
            attachButton
          )}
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
        <div
          data-slot="composer-trailing"
          className="flex shrink-0 items-center gap-1 pointer-coarse:gap-[18px]"
        >
          {trailing}
          {recording ? voiceActions : sendActions}
        </div>
      </div>
    </div>
  )

  return (
    <div ref={card} className="vex-composer relative">
      <output className="sr-only" aria-live="polite">
        {voice.state === "recording" ? "Recording" : null}
        {voice.state === "transcribing" ? "Transcribing" : null}
      </output>
      {metalEnabled ? (
        <SilverMetal variant="button" strength={0.75} className="w-full">
          {box}
        </SilverMetal>
      ) : (
        box
      )}
    </div>
  )
}
