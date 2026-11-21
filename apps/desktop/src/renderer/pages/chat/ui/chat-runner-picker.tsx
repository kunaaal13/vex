import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { chatRunnerFor, chatRunnerId } from "@vex/core/projects/chat-runner"
import { cn } from "cn"
import { lazy, Suspense, useState } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import type { BotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useDesktopRunner } from "@/shared/hooks/use-desktop-runner"
import { Button } from "@/shared/ui/button"
import { ChevronDown, Cloud, Laptop } from "@/shared/ui/icons"
import { pickerPillVariants } from "@/shared/ui/picker-pill"
import { Popover, PopoverTrigger } from "@/shared/ui/popover"
import { StatusDot } from "@/shared/ui/status-chip"

import { type RunnerChoice, runnerChoices } from "../model/runner-choices"
import { useChatRunner } from "../model/use-chat-runner"

/** The look of the row over the composer: the toolbar picker pill. */
const PILL = pickerPillVariants({ size: "toolbar" })

/** The trigger's words, telling an unread computer list and a real removal apart. */
function pickerLabel(
  current: string | null,
  cloud: boolean,
  choice: RunnerChoice | undefined,
  status: "pending" | "error" | "success",
): string {
  if (current === null) return cloud ? "Vex cloud computer" : "Choose a computer"

  if (choice) return choice.name

  if (status === "pending") return "Loading computers…"

  if (status === "error") return "Could not load computers"

  return "A removed computer"
}

const RunnerChoices = lazy(() =>
  import("./chat-runner-choices").then((module) => ({ default: module.RunnerChoices })),
)

/**
 * "Run on", first in the row over a CLI bot's empty chat: the cloud or one of the user's computers,
 * where the bot runs by default. A bot marked "Only run here" leaves the other places disabled.
 * Fixed once the first message is sent; a project that is not on the new computer is let go.
 */
export function ChatRunnerPicker({
  bot,
  thread,
  chats,
  cloud,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  cloud: boolean
}) {
  const { userId } = useBotAccount()
  const navigate = useNavigate()
  const runners = useQuery(hubQueries.runners(userId))
  const projects = useQuery(hubQueries.projects(userId))
  const desktop = useDesktopRunner()
  const chatRunner = useChatRunner(bot.id, thread, chats)
  const [open, setOpen] = useState(false)

  const current = chatRunnerId(thread.runner, bot.runnerId)
  const choices = runnerChoices(runners.data ?? [], desktop.status?.runnerId ?? null)
  const here = choices.find((choice) => choice.id === current)
  const onCloud = cloud && current === null
  const label = pickerLabel(current, cloud, here, runners.status)
  const accessibleLabel = here ? `${label}, ${here.online ? "online" : "offline"}` : label

  const project = projects.data?.find((item) => item.id === thread.project?.projectId)

  function pick(target: string | null) {
    setOpen(false)

    if (target === current) return

    // A project is a folder on one computer: it cannot come along.
    const dropProject = thread.project !== null && project?.runnerId !== target

    chatRunner.set(chatRunnerFor(target, bot.runnerId), dropProject)
  }

  function connect() {
    setOpen(false)
    void navigate({ to: "/settings/runners" })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={accessibleLabel}
            title="Where this chat runs; fixed once you send the first message"
            disabled={chatRunner.pending}
            className={PILL}
          />
        }
      >
        {onCloud ? (
          <Cloud aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <Laptop aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span className={cn("min-w-0 truncate", (onCloud || here) && "max-sm:sr-only")}>
          {label}
        </span>
        {here ? <StatusDot tone={here.online ? "success" : "neutral"} /> : null}
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </PopoverTrigger>
      {open ? (
        <Suspense fallback={null}>
          <RunnerChoices
            bot={bot}
            choices={choices}
            current={current}
            cloud={cloud}
            onPick={pick}
            onConnect={connect}
          />
        </Suspense>
      ) : null}
    </Popover>
  )
}
