import type { QueuedMessage, ThreadQueue } from "@vex/core/chat/queue-schema"
import { type KeyboardEvent, useRef, useState } from "react"

import { useRunOnce } from "@/shared/hooks/use-run-once"
import { Button } from "@/shared/ui/button"
import { IconButton } from "@/shared/ui/icon-button"
import { ArrowUp, CornerDownRight, ListTodo, Pencil, Play, X } from "@/shared/ui/icons"
import { Textarea } from "@/shared/ui/textarea"

import { ComposerTray } from "./composer-tray"

/** A queued message's text being rewritten in place. */
interface QueueEdit {
  id: number
  text: string
}

/**
 * Inline editor for one queued message: Enter or Save stores it, Escape or Cancel leaves it as it
 * was. A message with files may be left without text.
 */
function QueueItemEditor({
  item,
  edit,
  saving,
  onChange,
  onSave,
  onCancel,
}: {
  item: QueuedMessage
  edit: QueueEdit
  saving: boolean
  onChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)

  const empty = !edit.text.trim() && item.attachments.length === 0

  useRunOnce(() => {
    const element = field.current

    element?.focus()
    element?.setSelectionRange(element.value.length, element.value.length)
  })

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault()
      onCancel()

      return
    }

    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return

    event.preventDefault()

    if (!empty) onSave()
  }

  return (
    <li className="my-1 grid gap-1.5 rounded-lg bg-background p-2">
      <Textarea
        ref={field}
        aria-label="Queued message"
        value={edit.text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        disabled={saving}
        className="max-h-48 min-h-10 text-sm max-sm:min-h-10"
      />
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="xs" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button size="xs" onClick={onSave} disabled={saving || empty}>
          Save
        </Button>
      </div>
    </li>
  )
}

/**
 * Messages waiting for the running turn, in a tray on top of the composer. Send now steers one in
 * (a CLI takes it mid-turn; otherwise the running reply stops for it); Edit rewrites one that has
 * not started; a paused queue (after Stop or a failure) waits for Resume.
 */
export function QueuePanel({
  queue,
  onSteer,
  onRemove,
  onEdit,
  onResume,
}: {
  queue: ThreadQueue
  onSteer: (id: number) => void
  onRemove: (id: number) => void
  /** Saves new text for a queued message; resolves false when it had already started. */
  onEdit: (id: number, text: string) => Promise<boolean>
  onResume: () => void
}) {
  const [edit, setEdit] = useState<QueueEdit | null>(null)
  const [saving, setSaving] = useState(false)

  const held = queue.items.some((item) => item.heldBySteer)

  if (queue.items.length === 0) return null

  async function save() {
    if (!edit) return

    setSaving(true)

    const saved = await onEdit(edit.id, edit.text.trim())

    setSaving(false)

    if (saved) setEdit(null)
  }

  return (
    <ComposerTray label="Queued messages">
      <div className="flex h-6 items-center gap-2 text-2xs text-muted-foreground">
        <ListTodo className="size-3.5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate">
          {queue.paused ? "Paused · " : null}
          {queue.items.length} queued
          {queue.paused ? null : " · sends when this reply finishes"}
        </p>
        {queue.paused && !held ? (
          <Button variant="ghost" size="xs" className="h-6 px-2 text-2xs" onClick={onResume}>
            <Play aria-hidden="true" />
            Resume
          </Button>
        ) : null}
      </div>
      {held ? (
        <p className="py-1 text-xs text-muted-foreground">
          The runner may already have the held message. Check the original turn, then remove it to
          resume the queue. Do not resend it.
        </p>
      ) : null}
      <ul className="grid">
        {queue.items.map((item) =>
          // An item that started while being edited leaves the queue, and its editor with it.
          !item.heldBySteer && edit?.id === item.id ? (
            <QueueItemEditor
              key={item.id}
              item={item}
              edit={edit}
              saving={saving}
              onChange={(text) => setEdit({ id: item.id, text })}
              onSave={() => void save()}
              onCancel={() => setEdit(null)}
            />
          ) : (
            <li key={item.id} className="group/queued flex h-8 items-center gap-1.5">
              <CornerDownRight
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate text-sm" title={item.text}>
                {item.text || `${item.attachments.length} file(s)`}
              </span>
              {item.heldBySteer ? (
                <span className="text-xs text-muted-foreground">Held</span>
              ) : null}
              <IconButton
                label="Edit queued message"
                disabled={item.heldBySteer}
                size="xs"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setEdit({ id: item.id, text: item.text })}
              >
                <Pencil />
              </IconButton>
              <IconButton
                label={item.heldBySteer ? "Remove held message" : "Remove from queue"}
                size="xs"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onRemove(item.id)}
              >
                <X />
              </IconButton>
              <Button
                variant="outline"
                size="xs"
                className="h-6 gap-1 rounded-full px-2.5 text-2xs"
                title="Send this now: the bot takes it in while it works"
                disabled={held}
                onClick={() => onSteer(item.id)}
              >
                <ArrowUp aria-hidden="true" />
                Send now
              </Button>
            </li>
          ),
        )}
      </ul>
    </ComposerTray>
  )
}
