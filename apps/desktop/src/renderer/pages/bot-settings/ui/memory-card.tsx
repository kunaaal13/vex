import { useSelector } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { MemoryRevision } from "@vex/core/memory/history-schema"
import { ARCHIVE_FILE, MEMORY_CHAR_BUDGET } from "@vex/core/memory/rules"
import { WriteMemoryInput } from "@vex/core/memory/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { useState } from "react"

import { MemoryHistory } from "@/features/memory-history"
import { botKeys } from "@/shared/api/bot-keys"
import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { FieldErrors } from "@/shared/ui/form-field"
import { FileText, Loader2, Plus } from "@/shared/ui/icons"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"
import { SettingsList, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import { fullTime, timeAgo } from "../model/moments"

/** The bot's main notes file, read into every prompt. */
const MAIN_FILE = "MEMORY.md"

/** The file the dialog edits: a new one, or an existing one whose body loads on open. */
type Editing = { path: string; isNew: boolean } | null

const kb = (size: number) => (size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`)

/** A bot's own memory: MEMORY.md (in every prompt) and other notes it reads on demand. */
export function MemoryCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const queryClient = useQueryClient()
  const agent = useBotCommands(bot.id)
  const query = botQueries.memoryFiles(userId, bot.id)
  const list = useQuery(query)
  const historyKey = botKeys.resource(userId, bot.id, "memoryHistory")
  const loadHistory = () => agent.query<MemoryRevision[]>("memoryHistory", [{}])

  // With no files left, History shows only if there is something to bring back.
  const pastRevisions = useQuery({
    queryKey: historyKey,
    queryFn: loadHistory,
    enabled: list.data?.length === 0,
  })

  const deletion = useActionMutation({
    mutationFn: ({ path, rev }: { path: string; rev: number }) =>
      agent.call("deleteMemoryFile", [{ path, expectedRev: rev }]),
    onSuccess: () => void reload(),
    loadingMessage: "Deleting memory…",
    successMessage: "Memory deleted",
    errorMessage: "Could not delete memory",
  })

  const [editing, setEditing] = useState<Editing>(null)

  const files = list.data ?? null
  const hasMain = files?.some((file) => file.path === MAIN_FILE) ?? false
  const hasFiles = files !== null && files.length > 0
  const showHistory = hasFiles || (pastRevisions.data?.length ?? 0) > 0

  function reload() {
    return queryClient.invalidateQueries({ queryKey: query.queryKey })
  }

  async function onDelete(path: string, rev: number) {
    const remove = await alert.confirm({
      title: `Delete ${path}?`,
      description: "The bot forgets what it says. You can bring it back from History.",
      destructive: true,
      confirmLabel: "Delete file",
    })

    if (!remove) return

    deletion.mutate({ path, rev })
  }

  async function onSave(path: string, body: string, expectedRev: number) {
    await agent.call("writeMemoryFile", [{ path, body, expectedRev }])
    queryClient.setQueryData(memoryFileKey(userId, bot.id, path), {
      path,
      body,
      rev: expectedRev + 1,
    })
    void reload()
  }

  function onCreate() {
    setEditing({ path: hasMain ? "" : MAIN_FILE, isNew: true })
  }

  function onRestored() {
    void reload()
    void queryClient.invalidateQueries({
      queryKey: botKeys.resource(userId, bot.id, "memoryFile"),
    })
  }

  return (
    <SettingsSection
      title="Files"
      action={
        <>
          {hasFiles ? (
            <Button variant="ghost" size="sm" onClick={onCreate}>
              <Plus aria-hidden="true" /> {hasMain ? "New file" : `Start ${MAIN_FILE}`}
            </Button>
          ) : null}
          {showHistory ? (
            <MemoryHistory
              variant="ghost"
              size="sm"
              queryKey={historyKey}
              load={loadHistory}
              restore={(input) => agent.call("restoreMemory", [input])}
              onRestored={onRestored}
            />
          ) : null}
        </>
      }
    >
      {!files && list.isError ? (
        <ErrorState
          message="Couldn't load memory."
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : null}
      {!files && !list.isError ? <LoadingState>Loading memory…</LoadingState> : null}
      {files?.length === 0 ? (
        <EmptyState
          title="No memory yet"
          description="The bot adds notes as it learns."
          action={
            <Button onClick={onCreate}>
              <Plus aria-hidden="true" /> Start {MAIN_FILE}
            </Button>
          }
        />
      ) : null}
      {hasFiles ? (
        <SettingsList>
          {files.map((file) => (
            <li key={file.path}>
              <SettingsRow
                icon={<FileText aria-hidden="true" />}
                title={
                  <button
                    type="button"
                    className="max-w-full min-w-0 cursor-pointer truncate rounded-xs text-left font-mono text-sm underline-offset-4 outline-none hover:underline focus-visible:focus-ring"
                    title={file.path}
                    onClick={() => setEditing({ path: file.path, isNew: false })}
                  >
                    {file.path}
                  </button>
                }
                status={
                  <span className="tabular-nums">
                    {file.path === MAIN_FILE ? "In every prompt · " : null}
                    {kb(file.size)} · Updated{" "}
                    <time
                      dateTime={new Date(file.updatedAt).toISOString()}
                      title={fullTime(file.updatedAt)}
                    >
                      {timeAgo(file.updatedAt)}
                    </time>
                  </span>
                }
                control={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`Delete ${file.path}…`}
                    disabled={deletion.isPending}
                    onClick={() => void onDelete(file.path, file.rev)}
                  >
                    Delete…
                  </Button>
                }
              >
                {file.path === MAIN_FILE ? <MemoryGauge size={file.size} /> : null}
              </SettingsRow>
            </li>
          ))}
        </SettingsList>
      ) : null}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          {editing ? (
            <MemoryFile
              key={`${editing.path}:${editing.isNew}`}
              userId={userId}
              botId={bot.id}
              editing={editing}
              onClose={() => setEditing(null)}
              onSave={onSave}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}

/** One memory file's cache identity; reading it is a query, not a user action. */
const memoryFileKey = (userId: string, botId: number, path: string) =>
  [...botKeys.resource(userId, botId, "memoryFile"), path] as const

/** Loads an existing file's body while its dialog is open, then mounts its editor. */
function MemoryFile({
  userId,
  botId,
  editing,
  onClose,
  onSave,
}: {
  userId: string
  botId: number
  editing: NonNullable<Editing>
  onClose: () => void
  onSave: (path: string, body: string, expectedRev: number) => Promise<void>
}) {
  const agent = useBotCommands(botId)

  const file = useQuery({
    queryKey: memoryFileKey(userId, botId, editing.path),
    queryFn: () =>
      agent.query<{ path: string; body: string; rev: number }>("readMemoryFile", [
        { path: editing.path },
      ]),
    enabled: !editing.isNew,
  })

  if (editing.isNew) {
    return (
      <MemoryEditor path={editing.path} body="" rev={0} isNew onClose={onClose} onSave={onSave} />
    )
  }

  if (file.data) {
    return (
      <MemoryEditor
        path={file.data.path}
        body={file.data.body}
        rev={file.data.rev}
        isNew={false}
        onClose={onClose}
        onSave={onSave}
      />
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing.path}</DialogTitle>
        <DialogDescription>
          {file.error ? errorMessage(file.error, "Could not open memory.") : "Opening…"}
        </DialogDescription>
      </DialogHeader>
      {file.error ? (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => void file.refetch()}
        >
          Try again
        </Button>
      ) : null}
    </>
  )
}

function MemoryEditor({
  path: initialPath,
  body,
  rev,
  isNew,
  onClose,
  onSave,
}: {
  path: string
  body: string
  /** The revision this editor loaded (0 for a new file); a save checks it is still current. */
  rev: number
  isNew: boolean
  onClose: () => void
  onSave: (path: string, body: string, expectedRev: number) => Promise<void>
}) {
  const save = useActionMutation({
    mutationFn: (value: Pick<WriteMemoryInput, "path" | "body">) =>
      onSave(value.path.trim(), value.body, rev),
    onSuccess: onClose,
    successMessage: "Memory saved",
    errorMessage: "Could not save memory",
  })

  const form = useAppForm({
    defaultValues: { path: initialPath, body },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
    },
  })

  const path = useSelector(form.store, (state) => state.values.path)

  const saving = save.isPending

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isNew ? "New memory file" : initialPath}</DialogTitle>
        <DialogDescription>
          {path === MAIN_FILE
            ? "MEMORY.md goes into every prompt of this bot. Keep it short."
            : "Other files are read on demand, when the bot looks them up."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        {isNew ? (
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
    </>
  )
}

/** The gauge's fill: plain, then warning as it nears the budget, then destructive past it. */
function gaugeFill(share: number): string {
  if (share >= 1) return "bg-destructive"

  if (share >= 0.8) return "bg-warning"

  return "bg-muted-foreground"
}

/** How full MEMORY.md is against its budget; past it, the oldest entries move to the archive. */
function MemoryGauge({ size }: { size: number }) {
  const share = Math.min(1, size / MEMORY_CHAR_BUDGET)

  return (
    <div className="mt-3 grid gap-1 sm:pl-7">
      <div className="h-1 overflow-hidden rounded-full bg-secondary">
        <div
          className={cn("h-full rounded-full", gaugeFill(share))}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {size.toLocaleString()} of {MEMORY_CHAR_BUDGET.toLocaleString()} characters
        {share >= 0.8 ? ` · past this, the oldest entries move to ${ARCHIVE_FILE}` : ""}
      </p>
    </div>
  )
}
