import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { errorMessage } from "@vex/core/shared/errors"
import type { Skill } from "@vex/core/skills/schema"

import { updateCachedBot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { SkillLogo, skillOrigin } from "@/shared/ui/catalog-card"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { SettingsCard, SettingsEmptyState, SettingsRow } from "@/shared/ui/settings-panel"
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
      <SettingsEmptyState>
        <p className="max-w-sm">
          No skills yet.{" "}
          <Link to="/settings/skills" className={QUIET_LINK}>
            Add one in Settings
          </Link>{" "}
          or ask this bot to draft one.
        </p>
      </SettingsEmptyState>
    )
  }

  return (
    <div className="grid gap-3">
      {failure ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(failure, "Could not load skills. Try again.")}
        </p>
      ) : null}
      {skills && skills.length > 0 ? (
        <SettingsCard>
          {skills.map((skill) => {
            const on = skill.global || bot.skillIds.includes(skill.id)

            return (
              <SettingsRow
                key={skill.id}
                leading={<SkillLogo source={skill.source} />}
                title={skill.name}
                description={skill.description}
                status={skill.global ? "All bots · set in Settings" : skillOrigin(skill.source)}
                control={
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
        </SettingsCard>
      ) : null}
    </div>
  )
}
