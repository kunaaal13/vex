import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  type ConnectObsidianVault,
  type ObsidianVault,
  type ObsidianVaultAccess,
} from "@vex/core/plugins/obsidian"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { type RefObject, useRef, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog"
import { IconButton } from "@/shared/ui/icon-button"
import { BookOpen, Plus, Unplug } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { SettingsCard, SettingsRow, SettingsStatus } from "@/shared/ui/settings-panel"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"

import {
  connectVault,
  disconnectVault,
  obsidianVaultsKey,
  obsidianVaultsQuery,
  updateVault,
} from "./obsidian-api"
import { type BotChoice, ConnectVaultDialog, EditVaultDialog } from "./obsidian-vault-dialog"

/** How a vault reads beside its name, from the runner that holds its folder. */
type VaultStatus = "connected" | "offline" | "outdated" | "unpaired" | "unknown"

interface VaultStatusLook {
  label: string
  tone: "success" | "muted" | "warning"
}

const STATUS = {
  unknown: { label: "Computer status unavailable", tone: "muted" },
  connected: { label: "Connected", tone: "success" },
  offline: { label: "Computer offline", tone: "muted" },
  outdated: { label: "Runner update needed", tone: "warning" },
  unpaired: { label: "Computer not paired", tone: "warning" },
} satisfies Record<VaultStatus, VaultStatusLook>

/** A vault is usable only while its paired, online runner advertises the Obsidian capability. */
function statusOf(vault: ObsidianVault, runners: readonly RunnerSummary[] | null): VaultStatus {
  if (!runners) return "unknown"

  const runner = runners.find((candidate) => candidate.id === vault.runnerId)

  if (!runner) return "unpaired"

  if (!runner.online) return "offline"

  if (!runner.capabilities.includes("obsidian")) return "outdated"

  return "connected"
}

function statusNote(status: VaultStatus): string | null {
  if (status === "offline") return "Bots can use this vault when the computer is online."

  if (status === "outdated") return "Update Vex on that computer to use Obsidian."

  if (status === "unpaired") return "Pair the computer again, then connect the vault again here."

  return null
}

/** The grant in words: which bots, and whether they may write. */
function accessLine(
  vault: ObsidianVault,
  bots: readonly BotChoice[] | null,
  accessLoading: boolean,
): string {
  if (bots === null) return accessLoading ? "Loading bot access…" : "Bot access unavailable"

  if (vault.botIds.length === 0) return "No bots have access"

  const mode = vault.writable ? "Read & write" : "Read-only"
  const names = bots.filter((bot) => vault.botIds.includes(bot.id)).map((bot) => bot.name)

  if (names.length > 0) return `${mode} · ${names.join(", ")}`

  return `${mode} · ${vault.botIds.length} bot${vault.botIds.length === 1 ? "" : "s"}`
}

/** The connected vaults, each with its runner's state, its grants and its actions. */
function VaultList({
  vaults,
  runners,
  bots,
  accessLoading,
  busyId,
  onEdit,
  onDisconnect,
}: {
  vaults: readonly ObsidianVault[]
  runners: readonly RunnerSummary[] | null
  bots: readonly BotChoice[] | null
  accessLoading: boolean
  busyId: number | null
  onEdit: (vault: ObsidianVault) => void
  onDisconnect: (vault: ObsidianVault) => void
}) {
  return (
    <SettingsCard>
      {vaults.map((vault) => (
        <VaultRow
          key={vault.id}
          vault={vault}
          status={statusOf(vault, runners)}
          bots={bots}
          accessLoading={accessLoading}
          busy={busyId === vault.id}
          onEdit={onEdit}
          onDisconnect={onDisconnect}
        />
      ))}
    </SettingsCard>
  )
}

function VaultRow({
  vault,
  status,
  bots,
  accessLoading,
  busy,
  onEdit,
  onDisconnect,
}: {
  vault: ObsidianVault
  status: VaultStatus
  bots: readonly BotChoice[] | null
  accessLoading: boolean
  busy: boolean
  onEdit: (vault: ObsidianVault) => void
  onDisconnect: (vault: ObsidianVault) => void
}) {
  const note = statusNote(status)

  return (
    <SettingsRow
      icon={<BookOpen aria-hidden="true" />}
      title={vault.name}
      description={vault.path}
      status={<SettingsStatus tone={STATUS[status].tone}>{STATUS[status].label}</SettingsStatus>}
      control={
        <span className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || bots === null}
            onClick={() => onEdit(vault)}
          >
            Manage
          </Button>
          <IconButton
            label={`Disconnect ${vault.name}`}
            className="text-muted-foreground"
            disabled={busy}
            onClick={() => onDisconnect(vault)}
          >
            <Unplug />
          </IconButton>
        </span>
      }
    >
      <p className="text-xs text-muted-foreground">{accessLine(vault, bots, accessLoading)}</p>
      {note ? <p className="pt-1 text-xs text-warning-text">{note}</p> : null}
    </SettingsRow>
  )
}

/** Why no vault can be connected yet: no paired computer is online, or none has Obsidian support. */
function ComputerNote({ runners }: { runners: readonly RunnerSummary[] }) {
  const supported = runners.some((runner) => runner.capabilities.includes("obsidian"))
  let message = "Pair a computer to connect a vault."

  if (supported) message = "Start the computer with your vault."
  else if (runners.length > 0) message = "Update Vex on the computer with your vault."

  return (
    <p className="text-sm text-muted-foreground">
      {message}{" "}
      <Link to="/settings/runners" className={QUIET_LINK}>
        Open Computers
      </Link>
    </p>
  )
}

/** Obsidian's entry in Apps, with vault settings available on demand. */
export function ObsidianPlugin() {
  const { userId } = useHubActions()
  const { data } = useQuery(obsidianVaultsQuery(userId))
  const heading = useRef<HTMLHeadingElement>(null)
  const count = data?.length ?? 0

  return (
    <Dialog>
      <SettingsRow
        title="Obsidian"
        density="compact"
        logo={<ServiceLogo name="Obsidian" />}
        status={count > 0 ? `${count} ${count === 1 ? "vault" : "vaults"}` : undefined}
        control={
          <DialogTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                aria-label={count > 0 ? "Manage Obsidian" : "Set up Obsidian"}
              />
            }
          >
            {count > 0 ? "Manage" : "Set up"}
          </DialogTrigger>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            Obsidian
          </DialogTitle>
        </DialogHeader>
        <VaultSettings heading={heading} />
      </DialogContent>
    </Dialog>
  )
}

function VaultSettings({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const { userId } = useHubActions()
  const queryClient = useQueryClient()
  const alert = useAlert()
  const vaults = useQuery(obsidianVaultsQuery(userId))
  const runners = useQuery(hubQueries.runners(userId))
  const roster = useQuery(hubQueries.bots(userId))
  const connectButton = useRef<HTMLButtonElement>(null)

  const [draft, setDraft] = useState<
    { kind: "connect" } | { kind: "edit"; vault: ObsidianVault } | null
  >(null)

  const refresh = () => queryClient.invalidateQueries({ queryKey: obsidianVaultsKey(userId) })

  const allRunners = runners.data ?? null
  const eligible = (allRunners ?? []).filter(
    (runner) => runner.online && runner.capabilities.includes("obsidian"),
  )
  const bots = roster.data ?? null

  const disconnect = useActionMutation({
    mutationFn: disconnectVault,
    loadingMessage: "Disconnecting vault…",
    successMessage: "Vault disconnected",
    errorMessage: "Could not disconnect the vault",
    onSuccess: async () => {
      await refresh()
      const next = connectButton.current ?? heading.current

      next?.focus()
    },
  })

  async function onConnect(input: ConnectObsidianVault) {
    await connectVault(input)

    await refresh()
  }

  async function onSave(id: number, access: ObsidianVaultAccess) {
    await updateVault(id, access)

    await refresh()
  }

  async function onDisconnect(vault: ObsidianVault) {
    const remove = await alert.confirm({
      title: `Disconnect ${vault.name}?`,
      description: "Bots lose this access. The vault's files stay on the computer.",
      destructive: true,
      confirmLabel: "Disconnect vault",
    })

    if (!remove) return

    disconnect.mutate(vault.id)
  }

  return (
    <>
      {bots !== null && eligible.length > 0 ? (
        <div className="flex justify-end">
          <Button ref={connectButton} size="sm" onClick={() => setDraft({ kind: "connect" })}>
            <Plus aria-hidden="true" />
            Connect vault
          </Button>
        </div>
      ) : null}
      {vaults.isError ? (
        <ErrorState
          className="py-2"
          message="Couldn't load vaults."
          onRetry={() => void vaults.refetch()}
          retrying={vaults.isFetching}
        />
      ) : null}
      {vaults.isPending ? <LoadingState className="py-2">Loading vaults…</LoadingState> : null}
      {runners.isError ? (
        <ErrorState
          className="py-2"
          message="Couldn't load computers."
          onRetry={() => void runners.refetch()}
          retrying={runners.isFetching}
        />
      ) : null}
      {runners.isSuccess && eligible.length === 0 ? <ComputerNote runners={runners.data} /> : null}
      {roster.isError && bots === null ? (
        <ErrorState
          className="py-2"
          message="Couldn't load bots."
          onRetry={() => void roster.refetch()}
          retrying={roster.isFetching}
        />
      ) : null}
      {vaults.data?.length ? (
        <VaultList
          vaults={vaults.data}
          runners={allRunners}
          bots={bots}
          accessLoading={roster.isPending}
          busyId={disconnect.isPending ? disconnect.variables : null}
          onEdit={(vault) => setDraft({ kind: "edit", vault })}
          onDisconnect={(vault) => void onDisconnect(vault)}
        />
      ) : null}
      {draft?.kind === "connect" && bots !== null ? (
        <ConnectVaultDialog
          open
          runners={eligible}
          bots={bots}
          onClose={() => setDraft(null)}
          onConnect={onConnect}
        />
      ) : null}
      {draft?.kind === "edit" && bots !== null ? (
        <EditVaultDialog
          vault={draft.vault}
          bots={bots}
          onClose={() => setDraft(null)}
          onSave={onSave}
        />
      ) : null}
    </>
  )
}
