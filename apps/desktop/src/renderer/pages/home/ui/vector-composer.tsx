// Home's start box: the chat composer, wired to Vector's newest chat.

import { useNavigate } from "@tanstack/react-router"
import { attachmentSupport } from "@vex/attachments/support"
import type { Bot } from "@vex/protocol/hub-socket"
import { useMemo } from "react"

import { PendingFiles, useComposer } from "@/features/attachments"
import { BotModelPicker } from "@/features/model-picker"
import { useBotThread } from "@/shared/api/bot-thread"
import { useBotThreads } from "@/shared/api/bot-threads"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import { recallHistory } from "@/shared/lib/prompt-recall"
import { Composer } from "@/shared/ui/composer"
import { Skeleton } from "@/shared/ui/skeleton"

/** Jobs people often hand a bot: a short chip label and the request it puts in the box. */
const SUGGESTIONS = [
  { label: "Daily Linear summary", prompt: "Summarize my Linear issues every morning" },
  { label: "Watch a website", prompt: "Watch a website and tell me when it changes" },
  { label: "Draft email replies", prompt: "Draft replies to my emails" },
  { label: "Plan my meals", prompt: "Plan my meals for the week and make a shopping list" },
]

/** What the box asks; also its accessible name. */
const PLACEHOLDER = "What should a bot do for you?"

/** The box's height while it loads, so the page does not jump when Vector's chat arrives. */
export function ComposerSkeleton() {
  return <Skeleton className="h-[7.25rem] w-full rounded-(--composer-radius)" />
}

/** Short ideas under the box; a tap puts the full request in it. */
function Suggestions({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <ul aria-label="Suggestions" className="flex flex-wrap justify-center gap-2">
      {SUGGESTIONS.map((idea) => (
        <li key={idea.label}>
          <button
            type="button"
            title={idea.prompt}
            onClick={() => onPick(idea.prompt)}
            className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border/50 px-3 text-md text-muted-foreground transition-colors outline-none hover:border-border hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {idea.label}
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * The composer for one of Vector's chats. Sending works as it does in that chat (text, files, tags,
 * voice), then opens the chat to watch Vector set things up.
 */
function ThreadComposer({
  userId,
  vector,
  threadId,
}: {
  userId: string
  vector: Bot
  threadId: number
}) {
  const navigate = useNavigate()
  const { messages, send, busy } = useBotThread(vector.id, threadId)
  const facts = useModelFacts(vector.engineId, vector.model)
  const tags = useTags({ bot: vector })

  const support = attachmentSupport(vector.engineId, vector.model, facts)

  // Its own draft key, so a half-typed request here never shows up in Vector's chat.
  const composer = useComposer({
    userId,
    key: `home:vector:${threadId}`,
    send,
    accept: support.accept,
  })

  const { files, draft, setDraft } = composer
  const history = useMemo(() => recallHistory(messages), [messages])

  async function submit() {
    const accepted = await composer.submit()

    if (!accepted) return

    await navigate({
      to: "/bots/$botId",
      params: { botId: vector.id },
      search: { thread: threadId },
    })
  }

  return (
    <div className="grid gap-3" {...files.dropProps}>
      <input {...files.inputProps} />
      <Composer
        trailing={<BotModelPicker bot={vector} />}
        value={draft}
        onChange={setDraft}
        onSubmit={() => void submit()}
        label={PLACEHOLDER}
        placeholder={PLACEHOLDER}
        canSend={composer.canSend}
        sendLabel={busy ? "Queue for Vector" : "Ask Vector"}
        attach={{
          onClick: files.openPicker,
          disabled: support.reason !== null,
          tooltip: support.reason ?? support.hint ?? "Attach files",
        }}
        onPaste={files.onPaste}
        onLongPaste={files.addPastedText}
        history={history}
        tags={tags}
        above={files.items.length > 0 || files.error ? <PendingFiles files={files} /> : null}
        className="[&_[contenteditable]]:min-h-13 [&_[contenteditable]]:text-sm"
      />
      {composer.error ? (
        <p className="text-center text-sm text-destructive" role="alert">
          {composer.error}
        </p>
      ) : null}
      {files.dragging ? (
        <p className="text-center text-xs text-muted-foreground">Drop files to attach them</p>
      ) : null}
      <Suggestions onPick={setDraft} />
    </div>
  )
}

/** Home's start box, once Vector and its newest chat have loaded. */
export function VectorComposer({ userId, vector }: { userId: string; vector: Bot }) {
  const chats = useBotThreads(vector.id)

  const thread = chats.threads?.[0] ?? null

  if (!thread) return <ComposerSkeleton />

  return <ThreadComposer userId={userId} vector={vector} threadId={thread.id} />
}
