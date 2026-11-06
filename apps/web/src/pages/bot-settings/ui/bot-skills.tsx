import type { Bot, Skill } from "@kriyabot/protocol/hub-socket"
import { Link } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"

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
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        No skills yet.{" "}
        <Link
          to="/settings/skills"
          className="font-medium text-foreground underline underline-offset-4"
        >
          Add one in Settings
        </Link>{" "}
        or ask this bot to draft one.
      </p>
    )
  }

  return (
    <ul className="divide-y rounded-xl border">
      {skills?.map((skill) => (
        <li key={skill.id}>
          <label className="flex cursor-pointer items-start gap-3 p-3">
            <input
              type="checkbox"
              aria-label={`Give ${skill.name} to this bot`}
              className="mt-0.5 size-4 accent-primary"
              checked={skill.global || bot.skillIds.includes(skill.id)}
              disabled={skill.global}
              onChange={(event) => toggle(skill, event.target.checked)}
            />
            <span className="grid min-w-0 gap-0.5">
              <span className="flex items-center gap-2">
                <code className="truncate text-sm font-medium">{skill.name}</code>
                {skill.global ? (
                  <span className="text-xs text-muted-foreground">All bots</span>
                ) : null}
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {skill.description}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}
