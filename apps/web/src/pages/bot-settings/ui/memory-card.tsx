import { WriteMemoryInput } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { ARCHIVE_FILE, MEMORY_CHAR_BUDGET } from "@kriyabot/tools/memory-rules"
import { useSelector } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAgent } from "agents/react"
import { cn } from "cn"
import { FileText, Loader2, Plus } from "lucide-react"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Empty, EmptyDescription } from "@/shared/ui/empty"
import { FieldErrors } from "@/shared/ui/form-field"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"

/** The bot's main notes file, read into every prompt. */
const MAIN_FILE = "MEMORY.md"

type Editing = { path: string; body: string; isNew: boolean } | null

const kb = (size: number) => (size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`)

/** A bot's own memory: MEMORY.md (in every prompt) and other notes it reads on demand. */
export function MemoryCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()

  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })

  const queryClient = useQueryClient()

  const query = botQueries.memoryFiles(userId, bot.id)

  const list = useQuery(query)

  const [editing, setEditing] = useState<Editing>(null)

  const reload = () => queryClient.invalidateQueries({ queryKey: query.queryKey })

  const opening = useActionMutation({
    mutationFn: async (path: string) => {
      await agent.ready

      return agent.call<{ path: string; body: string }>("readMemoryFile", [{ path }])
    },
    onSuccess: (file) => setEditing({ ...file, isNew: false }),
    loadingMessage: "Opening memory…",
    successMessage: "Memory opened",
    errorMessage: "Could not open memory",
  })

  const deletion = useActionMutation({
    mutationFn: async (path: string) => {
      await agent.ready
      await agent.call("deleteMemoryFile", [{ path }])
      await reload()
    },
    loadingMessage: "Deleting memory…",
    successMessage: "Memory deleted",
    errorMessage: "Could not delete memory",
  })

  const files = list.data ?? null

  const error = list.error ? errorMessage(list.error, "Could not load memory. Try again.") : null

  const onOpen = (path: string) => opening.mutate(path)

  async function onDelete(path: string) {
    const remove = await alert.confirm({
      title: `Delete ${path}?`,
      description: "The bot forgets what it says.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    deletion.mutate(path)
  }

  const hasMain = files?.some((file) => file.path === MAIN_FILE) ?? false

  return (
    <div className="grid gap-3">
      {files?.length === 0 ? (
        <Empty>
          <EmptyDescription>
            Nothing remembered yet. The bot writes notes here as it learns, or start {MAIN_FILE}{" "}
            yourself.
          </EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {files?.map((file) => (
            <li key={file.path} className="grid gap-1.5 px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 text-left hover:underline"
                  onClick={() => onOpen(file.path)}
                >
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <code className="truncate text-sm">{file.path}</code>
                  {file.path === MAIN_FILE ? (
                    <span className="text-xs text-muted-foreground">in every prompt</span>
                  ) : null}
                </button>
                <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                  {kb(file.size)} · {new Date(file.updatedAt).toLocaleDateString()}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={deletion.isPending}
                    onClick={() => void onDelete(file.path)}
                  >
                    Delete
                  </Button>
                </span>
              </div>
              {file.path === MAIN_FILE ? <MemoryGauge size={file.size} /> : null}
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        variant="outline"
        className="justify-self-start"
        onClick={() => setEditing({ path: hasMain ? "" : MAIN_FILE, body: "", isNew: true })}
      >
        <Plus aria-hidden="true" /> {hasMain ? "New file" : `Start ${MAIN_FILE}`}
      </Button>
      <MemoryEditor
        key={editing ? `${editing.path}:${editing.isNew}` : "closed"}
        editing={editing}
        onClose={() => setEditing(null)}
        onSave={async (path, body) => {
          await agent.ready
          await agent.call("writeMemoryFile", [{ path, body }])
          await reload()
        }}
      />
    </div>
  )
}

function MemoryEditor({
  editing,
  onClose,
  onSave,
}: {
  editing: Editing
  onClose: () => void
  onSave: (path: string, body: string) => Promise<void>
}) {
  const save = useActionMutation({
    mutationFn: (value: WriteMemoryInput) => onSave(value.path.trim(), value.body),
    onSuccess: onClose,
    successMessage: "Memory saved",
    errorMessage: "Could not save memory",
  })

  const saving = save.isPending

  const form = useAppForm({
    defaultValues: { path: editing?.path ?? "", body: editing?.body ?? "" },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
    },
  })

  const path = useSelector(form.store, (state) => state.values.path)

  return (
    <Dialog
      open={editing !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing?.isNew ? "New memory file" : editing?.path}</DialogTitle>
          <DialogDescription>
            {path === MAIN_FILE
              ? "MEMORY.md goes into every prompt of this bot. Keep it short."
              : "Other files are read on demand, when the bot looks them up."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {editing?.isNew ? (
            <form.AppField name="path" validators={{ onBlur: WriteMemoryInput.shape.path }}>
              {(field) => (
                <field.TextField
                  label="Path"
                  maxLength={120}
                  placeholder="notes/people.md"
                  readOnly={saving}
                />
              )}
            </form.AppField>
          ) : null}
          <fieldset disabled={saving}>
            <form.Field name="body" validators={{ onChange: WriteMemoryInput.shape.body }}>
              {(field) => (
                <>
                  <MarkdownEditor
                    label={path.trim() || "New file"}
                    value={field.state.value}
                    onChange={field.handleChange}
                    className="max-h-[60svh]"
                  />
                  <FieldErrors errors={field.state.meta.errors} />
                </>
              )}
            </form.Field>
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={saving || !path.trim()}
              onClick={() => {
                void form.handleSubmit().catch(() => undefined)
              }}
            >
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** How full MEMORY.md is against its budget; past it, the oldest entries move to the archive. */
function MemoryGauge({ size }: { size: number }) {
  const share = Math.min(1, size / MEMORY_CHAR_BUDGET)

  return (
    <div className="grid gap-1 pl-6">
      <div className="h-1 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn(
            "h-full rounded-full bg-muted-foreground/50",
            share >= 0.8 && "bg-warning",
            share >= 1 && "bg-destructive",
          )}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
      <p className="text-2xs text-muted-foreground">
        {size.toLocaleString()} of {MEMORY_CHAR_BUDGET.toLocaleString()} characters
        {share >= 0.8 ? ` · past this, the oldest entries move to ${ARCHIVE_FILE}` : ""}
      </p>
    </div>
  )
}
