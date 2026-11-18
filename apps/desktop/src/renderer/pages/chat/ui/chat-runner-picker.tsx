import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { botRunsAt, onlyRunsLabel } from "@vex/core/projects/bot-place"
import { chatRunnerFor, chatRunnerId } from "@vex/core/projects/chat-runner"
import { cn } from "cn"
import { useState } from "react"

import { useBotAccount } from "@/shared/api/bot-connection"
import type { BotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useDesktopRunner } from "@/shared/hooks/use-desktop-runner"
import { Button } from "@/shared/ui/button"
import { Command, CommandGroup, CommandItem, CommandList } from "@/shared/ui/command"
import { ChevronDown, Cloud, Laptop, Plus } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

import { type RunnerChoice, runnerChoices, runnerNote } from "../model/runner-choices"
import { useChatRunner } from "../model/use-chat-runner"

/** The look of the row over the composer: quiet text that lights up on hover. */
const PILL = "h-7 max-w-56 min-w-0 shrink-0 gap-1.5 rounded-lg px-2 text-xs font-normal"

/** The value cmdk keys the cloud's row by; runners use their ids. */
const CLOUD_VALUE = "cloud"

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
  const unassigned = !cloud && current === null
  const computerLabel = unassigned ? "Choose a computer" : (here?.name ?? "A removed computer")
  const label = onCloud ? "Cloud" : computerLabel
  const project = projects.data?.find((item) => item.id === thread.project?.projectId)
  const ownName = choices.find((choice) => choice.id === bot.runnerId)?.name ?? null

  // A bot marked "Only run here" keeps its chats at its own place; the rest stay listed, disabled.
  const footer = bot.runsOnly
    ? `${onlyRunsLabel(bot.runnerId, ownName)}. Change it in the bot's settings.`
    : "Fixed once you send the first message."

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
            aria-label={unassigned ? label : `Runs on ${label}; change`}
            title="Where this chat runs; fixed once you send the first message"
            disabled={chatRunner.pending}
            className={cn(PILL, "text-muted-foreground hover:text-foreground")}
          />
        }
      >
        {onCloud ? (
          <Cloud aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <Laptop aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        <span className={cn("min-w-0 truncate", !unassigned && "max-sm:sr-only")}>{label}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-72 p-0">
        <Command>
          <CommandList>
            <CommandGroup heading="Run on">
              {cloud ? (
                <CommandItem
                  value={CLOUD_VALUE}
                  data-checked={current === null}
                  disabled={!botRunsAt(bot, null)}
                  onSelect={() => pick(null)}
                >
                  <Cloud aria-hidden="true" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate">Cloud</span>
                    <span className="truncate text-2xs text-muted-foreground">
                      Your sandbox, no projects
                    </span>
                  </span>
                </CommandItem>
              ) : null}
              {choices.map((choice) => (
                <RunnerItem
                  key={choice.id}
                  choice={choice}
                  checked={choice.id === current}
                  disabled={!botRunsAt(bot, choice.id)}
                  onSelect={() => pick(choice.id)}
                />
              ))}
            </CommandGroup>
            <CommandGroup>
              <CommandItem value="connect a computer" check={false} onSelect={connect}>
                <Plus aria-hidden="true" />
                <span>Connect a computer…</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
          <p className="border-t px-3 py-2 text-2xs text-muted-foreground">{footer}</p>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** One computer in the list: its name, and whether it is this one and online. */
function RunnerItem({
  choice,
  checked,
  disabled,
  onSelect,
}: {
  choice: RunnerChoice
  checked: boolean
  /** The bot only runs elsewhere. */
  disabled: boolean
  onSelect: () => void
}) {
  return (
    <CommandItem
      value={`${choice.name} ${choice.id}`}
      data-checked={checked}
      disabled={disabled}
      onSelect={onSelect}
    >
      <Laptop aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate">{choice.name}</span>
        <span className="flex items-center gap-1.5 truncate text-2xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              choice.online ? "bg-emerald-500" : "bg-muted-foreground/50",
            )}
          />
          {runnerNote(choice)}
        </span>
      </span>
    </CommandItem>
  )
}
