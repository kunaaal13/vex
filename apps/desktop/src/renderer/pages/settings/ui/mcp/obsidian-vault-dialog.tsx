import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import {
  ConnectObsidianVault as ConnectSchema,
  type ConnectObsidianVault,
  type ObsidianVault,
  type ObsidianVaultAccess,
} from "@vex/core/plugins/obsidian"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { type FormEvent, useId, useState } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { FieldErrors } from "@/shared/ui/form-field"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { Switch } from "@/shared/ui/switch"

/** All the bot grant UI needs: its id and its name. */
export type BotChoice = Pick<Bot, "id" | "name">

/** Field-local messages on the connect form. */
interface ConnectErrors {
  name?: string
  runner?: string
  path?: string
  form?: string
}

/** Bot grants and the write gate, shared by connect and manage. */
function AccessFields({
  bots,
  selected,
  writable,
  disabled,
  onToggleBot,
  onWritableChange,
}: {
  bots: readonly BotChoice[]
  selected: ReadonlySet<number>
  writable: boolean
  disabled: boolean
  onToggleBot: (id: number, on: boolean) => void
  onWritableChange: (on: boolean) => void
}) {
  const id = useId()

  return (
    <>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Bots with access</legend>
        {bots.length === 0 ? (
          <p className="text-xs text-muted-foreground">No bots yet.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {bots.map((bot) => (
              <li key={bot.id} className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor={`${id}-bot-${bot.id}`} className="truncate" title={bot.name}>
                  {bot.name}
                </label>
                <Switch
                  id={`${id}-bot-${bot.id}`}
                  checked={selected.has(bot.id)}
                  disabled={disabled}
                  onCheckedChange={(on) => onToggleBot(bot.id, on)}
                />
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-write`}>Allow writes</Label>
          <Switch
            id={`${id}-write`}
            checked={writable}
            disabled={disabled}
            onCheckedChange={onWritableChange}
          />
        </div>
        <p className="text-xs text-muted-foreground">Writes follow Vex’s approval rules.</p>
      </div>
    </>
  )
}

/** Connects a vault on one online runner that has the Obsidian capability. */
export function ConnectVaultDialog({
  open,
  runners,
  bots,
  onClose,
  onConnect,
}: {
  open: boolean
  /** Already filtered to online runners with the `obsidian` capability. */
  runners: readonly RunnerSummary[]
  bots: readonly BotChoice[]
  onClose: () => void
  onConnect: (input: ConnectObsidianVault) => Promise<void>
}) {
  const id = useId()
  const [runnerId, setRunnerId] = useState("")
  const [path, setPath] = useState("")
  const [name, setName] = useState("")
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set())
  const [writable, setWritable] = useState(false)
  const [errors, setErrors] = useState<ConnectErrors>({})

  const connection = useActionMutation({
    mutationFn: onConnect,
    loadingMessage: "Connecting vault…",
    successMessage: "Vault connected",
    errorMessage: "Could not connect the vault",
    onSuccess: onClose,
  })

  const busy = connection.isPending
  // With one eligible computer there is nothing to choose, so start on it.
  const chosenRunnerId = runnerId || (runners.length === 1 ? (runners[0]?.id ?? "") : "")

  function toggleBot(botId: number, on: boolean) {
    const next = new Set(selected)

    if (on) next.add(botId)
    else next.delete(botId)

    setSelected(next)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const parsed = ConnectSchema.safeParse({
      name,
      runnerId: chosenRunnerId,
      path: path.trim(),
      botIds: [...selected],
      writable,
    })

    const next: ConnectErrors = {}

    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0]

        if (field === "name" && !next.name) next.name = "Give the vault a name."
        else if (field === "runnerId" && !next.runner) next.runner = "Choose a computer."
        else if (field === "path" && !next.path)
          next.path = "Enter the vault folder's absolute path."
        else if (!next.form) next.form = "Check the details and try again."
      }
    }

    setErrors(next)

    if (!parsed.success) return

    connection.mutate(parsed.data)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Connect a vault</DialogTitle>
          <DialogDescription>
            Choose a computer, the vault folder on it, and the bots that may use it.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          {runners.length === 0 ? (
            <output className="text-sm text-warning-text">
              No online computer can open Obsidian vaults yet. Update Vex on a computer in{" "}
              <Link to="/settings/runners" className={QUIET_LINK}>
                Computers
              </Link>
              , then try again.
            </output>
          ) : (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-runner`}>Computer</Label>
              <Select
                value={chosenRunnerId}
                items={runners.map((runner) => ({ value: runner.id, label: runner.name }))}
                onValueChange={setRunnerId}
              >
                <SelectTrigger
                  id={`${id}-runner`}
                  className="w-full"
                  aria-invalid={Boolean(errors.runner)}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {runners.map((runner) => (
                    <SelectItem key={runner.id} value={runner.id}>
                      {runner.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.runner ? <FieldErrors errors={[errors.runner]} /> : null}
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-path`}>Vault folder</Label>
            <Input
              id={`${id}-path`}
              value={path}
              maxLength={1024}
              placeholder="/Users/me/Obsidian"
              autoComplete="off"
              readOnly={busy}
              aria-invalid={Boolean(errors.path)}
              aria-describedby={errors.path ? `${id}-path-error` : undefined}
              onChange={(event) => setPath(event.target.value)}
            />
            {errors.path ? <FieldErrors id={`${id}-path-error`} errors={[errors.path]} /> : null}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={60}
              placeholder="Notes"
              readOnly={busy}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? `${id}-name-error` : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {errors.name ? <FieldErrors id={`${id}-name-error`} errors={[errors.name]} /> : null}
          </div>
          <AccessFields
            bots={bots}
            selected={selected}
            writable={writable}
            disabled={busy}
            onToggleBot={toggleBot}
            onWritableChange={setWritable}
          />
          {errors.form ? <FieldErrors errors={[errors.form]} /> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || runners.length === 0}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Changes only the access grants; the vault's name, folder and computer stay as connected. */
export function EditVaultDialog({
  vault,
  bots,
  onClose,
  onSave,
}: {
  vault: ObsidianVault
  bots: readonly BotChoice[]
  onClose: () => void
  onSave: (id: number, access: ObsidianVaultAccess) => Promise<void>
}) {
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set(vault.botIds))
  const [writable, setWritable] = useState(vault.writable)

  const save = useActionMutation({
    mutationFn: (access: ObsidianVaultAccess) => onSave(vault.id, access),
    loadingMessage: "Saving access…",
    errorMessage: "Could not change vault access",
    onSuccess: onClose,
  })

  const busy = save.isPending

  function toggleBot(botId: number, on: boolean) {
    const next = new Set(selected)

    if (on) next.add(botId)
    else next.delete(botId)

    setSelected(next)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    save.mutate({ botIds: [...selected], writable })
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Manage {vault.name}</DialogTitle>
          <DialogDescription>Choose which bots can use this vault and how.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AccessFields
            bots={bots}
            selected={selected}
            writable={writable}
            disabled={busy}
            onToggleBot={toggleBot}
            onWritableChange={setWritable}
          />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save access"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
