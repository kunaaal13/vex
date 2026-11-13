import { Button } from "@/shared/ui/button"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

/** What a CLI ask's kind means, in words. */
const KIND_LABEL = new Map([
  ["execute", "Command"],
  ["edit", "File edit"],
  ["delete", "File delete"],
  ["move", "File move"],
  ["fetch", "Web fetch"],
  ["read", "File read"],
  ["search", "Search"],
  ["other", "Action"],
])

/** A saved `cli:<kind>[:<scope>]` rule, split for display; null for any other rule. */
function parseCliRule(actionClass: string): { kind: string; scope: string | null } | null {
  const match = /^cli:([a-z_]+)(?::(.*))?$/.exec(actionClass)

  if (!match?.[1]) return null

  return { kind: match[1], scope: match[2] ?? null }
}

/**
 * What "Always allow" on a Codex or Claude Code card saved for this bot: each exact command or
 * file, with Remove to make it ask again. Rules from before scoping ("every command") show too,
 * so they can be cleared.
 */
export function CliRules({
  rules,
  onRemove,
  removing,
}: {
  rules: Record<string, string>
  onRemove: (actionClass: string) => void
  removing: boolean
}) {
  const saved = Object.entries(rules).flatMap(([actionClass, mode]) => {
    const rule = parseCliRule(actionClass)

    return rule && mode === "allow" ? [{ actionClass, ...rule }] : []
  })

  if (saved.length === 0) return null

  return (
    <SettingsSection title="Always allowed for Codex and Claude Code">
      <SettingsCard>
        {saved.map((rule) => {
          const label = KIND_LABEL.get(rule.kind) ?? "Action"

          return (
            <SettingsRow
              key={rule.actionClass}
              title={rule.scope ?? `Every ${label.toLowerCase()}`}
              description={
                rule.scope ? label : `${label}s of any kind: remove to make it ask again`
              }
              control={
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={removing}
                  onClick={() => onRemove(rule.actionClass)}
                >
                  Remove
                </Button>
              }
            />
          )
        })}
      </SettingsCard>
    </SettingsSection>
  )
}
