/** A selected model's display name and effort (null when it has none). */
export interface ModelName {
  name: string
  effort: string | null
}

/** Splits a selected model into its display name and effort, preferring a provider's name. */
export function parseModelName(model: string, label?: string): ModelName {
  const match = /^(.+)\[([^\]]+)\]$/.exec(model)

  const bare = match?.[1] ?? model
  const name = label ?? bare.split("/").at(-1) ?? bare

  return { name: name === "default" ? "Default" : name, effort: match?.[2] ?? null }
}
