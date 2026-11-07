import type { Bot, Skill } from "@kriyabot/protocol/hub-socket"
import { Link } from "@tanstack/react-router"
import { ScrollText } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { CatalogCard, CatalogGrid, SkillLogo, skillOrigin } from "@/shared/ui/catalog-card"
import { Empty, EmptyDescription, EmptyIcon, EmptyTitle } from "@/shared/ui/empty"
import { Switch } from "@/shared/ui/switch"

/** Which skills this bot has: every "All bots" skill, plus the ones switched on here. */
export function BotSkills({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [skills, setSkills] = useState<Skill[] | null>(null)

  useEffect(() => {
    void actions.listSkills().then(setSkills)
  }, [actions])

  function toggle(skill: Skill, on: boolean) {
    const next = on ? [...bot.skillIds, skill.id] : bot.skillIds.filter((id) => id !== skill.id)

    void actions.setBotSkills(bot.id, next)
  }

  if (skills?.length === 0) {
    return (
      <Empty bordered className="gap-3 p-6 md:p-8">
        <EmptyIcon>
          <ScrollText />
        </EmptyIcon>
        <EmptyTitle className="text-sm">No skills yet</EmptyTitle>
        <EmptyDescription className="text-xs">
          <Link
            to="/settings/skills"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Add one in Settings
          </Link>{" "}
          or ask this bot to draft one.
        </EmptyDescription>
      </Empty>
    )
  }

  return (
    <CatalogGrid>
      {skills?.map((skill) => {
        const on = skill.global || bot.skillIds.includes(skill.id)

        return (
          <CatalogCard
            key={skill.id}
            logo={<SkillLogo source={skill.source} />}
            title={skill.name}
            titleClassName="font-mono"
            subtitle={skill.global ? "All bots · set in Settings" : skillOrigin(skill.source)}
            description={skill.description}
            active={on}
            aside={
              <Switch
                aria-label={`Give ${skill.name} to this bot`}
                checked={on}
                disabled={skill.global}
                onCheckedChange={(checked) => toggle(skill, checked)}
              />
            }
          />
        )
      })}
    </CatalogGrid>
  )
}
