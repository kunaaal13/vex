import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { Project } from "@vex/core/projects/schema"
import { cn } from "cn"

import { WorksIn } from "@/entities/project"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { AmbientBackground } from "@/shared/ui/effects/ambient-background"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { ArrowUpRight, MessageSquareText } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"

/** What Vector's empty chat says about it (its role is instructions, not an introduction). */
const VECTOR_INTRO =
  "I set up Vex for you: new bots, routines, skills, rooms and connections. Tell me what you need."

/**
 * A new chat: the bot, what it is for, the projects it works in, and starter prompts to fill
 * the composer with.
 */
export function EmptyState({
  bot,
  projects,
  onPrompt,
}: {
  bot: Bot
  /** The projects whose team includes the bot. */
  projects: readonly Project[]
  onPrompt: (text: string) => void
}) {
  const intro = bot.kind === "vector" ? VECTOR_INTRO : bot.role

  return (
    <div className="relative grid flex-1 place-items-center overflow-hidden p-8">
      <AmbientBackground dotMask="[mask-image:radial-gradient(ellipse_70%_60%_at_50%_45%,#000_25%,transparent_75%)]" />
      <div className="relative grid w-full max-w-lg justify-items-center gap-3 text-center">
        <BotAvatar avatar={bot.avatar} size={80} />
        <h2
          className={cn(
            "leading-tight",
            bot.kind === "vector"
              ? "font-pixel text-2xl font-normal"
              : "font-display text-xl font-medium tracking-[-0.02em]",
          )}
        >
          {bot.name}
        </h2>
        {intro ? (
          <ExpandableText className="text-md text-pretty whitespace-pre-line text-muted-foreground">
            {intro}
          </ExpandableText>
        ) : (
          <p className="text-md text-muted-foreground">
            No role yet.{" "}
            <Link to="/bots/$botId/settings" params={{ botId: bot.id }} className={QUIET_LINK}>
              Give it a role
            </Link>
          </p>
        )}
        <WorksIn projects={projects} className="justify-center" />
        {bot.starterPrompts.length > 0 ? (
          <div className="mt-3 grid w-full gap-2">
            {bot.starterPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onPrompt(prompt)}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left text-md transition-colors hover:border-control-edge hover:bg-hover focus-visible:focus-ring"
              >
                <MessageSquareText
                  className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">{prompt}</span>
                <ArrowUpRight
                  className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Send a message to start.</p>
        )}
      </div>
    </div>
  )
}
