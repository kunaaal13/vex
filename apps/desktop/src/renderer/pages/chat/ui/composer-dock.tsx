import { Link } from "@tanstack/react-router"
import type { attachmentSupport } from "@vex/core/attachments/support"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import type { SecondOpinion } from "@vex/core/chat/second-opinion-schema"
import { type FormEvent, lazy, Suspense } from "react"

import { type Composer as ComposerState, PendingFiles } from "@/features/attachments"
import type { BotThread } from "@/shared/api/bot-thread"
import { type BotThreads } from "@/shared/api/bot-threads"
import type { DraftStash } from "@/shared/hooks/use-draft-stash"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"
import { QUIET_LINK } from "@/shared/ui/page-header"
import type { SlashAction } from "@/shared/ui/prompt-editor"
import { StashChip } from "@/shared/ui/stash-chip"
import type { Tag } from "@/shared/ui/tag"
import { LASTING_TOAST, toast } from "@/shared/ui/toast"

import { ChatPlaceRow } from "./chat-place-row"
import { ConnectionStrip } from "./connection-strip"
import { QueuePanel } from "./queue-panel"
import type { ColdResume } from "./use-cold-resume"

/* The strips and advanced-mode controls load with the state that shows them. */
const SecondOpinionStrip = lazy(() =>
  import("./second-opinion-strip").then((module) => ({ default: module.SecondOpinionStrip })),
)
const ContextRing = lazy(() =>
  import("./context-ring").then((module) => ({ default: module.ContextRing })),
)
const BotModelPicker = lazy(() =>
  import("@/features/model-picker").then((module) => ({ default: module.BotModelPicker })),
)
const ColdResumeStrip = lazy(() =>
  import("./cold-resume-strip").then((module) => ({ default: module.ColdResumeStrip })),
)
const UsageLimitStrip = lazy(() =>
  import("./usage-limit-strip").then((module) => ({ default: module.UsageLimitStrip })),
)

/**
 * The composer's hint: while a question card waits, a message answers it; while a reply runs,
 * a message queues.
 */
function composerHint(name: string, asking: boolean, busy: boolean): string {
  if (asking) return `Answer ${name}'s question…`

  if (busy) return `Queue a message for ${name}…`

  return `Message ${name}…`
}

/**
 * Everything under the transcript: failures with their retries, where the chat works, the strips
 * that ask before or about a send (cold resume, second opinion, usage limit), the queue and the
 * composer itself.
 */
export function ComposerDock({
  bot,
  thread,
  chats,
  live,
  composer,
  stash,
  support,
  cold,
  onFresh,
  cliBot,
  cloud,
  advanced,
  runnerMissing,
  started,
  pinFailed,
  onRetryPin,
  opinion,
  onContinueOpinion,
  onCloseOpinion,
  asking,
  suggestion,
  history,
  tags,
  actions,
  contextWindow,
  onSubmit,
  onStartChat,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  /** The live thread: its status, failures, queue, limit and stop. */
  live: BotThread
  composer: ComposerState
  stash: DraftStash
  support: ReturnType<typeof attachmentSupport>
  cold: ColdResume
  /** Moves the draft to a new chat ("Start fresh"). */
  onFresh: () => void
  cliBot: boolean
  cloud: boolean
  advanced: boolean
  /** The chat runs on a computer it has none of; nothing sends. */
  runnerMissing: boolean
  /** The chat has messages. */
  started: boolean
  /** The `?at=` bookmark could not be opened. */
  pinFailed: boolean
  onRetryPin: () => void
  opinion: SecondOpinion | null
  onContinueOpinion: () => void
  onCloseOpinion: () => void
  /** A question card waits for the user's answer. */
  asking: boolean
  suggestion: string | null
  history: readonly string[]
  tags: readonly Tag[]
  actions: SlashAction[]
  /** The model's context window, for the advanced-mode ring. */
  contextWindow: number | null
  onSubmit: () => void
  onStartChat: () => void
}) {
  const { error, retry, connection, reconnect, busy, context, limit, queue, stop } = live
  const { files, draft, setDraft } = composer
  const botId = bot.id

  // Removing drops typed text, so the toast offers it back: Undo queues it again.
  async function removeQueued(id: number) {
    const item = queue.items.find((queued) => queued.id === id)

    if (item?.heldBySteer) {
      if (await live.discardHeldSteer(id)) toast("Held message removed")

      return
    }

    const removed = await live.unqueue(id)

    if (!removed || !item) return

    toast("Removed from queue", {
      duration: LASTING_TOAST,
      action: { label: "Undo", onClick: () => void live.send(item.text, item.attachments) },
    })
  }

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit()
  }

  return (
    <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <form
        className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-1.5"
        onSubmit={submitForm}
      >
        {/* An empty chat shows its load error in the column instead (Conversation). */}
        {error && started ? (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-md text-destructive"
            role="alert"
          >
            <p>{error}</p>
            <Button type="button" variant="outline" size="xs" onClick={() => void retry()}>
              Try again
            </Button>
          </div>
        ) : null}
        {pinFailed ? (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-md text-destructive"
            role="alert"
          >
            <p>Could not open this bookmark.</p>
            <Button type="button" variant="outline" size="xs" onClick={onRetryPin}>
              Try again
            </Button>
          </div>
        ) : null}
        {connection === "open" ? null : (
          <ConnectionStrip connection={connection} busy={busy} onRetry={reconnect} />
        )}
        {composer.error ? (
          <p className="text-md text-destructive" role="alert">
            {composer.error}
          </p>
        ) : null}
        {stash.stashed ? <StashChip onRestore={stash.restore} /> : null}
        <div>
          {/* Where the chat works, over the trays that hang off the composer's top edge,
              so the composer's own row keeps to mode, model and send. */}
          {cliBot && (!cloud || advanced || thread.project !== null || thread.runner !== null) ? (
            <ChatPlaceRow
              bot={bot}
              thread={thread}
              chats={chats}
              cloud={cloud}
              started={started}
              busy={busy}
            />
          ) : null}
          {runnerMissing && (started || bot.runsOnly) ? (
            <p className="px-1.5 pb-1.5 text-xs text-muted-foreground">
              This chat needs a computer.{" "}
              {started && thread.runner !== null ? (
                <Button type="button" variant="ghost" size="xs" onClick={onStartChat}>
                  Start a new chat
                </Button>
              ) : (
                <Link to="/bots/$botId/settings/engine" params={{ botId }} className={QUIET_LINK}>
                  Choose a computer in bot settings
                </Link>
              )}
            </p>
          ) : null}
          {cold.ask ? (
            <Suspense fallback={null}>
              <ColdResumeStrip
                contextTokens={cold.ask.contextTokens}
                idleMs={cold.ask.idleMs}
                onResume={() => cold.resume(composer.submit)}
                onCompact={() => void cold.compactFirst(composer.submit)}
                onFresh={onFresh}
                onDismiss={cold.dismiss}
              />
            </Suspense>
          ) : null}
          {opinion ? (
            <Suspense fallback={null}>
              <SecondOpinionStrip
                opinion={opinion}
                hostName={bot.name}
                onContinue={onContinueOpinion}
                onClose={onCloseOpinion}
              />
            </Suspense>
          ) : null}
          {limit ? (
            <Suspense fallback={null}>
              <UsageLimitStrip
                limit={limit}
                onAutoResume={(on) => void live.setLimitResume(on)}
                onDismiss={() => void live.dismissLimit()}
              />
            </Suspense>
          ) : null}
          <QueuePanel
            queue={queue}
            onSteer={(id) => void live.steer(id)}
            onRemove={(id) => void removeQueued(id)}
            onEdit={live.updateQueued}
            onResume={() => void live.resumeQueue()}
          />
          <Composer
            value={draft}
            onChange={setDraft}
            onSubmit={onSubmit}
            label={`Message ${bot.name}`}
            placeholder={composerHint(bot.name, asking, busy)}
            suggestion={suggestion}
            canSend={
              composer.canSend &&
              !runnerMissing &&
              connection !== "ended" &&
              connection !== "disabled"
            }
            attach={{
              onClick: files.openPicker,
              disabled: support.reason !== null,
              tooltip: support.reason ?? support.hint ?? "Attach files",
            }}
            onPaste={files.onPaste}
            onLongPaste={files.addPastedText}
            history={history}
            tags={tags}
            actions={actions}
            above={files.items.length > 0 || files.error ? <PendingFiles files={files} /> : null}
            sendLabel={busy ? "Queue" : "Send"}
            onStop={busy ? () => void stop() : undefined}
            trailing={
              advanced ? (
                <>
                  <Suspense fallback={null}>
                    <ContextRing context={context} windowSize={contextWindow} />
                  </Suspense>
                  <Suspense fallback={null}>
                    <BotModelPicker bot={bot} />
                  </Suspense>
                </>
              ) : null
            }
          />
        </div>
      </form>
    </div>
  )
}
