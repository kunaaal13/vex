/** Splits a selected model into its display name and effort, preferring a provider's name. */
export function parseModelName(
  model: string,
  label?: string,
): { name: string; effort: string | null } {
  const match = /^(.+)\[([^\]]+)\]$/.exec(model)

  const bare = match?.[1] ?? model

  const name = label ?? bare.split("/").at(-1) ?? bare

  return { name: name === "default" ? "Default" : name, effort: match?.[2] ?? null }
}
