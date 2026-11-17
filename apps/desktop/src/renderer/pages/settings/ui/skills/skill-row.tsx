import type { Skill } from "@vex/core/protocol/hub-socket"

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

/** Sources the hub stamps on the skills it seeds; older rows still carry the app's old name. */
const BUNDLED_SOURCES = new Set(["Kriya", "Kriyabot", "Vex"])

/** Where a skill came from, as its status line says it. */
function originLabel(source: string | null): string | null {
  if (source && BUNDLED_SOURCES.has(source)) return "From Vex"

  return skillOrigin(source)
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
  const origin = originLabel(skill.source)
  const reach = skill.global ? "On for every bot" : `On for ${usedBy} bot${usedBy === 1 ? "" : "s"}`
  const status = origin ? `${origin} · ${reach}` : reach

  return (
    <SettingsRow
      leading={<SkillLogo source={skill.source} />}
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
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={`More for ${skill.name}`}
                />
              }
            >
              <MoreHorizontal aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onSelect={onEdit}>
                <Eye aria-hidden="true" />
                Open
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
