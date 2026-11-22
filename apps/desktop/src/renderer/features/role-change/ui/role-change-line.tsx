import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { RoleChange } from "@vex/core/engines/events"
import { useState } from "react"

import { updateCachedBot } from "@/entities/bot"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { ScrollText } from "@/shared/ui/icons"
import { TextDiff } from "@/shared/ui/text-diff"

/** Where the bot's instructions stand against a change: still it, undone, or changed again. */
type RoleState = "current" | "undone" | "moved" | "gone"

/** The bot's role now, measured against the change it is meant to undo. */
function roleState(bot: Bot | undefined, change: RoleChange): RoleState {
  if (!bot) return "gone"

  if (bot.role === change.after) return "current"

  return bot.role === change.before ? "undone" : "moved"
}

/**
 * A quiet line under a call that rewrote a bot's instructions: "Updated its instructions" (or
 * another bot's), with View (the diff) and Undo (the previous text back), while the role is still
 * what the call wrote. `chatBotId` is the bot whose chat this is.
 */
export function RoleChangeLine({ change, chatBotId }: { change: RoleChange; chatBotId: number }) {
  const { userId, actions } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const [viewing, setViewing] = useState(false)

  const bot = bots.data?.find((candidate) => candidate.id === change.botId)
  const state = roleState(bot, change)
  const whose = change.botId === chatBotId ? "its" : `${change.bot}'s`

  const undo = useActionMutation({
    mutationFn: () => actions.updateBot({ botId: change.botId, role: change.before }),
    optimistic: {
      queryKey: hubQueries.bots(userId).queryKey,
      update: (list: Bot[] | undefined) =>
        updateCachedBot(list, change.botId, (item) => ({ ...item, role: change.before })),
    },
    successMessage: "Instructions put back",
    errorMessage: "Could not put the instructions back",
  })

  return (
    <div className="ms-0 flex min-w-0 flex-wrap items-center gap-x-1.5 py-0.5 text-xs text-muted-foreground sm:ms-10">
      <ScrollText className="size-3.5 shrink-0" aria-hidden="true" />
      <span>Updated {whose} instructions</span>
      <Button
        variant="ghost"
        size="chip"
        className="underline underline-offset-3"
        onClick={() => setViewing(true)}
      >
        View
      </Button>
      {state === "current" ? (
        <Button
          variant="ghost"
          size="chip"
          className="underline underline-offset-3"
          disabled={undo.isPending}
          onClick={() => undo.mutate()}
        >
          Undo
        </Button>
      ) : null}
      {state === "undone" ? <span>· Undone</span> : null}
      {state === "moved" ? <span>· Changed again since</span> : null}
      <Dialog open={viewing} onOpenChange={setViewing}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{change.bot}'s instructions</DialogTitle>
            <DialogDescription>What the change removed and added.</DialogDescription>
          </DialogHeader>
          <div className="overflow-hidden rounded-lg border border-border-light">
            <TextDiff
              path="instructions.md"
              oldText={change.before}
              newText={change.after}
              header={false}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
