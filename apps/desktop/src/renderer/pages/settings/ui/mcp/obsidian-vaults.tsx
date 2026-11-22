import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  type ConnectObsidianVault,
  type ObsidianVault,
  type ObsidianVaultAccess,
} from "@vex/core/plugins/obsidian"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { BookOpen, Plus, Unplug } from "@/shared/ui/icons"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"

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
  tone: "muted"
}

const STATUS = {
  unknown: { label: "Computer status unavailable", tone: "muted" },
  connected: { label: "Connected", tone: "muted" },
  offline: { label: "Computer offline", tone: "muted" },
  outdated: { label: "Runner update needed", tone: "muted" },
  unpaired: { label: "Computer not paired", tone: "muted" },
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

  if (status === "outdated") return "Update the runner on that computer to use Obsidian."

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
export function VaultList({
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
  if (vaults.length === 0) {
    return <SettingsEmptyState>No vault connected yet.</SettingsEmptyState>
  }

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
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`Disconnect ${vault.name}`}
            disabled={busy}
            onClick={() => onDisconnect(vault)}
          >
            <Unplug aria-hidden="true" />
          </Button>
        </span>
      }
    >
      <p className="pt-2 text-xs leading-relaxed break-words text-muted-foreground">
        {accessLine(vault, bots, accessLoading)}
      </p>
      {note ? <p className="pt-1 text-xs text-muted-foreground">{note}</p> : null}
    </SettingsRow>
  )
}

/** Obsidian vaults in Settings → Plugins: connect, change grants and disconnect. */
export function ObsidianSection() {
  const { userId } = useHubActions()
  const queryClient = useQueryClient()
  const alert = useAlert()
  const vaults = useQuery(obsidianVaultsQuery(userId))
  const runners = useQuery(hubQueries.runners(userId))
  const roster = useQuery(hubQueries.bots(userId))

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
    onSuccess: refresh,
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
      confirmLabel: "Disconnect",
    })

    if (!remove) return

    disconnect.mutate(vault.id)
  }

  return (
    <SettingsSection
      title="Obsidian vaults"
      count={vaults.data?.length}
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={bots === null || eligible.length === 0}
          onClick={() => setDraft({ kind: "connect" })}
        >
          <Plus aria-hidden="true" />
          Connect vault
        </Button>
      }
    >
      {vaults.error ? (
        <p role="alert" className="text-md text-destructive">
          {errorMessage(vaults.error, "Could not load vaults.")}
        </p>
      ) : null}
      {vaults.isPending ? (
        <Delayed>
          <p className="text-md text-muted-foreground">Loading…</p>
        </Delayed>
      ) : null}
      {!runners.isPending && eligible.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {runners.error
            ? "Could not load computers."
            : allRunners?.some((runner) => runner.capabilities.includes("obsidian"))
              ? "Start a paired computer to connect a vault."
              : "Pair or update a computer in Settings → Computers."}
        </p>
      ) : null}
      {roster.error && bots === null ? (
        <p role="alert" className="text-xs text-destructive">
          Could not load bots.
        </p>
      ) : null}
      {vaults.data ? (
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
    </SettingsSection>
  )
}
