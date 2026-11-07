import type { MemoryFileSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { ARCHIVE_FILE, MEMORY_CHAR_BUDGET } from "@kriyabot/tools/memory-rules"
import { useAgent } from "agents/react"
import { cn } from "cn"
import { FileText, Loader2, Plus } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

/** The bot's main notes file, read into every prompt. */
const MAIN_FILE = "MEMORY.md"

type Editing = { path: string; body: string; isNew: boolean } | null

const kb = (size: number) => (size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`)

/** A bot's own memory: MEMORY.md (in every prompt) and other notes it reads on demand. */
export function MemoryCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })
  const [files, setFiles] = useState<MemoryFileSummary[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setFiles(await agent.call<MemoryFileSummary[]>("listMemoryFiles"))
  }, [agent])

  useEffect(() => {
    void agent.ready.then(() => agent.call<MemoryFileSummary[]>("listMemoryFiles")).then(setFiles)
  }, [agent])

  async function onOpen(path: string) {
    setError(null)

    try {
      const file = await agent.call<{ path: string; body: string }>("readMemoryFile", [{ path }])

      setEditing({ path, body: file.body, isNew: false })
    } catch (cause) {
      setError(errorMessage(cause, "Could not open the file"))
    }
  }

  async function onDelete(path: string) {
    const remove = await alert.confirm({
      title: `Delete ${path}?`,
      description: "The bot forgets what it says.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await agent.call("deleteMemoryFile", [{ path }])
    await reload()
  }

  const hasMain = files?.some((file) => file.path === MAIN_FILE) ?? false

  return (
    <div className="grid gap-3">
      {files?.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          Nothing remembered yet. The bot writes notes here as it learns, or start {MAIN_FILE}{" "}
          yourself.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {files?.map((file) => (
            <li key={file.path} className="grid gap-1.5 px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 text-left hover:underline"
                  onClick={() => void onOpen(file.path)}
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
  const [path, setPath] = useState(editing?.path ?? "")
  const [body, setBody] = useState(editing?.body ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit() {
    setSaving(true)
    setError(null)

    try {
      await onSave(path.trim(), body)
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save"))
    } finally {
      setSaving(false)
    }
  }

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
            <div className="grid gap-2">
              <Label htmlFor="memory-path">Path</Label>
              <Input
                id="memory-path"
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="notes/people.md"
              />
            </div>
          ) : null}
          <Textarea
            aria-label="Contents"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            spellCheck={false}
            className="h-[50svh] resize-none font-mono text-xs leading-relaxed"
          />
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={saving || !path.trim()} onClick={() => void onSubmit()}>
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
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full bg-muted-foreground/50",
            share >= 0.8 && "bg-amber-500",
            share >= 1 && "bg-destructive",
          )}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        {size.toLocaleString()} of {MEMORY_CHAR_BUDGET.toLocaleString()} characters
        {share >= 0.8 ? ` · past this, the oldest entries move to ${ARCHIVE_FILE}` : ""}
      </p>
    </div>
  )
}
