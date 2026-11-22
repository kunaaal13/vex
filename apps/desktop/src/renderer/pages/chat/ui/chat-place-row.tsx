import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { chatRunnerFor, chatRunnerId } from "@vex/core/projects/chat-runner"
import type { Project } from "@vex/core/projects/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { lazy, Suspense, useState } from "react"

import { BranchPicker } from "@/features/project-git"
import type { BotThreads } from "@/shared/api/bot-threads"
import { toast } from "@/shared/ui/toast"

import { useChatProject } from "../model/use-chat-project"
import { ChatProjectPicker } from "./chat-project-picker"
import { ChatRunnerPicker } from "./chat-runner-picker"

const AddProjectDialog = lazy(() =>
  import("@/features/add-project").then((module) => ({ default: module.AddProjectDialog })),
)

/**
 * Where a CLI bot's chat works, in the composer's context controls: before the first message, the
 * computer it runs on and its project (with the add-project dialog, whose new project it picks);
 * after, the project and its branch.
 */
export function ChatPlaceRow({
  bot,
  thread,
  chats,
  cloud,
  started,
  busy,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  cloud: boolean
  /** The chat has messages: where it works is fixed. */
  started: boolean
  busy: boolean
}) {
  const chatProject = useChatProject(bot.id, thread, chats)
  const [adding, setAdding] = useState(false)
  /** The dialog stays mounted once asked for, so closing it keeps its animation. */
  const [asked, setAsked] = useState(false)

  const runnerId = chatRunnerId(thread.runner, bot.runnerId)

  async function onAdded(project: Project) {
    // The dialog can add a folder on another computer: the chat moves there to work in it.
    if (project.runnerId !== runnerId) {
      const moved = await chats
        .setRunner({ threadId: thread.id, runner: chatRunnerFor(project.runnerId, bot.runnerId) })
        .then(() => true)
        .catch((cause: unknown) => {
          toast.error("Could not move the chat to that computer", {
            description: errorMessage(cause, "Pick the project again from the list."),
          })

          return false
        })

      if (!moved) return
    }

    chatProject.set(project.id)
  }

  if (started) {
    return thread.project ? (
      <fieldset
        aria-label="Chat context"
        className="m-0 flex min-w-0 flex-wrap items-center gap-0.5 border-0 p-0"
      >
        <BranchPicker botId={bot.id} threadId={thread.id} chat={thread.project} busy={busy} />
      </fieldset>
    ) : null
  }

  return (
    <fieldset
      aria-label="Chat context"
      className="m-0 flex min-w-0 flex-wrap items-center gap-0.5 border-0 p-0"
    >
      <ChatRunnerPicker bot={bot} thread={thread} chats={chats} cloud={cloud} />
      <ChatProjectPicker
        bot={bot}
        thread={thread}
        chats={chats}
        onAddProject={() => {
          setAsked(true)
          setAdding(true)
        }}
      />
      {asked ? (
        <Suspense fallback={null}>
          <AddProjectDialog
            open={adding}
            onOpenChange={setAdding}
            runnerId={runnerId}
            onAdded={(project) => void onAdded(project)}
          />
        </Suspense>
      ) : null}
    </fieldset>
  )
}
