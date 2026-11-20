import type { ToolCallOutcome, ToolCallRequest } from "@vex/core/engines/engine"
import { LIST_OBSIDIAN_VAULTS, ObsidianAction, ObsidianVaultId } from "@vex/core/plugins/obsidian"
import { isObject } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"
import { getAgentByName } from "agents"

import type { BotHost } from "../host"
import type { TurnTools } from "../types"

const ACTIONS = new Map<string, ObsidianAction["kind"]>([
  ["search_obsidian_vault", "search"],
  ["read_obsidian_file", "read"],
  ["create_obsidian_file", "create"],
  ["replace_obsidian_file", "replace"],
  ["move_obsidian_file", "move"],
])

/** Resolves permission targets from the account grant, before evaluating any file action. */
export async function obsidianPermissionInput(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<JsonValue> {
  if (call.name === LIST_OBSIDIAN_VAULTS) return call.input

  const input = isObject(call.input) ? call.input : {}
  const id = ObsidianVaultId.parse(input.vaultId)
  const action = ObsidianAction.parse({ ...input, kind: ACTIONS.get(call.name) })
  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)
  const vault = (await hub.obsidianVaultsForBot({ botId: turn.botId })).find(
    (item) => item.id === id,
  )

  if (!vault) throw new Error("This bot has no access to that Obsidian vault.")

  const root = vault.path.replaceAll("\\", "/").replace(/\/$/u, "")

  if (action.kind === "inspect" || action.kind === "search") {
    return { ...action, vaultId: id, path: root }
  }

  const proposed = { ...action, vaultId: id, path: `${root}/${action.path}` }

  if (action.kind === "move") {
    return { ...proposed, to: `${root}/${action.to}`, destination_path: `${root}/${action.to}` }
  }

  return proposed
}

export async function runObsidianTool(
  host: BotHost,
  turn: TurnTools,
  call: ToolCallRequest,
): Promise<ToolCallOutcome> {
  const hub = await getAgentByName(host.env.USER_HUB, turn.userId)
  const vaults = await hub.obsidianVaultsForBot({ botId: turn.botId })

  if (call.name === LIST_OBSIDIAN_VAULTS) {
    return {
      ok: true,
      output: JSON.stringify(vaults.map(({ id, name, writable }) => ({ id, name, writable }))),
    }
  }

  const kind = ACTIONS.get(call.name)
  const input = isObject(call.input) ? call.input : {}
  const id = ObsidianVaultId.safeParse(input.vaultId)
  const action = ObsidianAction.safeParse({ ...input, kind })

  if (!id.success || !action.success) {
    return { ok: false, output: "Supply a vault ID and valid Obsidian file arguments." }
  }

  const vault = vaults.find((item) => item.id === id.data)

  if (!vault) return { ok: false, output: "This bot has no access to that Obsidian vault." }

  if (!vault.writable && kind !== "read" && kind !== "search") {
    return { ok: false, output: "This Obsidian vault is read-only for this bot." }
  }

  const runner = host.env.RUNNER_HUB.getByName(turn.userId)
  const output = await runner.obsidian({
    runnerId: vault.runnerId,
    path: vault.path,
    action: action.data,
  })

  return { ok: true, output }
}
