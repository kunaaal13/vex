import type { Skill } from "@vex/core/skills/schema"

import { Button } from "@/shared/ui/button"
import { SkillLogo, skillOrigin } from "@/shared/ui/catalog-card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Eye, MoreHorizontal, Trash2 } from "@/shared/ui/icons"
import { SettingsRow } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"
import { IconTooltip } from "@/shared/ui/tooltip"

/** Where a skill reaches: every chat, or the bots that were given it. */
function reachLine(global: boolean, usedBy: number): string {
  if (global) return "In every chat"

  if (usedBy === 0) return "No bot uses it yet"

  return `Used by ${usedBy} bot${usedBy === 1 ? "" : "s"}`
}

/** One skill in the library: what it is, whether every bot gets it, and edit or delete. */
export function SkillRow({
  skill,
  usedBy,
  pending,
  onGlobal,
  onEdit,
  onDelete,
}: {
  skill: Skill
  usedBy: number
  pending: boolean
  onGlobal: (global: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const origin = skillOrigin(skill.source)
  const reach = reachLine(skill.global, usedBy)
  const status = origin ? `${origin} · ${reach}` : reach

  return (
    <SettingsRow
      logo={<SkillLogo source={skill.source} />}
      title={skill.name}
      description={skill.description}
      status={status}
      control={
        <>
          <Switch
            checked={skill.global}
            disabled={pending}
            onCheckedChange={onGlobal}
            aria-label={`Give ${skill.name} to every bot`}
          />
          <DropdownMenu>
            <IconTooltip label={`More for ${skill.name}`}>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-md text-muted-foreground"
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" />
              </DropdownMenuTrigger>
            </IconTooltip>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={onEdit}>
                <Eye aria-hidden="true" />
                Open…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onDelete}>
                <Trash2 aria-hidden="true" />
                Delete…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}
