import { snoozePresets } from "@vex/core/chat/inbox-lifecycle"
import type { Commitment } from "@vex/core/protocol/commitments"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useNow } from "@/shared/hooks/use-now"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { AlarmClock } from "@/shared/ui/icons"

import { wakeTime } from "../../model/inbox-actions"

/**
 * Hold one commitment's alerts until a time (the Inbox snooze presets), or wake it. Checks keep
 * running; only its pushes wait, and quiet hours still apply when the snooze ends.
 */
export function CommitmentSnooze({
  item,
  stale,
  onSaved,
}: {
  item: Commitment
  stale: boolean
  onSaved: (item: Commitment) => void
}) {
  const { actions } = useHubActions()

  const snooze = useActionMutation({
    mutationFn: actions.snoozeCommitment,
    onSuccess: onSaved,
    errorMessage: "Could not change the snooze",
  })

  const now = useNow(60_000)
  const snoozed = item.snoozedUntil !== null && item.snoozedUntil > now
  const busy = snooze.isPending || stale

  if (snoozed && item.snoozedUntil !== null) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <AlarmClock className="size-3.5" aria-hidden="true" />
        Alerts snoozed until {wakeTime(item.snoozedUntil)}
        <Button
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => snooze.mutate({ id: item.id, revision: item.revision, until: null })}
        >
          Wake now
        </Button>
      </p>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button size="sm" variant="ghost" className="justify-self-start" disabled={busy} />}
      >
        <AlarmClock aria-hidden="true" /> Snooze alerts
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        {snoozePresets(new Date(now)).map((preset) => (
          <DropdownMenuItem
            key={preset.id}
            onSelect={() =>
              snooze.mutate({ id: item.id, revision: item.revision, until: preset.until })
            }
          >
            {preset.label}
            <DropdownMenuShortcut className="tracking-normal">
              {wakeTime(preset.until)}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
