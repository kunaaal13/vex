import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { botRunsAt, onlyRunsLabel } from "@vex/core/projects/bot-place"

import { Command, CommandGroup, CommandItem, CommandList } from "@/shared/ui/command"
import { Cloud, Laptop, Plus } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { PopoverContent } from "@/shared/ui/popover"
import { StatusDot } from "@/shared/ui/status-chip"

import { type RunnerChoice, runnerEngineNote, runnerNote } from "../model/runner-choices"

/** The value cmdk keys the cloud's row by; runners use their ids. */
const CLOUD_VALUE = "cloud"

/**
 * The "Run on" list in a CLI bot's empty chat: the cloud or one of the user's computers, with the
 * one this chat uses checked. Loaded when the picker first opens.
 */
export function RunnerChoices({
  bot,
  choices,
  current,
  cloud,
  onPick,
  onConnect,
}: {
  bot: Bot
  choices: readonly RunnerChoice[]
  /** The runner the chat runs on; null is the cloud. */
  current: string | null
  cloud: boolean
  onPick: (target: string | null) => void
  onConnect: () => void
}) {
  const ownName = choices.find((choice) => choice.id === bot.runnerId)?.name ?? null
  const footer = bot.runsOnly ? (
    <>
      {onlyRunsLabel(bot.runnerId, ownName)}.{" "}
      <Link to="/bots/$botId/settings/engine" params={{ botId: bot.id }} className={QUIET_LINK}>
        Change where it runs
      </Link>
    </>
  ) : (
    "Fixed once you send the first message."
  )

  return (
    <PopoverContent side="top" align="start" className="w-72 p-0">
      <Command>
        <CommandList label="Computers">
          <CommandGroup heading="Run on">
            {cloud ? (
              <CommandItem
                value={CLOUD_VALUE}
                data-checked={current === null}
                disabled={!botRunsAt(bot, null)}
                onSelect={() => onPick(null)}
              >
                <Cloud aria-hidden="true" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate">Vex cloud computer</span>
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
                onSelect={() => onPick(choice.id)}
              />
            ))}
          </CommandGroup>
          <CommandGroup>
            <CommandItem value="connect a computer" check={false} onSelect={onConnect}>
              <Plus aria-hidden="true" />
              <span>Connect a computer…</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
        <p className="border-t px-3 py-2 text-2xs text-muted-foreground">{footer}</p>
      </Command>
    </PopoverContent>
  )
}

/** One computer in the list: its name, whether it is this one and online, and the engines it runs. */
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
          <StatusDot tone={choice.online ? "success" : "neutral"} />
          {runnerNote(choice)}
        </span>
        <span className="truncate text-2xs text-muted-foreground">{runnerEngineNote(choice)}</span>
      </span>
    </CommandItem>
  )
}
