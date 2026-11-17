import type { ModelFacts, ModelInfo } from "@vex/core/engines/models-schema"
import { isUndefined } from "@vex/core/utils/guards"

/** One model a picker shows, with its reasoning levels when the provider lists them separately. */
export interface ModelGroup {
  /** The model without a level, e.g. `gpt-6.1-sol`. */
  id: string
  label: string
  toolCalling?: boolean
  /** models.dev facts for the model on this engine, when known (the same for every level). */
  facts?: ModelFacts
  /** Reasoning levels in the provider's order; empty when the model has only one entry. */
  levels: { level: string; modelId: string }[]
  /** The full id to use when the model has no levels. */
  modelId: string
}

/** `gpt-6.1-sol[medium]` → base `gpt-6.1-sol`, level `medium`. */
const LEVELED = /^(.+)\[([^\]]+)\]$/

/** `6.1 Sol (medium)` → `6.1 Sol`. */
const LEVEL_SUFFIX = /\s*\([^)]*\)\s*$/

/** A model's group before any level joins it; a leveled label loses its `(level)` suffix. */
function newGroup(id: string, model: ModelInfo, leveled: boolean): ModelGroup {
  const group: ModelGroup = {
    id,
    label: leveled ? model.label.replace(LEVEL_SUFFIX, "") : model.label,
    levels: [],
    modelId: model.id,
  }

  if (!isUndefined(model.toolCalling)) group.toolCalling = model.toolCalling

  if (model.facts) group.facts = model.facts

  return group
}

/**
 * Folds `model[level]` entries into one group per model, keeping first-seen order. Models without
 * a bracketed level stay single entries, except that with `factLevels` a model whose facts list
 * effort levels gets them (API engines apply the level as a provider option). Pure.
 */
export function groupModels(models: readonly ModelInfo[], factLevels = false): ModelGroup[] {
  const groups = new Map<string, ModelGroup>()

  for (const model of models) {
    const match = LEVELED.exec(model.id)
    const id = match?.[1] ?? model.id

    const group = groups.get(id) ?? newGroup(id, model, match !== null)

    if (match?.[2]) group.levels.push({ level: match[2], modelId: model.id })

    groups.set(id, group)
  }

  // API models list one entry; their facts say which effort levels they take.
  for (const group of groups.values()) {
    const efforts = group.facts?.efforts ?? []

    if (factLevels && group.levels.length === 0 && efforts.length > 0) {
      group.levels = efforts.map((level) => ({ level, modelId: `${group.id}[${level}]` }))
    }
  }

  return [...groups.values()]
}

/** The group and level a stored model id belongs to. */
export function locateModel(
  groups: readonly ModelGroup[],
  modelId: string,
): { group: ModelGroup; level: string | null } | null {
  for (const group of groups) {
    const level = group.levels.find((entry) => entry.modelId === modelId)

    if (level) return { group, level: level.level }

    if (group.modelId === modelId && group.levels.length === 0) return { group, level: null }

    // A model stored before its engine listed levels (Claude Code's bare `opus`).
    if (group.id === modelId) return { group, level: null }
  }

  return null
}

/** The id to store when a group is picked: keep the current level if it has one, else `medium`, else the first. */
export function modelIdFor(group: ModelGroup, preferredLevel: string | null): string {
  if (group.levels.length === 0) return group.modelId

  const pick =
    group.levels.find((entry) => entry.level === preferredLevel) ??
    group.levels.find((entry) => entry.level === "medium") ??
    group.levels[0]

  return pick?.modelId ?? group.modelId
}
