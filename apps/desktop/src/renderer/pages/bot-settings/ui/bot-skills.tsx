import type { Bot, Skill } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { updateCachedBot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { CatalogCard, CatalogGrid, SkillLogo, skillOrigin } from "@/shared/ui/catalog-card"
import { Empty, EmptyDescription, EmptyIcon, EmptyTitle } from "@/shared/ui/empty"
import { ScrollText } from "@/shared/ui/icons"
import { Switch } from "@/shared/ui/switch"

/** Which skills this bot has: every "All bots" skill, plus the ones switched on here. */
export function BotSkills({ bot }: { bot: Bot }) {
  const { userId, actions } = useHubActions()
  const library = useQuery(hubQueries.skills(userId))

  // The switch flips at once; a failed write flips it back.
  const assignment = useActionMutation({
    mutationFn: (ids: number[]) => actions.setBotSkills(bot.id, ids),
    optimistic: {
      queryKey: hubQueries.bots(userId).queryKey,
      update: (bots: Bot[] | undefined, skillIds) =>
        updateCachedBot(bots, bot.id, (item) => ({ ...item, skillIds })),
    },
    errorMessage: "Could not update bot skills",
  })

  const skills = library.data
  const failure = library.error

  function toggle(skill: Skill, on: boolean) {
    const next = on ? [...bot.skillIds, skill.id] : bot.skillIds.filter((id) => id !== skill.id)

    assignment.mutate(next)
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
      {failure ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(failure, "Could not load skills. Try again.")}
        </p>
      ) : null}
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
                disabled={skill.global || assignment.isPending}
                onCheckedChange={(checked) => toggle(skill, checked)}
              />
            }
          />
        )
      })}
    </CatalogGrid>
  )
}
