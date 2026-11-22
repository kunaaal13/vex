import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { attachmentSupport } from "@vex/core/attachments/support"
import type { Bot } from "@vex/core/bots/schema"
import type { ChangesView } from "@vex/core/chat/changes"
import type { ChatMessage } from "@vex/core/chat/messages"
import { nextPromptPlan, nextPromptText } from "@vex/core/chat/next-prompt"
import type { SkillSuggestion } from "@vex/core/chat/reply-blocks"
import { retryPlan } from "@vex/core/chat/retry"
import type { PinnedMessage, ThreadSummary } from "@vex/core/chat/schema"
import { sideQuestion } from "@vex/core/chat/side-chats"
import { type ToolCallView } from "@vex/core/chat/tool-calls"
import { toolLabel } from "@vex/core/connectors/mcp/catalog"
import { engineById } from "@vex/core/engines/catalog"
import { chatRunnerId } from "@vex/core/projects/chat-runner"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { saveAsSkillPrompt } from "@vex/core/tools/reply-tools"
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"

import { projectsOfBot } from "@/entities/project"
import { useBotPins } from "@/entities/thread"
import { useBotThread } from "@/entities/thread"
import { type BotThreads } from "@/entities/thread"
import { ThinkingBubble } from "@/entities/timeline"
import { useComposer } from "@/features/attachments"
import { ChatOutline } from "@/features/chat-outline"
import { ChangesPanel, type ChangesTarget } from "@/features/code-changes"
import { FindInChat } from "@/features/find-in-chat"
import { GitActions } from "@/features/project-git"
import { hubQueries } from "@/shared/api/hub-queries"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import { canUseCloudCli, type SessionUser } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useDesktopWindowing } from "@/shared/hooks/use-desktop-windowing"
import { useDraftStash } from "@/shared/hooks/use-draft-stash"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import type { SendMessage } from "@/shared/hooks/use-message-draft"
import { useNextPromptSetting } from "@/shared/hooks/use-next-prompt-setting"
import { useShowingChat } from "@/shared/hooks/use-showing-chat"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { recallHistory } from "@/shared/lib/prompt-recall"
import { Button } from "@/shared/ui/button"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import { TagsContext, tagMap } from "@/shared/ui/tag"

import { useCliCommands } from "../api/cli-commands"
import { useNextPrompt } from "../api/next-prompt"
import { ChatHeader } from "./chat-header"
import { ChatLoadFailed, ChatLoading, transcriptState } from "./chat-load-state"
import { chatSlashActions } from "./chat-slash-actions"
import { ComposerDock } from "./composer-dock"
import { EmptyState } from "./empty-state"
import { QuoteSelection } from "./quote-selection"
import { ReplyAnnouncement } from "./reply-announcement"
import type { SideTimeline } from "./side-chat-panel"
import { MESSAGE_ATTRIBUTE, Timeline } from "./timeline-view"
import { useChatRewind } from "./use-chat-rewind"
import { useColdResume } from "./use-cold-resume"
import { useGuestOpinion } from "./use-guest-opinion"
import { usePinJump } from "./use-pin-jump"

/*
 * The side panel, the second-opinion dialog and the revert prompt load with the state that shows
 * them, so none of it is on the chat's first paint.
 */
const SideChatPanel = lazy(() =>
  import("./side-chat-panel").then((module) => ({ default: module.SideChatPanel })),
)

const SecondOpinionDialog = lazy(() =>
  import("./second-opinion-dialog").then((module) => ({ default: module.SecondOpinionDialog })),
)

const RevertFilesDialog = lazy(() =>
  import("./revert-files-dialog").then((module) => ({ default: module.RevertFilesDialog })),
)

/** The bot's newest action, for the header: waiting, the tool it is using, writing or thinking. */
function activityLine({
  waiting,
  messages,
  running,
}: {
  waiting: boolean
  messages: readonly ChatMessage[]
  /** The current turn's running tool call, if any. */
  running: ToolCallView | undefined
}): string {
  if (waiting) return "waiting for you"

  if (running) return `using ${toolLabel(running.name)}…`

  return messages.at(-1)?.status === "streaming" ? "writing…" : "thinking…"
}

/**
 * The docked side chat: a new one waiting for its first question, or an open one. `closing` while
 * it plays its exit, before it unmounts.
 */
type SideOpen = ({ kind: "new" } | { kind: "open"; thread: ThreadSummary }) & { closing?: boolean }

/** A side chat's timeline has no change sets of its own: files change from the main chat. */
const NO_CHANGES: readonly ChangesView[] = []

/** One chat with the bot, live. */
export function Conversation({
  user,
  bot,
  thread,
  chats,
  ask,
  at,
}: {
  user: SessionUser
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  ask?: string | undefined
  at?: number | undefined
}) {
  const botId = bot.id

  const live = useBotThread(botId, thread.id)
  const {
    messages,
    settled,
    streaming,
    cards,
    toolCalls,
    reasoning,
    send,
    answer,
    busy,
    stop,
    plans,
    context,
    turnTimes,
    finishedTimes,
    liveTurnTimes,
    hasEarlier,
    loadingEarlier,
    loadEarlier,
    loadThrough,
    loadNewer,
    history: viewingHistory,
    cancelHistory,
    showLatest,
    outline,
    loadOutline,
    trim,
    toolDetail,
    changes,
    switches,
    changesPatch,
    revertFiles,
    undoRevertFiles,
    notes,
  } = live

  const navigate = useNavigate()
  const facts = useModelFacts(bot.engineId, bot.model)
  const [advanced] = useAdvancedMode()
  const { allowed: windowing } = useDesktopWindowing()
  const [finding, setFinding] = useState(false)
  const [changesTarget, setChangesTarget] = useState<ChangesTarget | null>(null)
  // The docked side chat: `new` until its first question forks this chat.
  const [side, setSide] = useState<SideOpen | null>(null)
  const latestChanges = changes.at(-1)
  const chatChanged = latestChanges?.chatFiles.length ?? 0

  // Stable, so the memoized timeline does not re-render for it.
  const openTurnChanges = useCallback(
    (seq: number, path: string | null) => setChangesTarget({ seq, scope: "turn", path }),
    [],
  )
  const projects = useQuery(hubQueries.projects(user.id))
  // A project chat's breadcrumb starts at its project.
  const chatProject = projects.data?.find((item) => item.id === thread.project?.projectId)
  const cliCommands = useCliCommands(bot)
  const tags = useTags({ bot, commands: cliCommands })
  const pins = useBotPins(botId)

  useShowingChat(botId, thread.id)

  const support = attachmentSupport(bot.engineId, bot.model, facts)
  const cliBot = engineById(bot.engineId)?.kind === "cli"
  const cloud = canUseCloudCli(user)
  const runnerId = chatRunnerId(thread.runner, bot.runnerId)
  const runners = useQuery({
    ...hubQueries.runners(user.id),
    enabled: cliBot && runnerId !== null,
    refetchInterval: false,
  })
  // Only a loaded list proving the pinned id is gone counts: a pending or failed list, an unpinned
  // chat (cloud or this computer) and a runner that is merely offline say nothing about removal.
  const runnerRemoved =
    runnerId !== null && runners.isSuccess && !runners.data.some((runner) => runner.id === runnerId)
  const runnerMissing = cliBot && ((!cloud && runnerId === null) || runnerRemoved)
  const cold = useColdResume(send)
  const { sendDraft: sendMainDraft } = cold
  const { openSide } = chats
  const sideScope = JSON.stringify([user.id, botId, thread.id])
  const openedSide = useRef<{ scope: string; thread: ThreadSummary } | null>(null)

  const sendDraft = useCallback<SendMessage>(
    async (text, attachments, clientId) => {
      openedSide.current = null

      const question = attachments.length === 0 ? sideQuestion(text) : null

      if (question) {
        const opened = await openSide(thread.id, question, clientId)

        openedSide.current = { scope: sideScope, thread: opened }
      } else {
        await sendMainDraft(text, attachments, clientId)
      }
    },
    [openSide, sendMainDraft, sideScope, thread.id],
  )
  const draftComposer = useComposer({
    userId: user.id,
    key: `bot:${botId}:${thread.id}`,
    send: sendDraft,
    accept: support.accept,
  })
  const { files, draft, setDraft } = draftComposer
  const submitDraft = useCallback(async () => {
    const accepted = await draftComposer.submit()

    if (accepted && openedSide.current?.scope === sideScope) {
      setSide({ kind: "open", thread: openedSide.current.thread })
      openedSide.current = null
    }

    return accepted
  }, [draftComposer, sideScope])
  const composer = { ...draftComposer, submit: submitDraft }
  const stash = useDraftStash(user.id, `bot:${botId}:${thread.id}`, draft, setDraft)
  // `settled` holds every sent prompt and keeps its identity while a reply streams.
  const history = useMemo(() => recallHistory(settled), [settled])

  const guest = useGuestOpinion({
    userId: user.id,
    botId,
    threadId: thread.id,
    onStarted: () => setDraft(""),
  })

  const sendText = useActionMutation({
    mutationFn: async (text: string) => send(text),
    errorMessage: "Could not send that message",
  })

  const saveSkill = useActionMutation({
    mutationFn: async (skill: SkillSuggestion) => send(saveAsSkillPrompt(skill.name)),
    errorMessage: "Could not ask the bot to save a skill",
  })

  // A side chat opened from the list brings back from its header, like from the panel.
  const bringBackHere = useActionMutation({
    mutationFn: () => chats.bringBack(thread.id),
    loadingMessage: "Bringing back what the side chat found…",
    successMessage: "Added a note to the chat it came from",
    errorMessage: "Could not bring this side chat back",
  })

  // Stable for the memoized rows: reads the newest messages through a ref, not a closure.
  const latestMessages = useRef(messages)
  const latestCalls = useRef(toolCalls)

  useEffect(() => {
    latestMessages.current = messages
    latestCalls.current = toolCalls
  }, [messages, toolCalls])

  const retryReply = useCallback(
    (failed: ChatMessage) => {
      const plan = retryPlan(failed, latestMessages.current, latestCalls.current)

      if (plan) setDraft(plan.text)
    },
    [setDraft],
  )

  const rewind = useChatRewind({
    userId: user.id,
    botId,
    threadId: thread.id,
    chats,
    messages: latestMessages,
    hasEarlier,
    changes,
    revertFiles,
    undoRevertFiles,
  })
  const { chatDrafts, editHere, branchHere } = rewind

  // "Start fresh": the draft moves to a new chat, ready to send there.
  const startFresh = useActionMutation({
    mutationFn: (text: string) => chatDrafts.startFresh(text),
    onSuccess: (fresh) => {
      setDraft("")
      void navigate({ to: "/bots/$botId", params: { botId }, search: { thread: fresh.id } })
    },
    successMessage: "Your message is in a new chat. Send it when ready",
    errorMessage: "Could not start a new chat",
  })

  const sendMutate = sendText.mutate
  const sendHere = useCallback((text: string) => sendMutate(text), [sendMutate])
  const saveMutate = saveSkill.mutate
  const saveSkillHere = useCallback((skill: SkillSuggestion) => saveMutate(skill), [saveMutate])

  const togglePin = useActionMutation({
    mutationFn: (seq: number) => (pins.pinned.has(seq) ? pins.unpin(seq) : pins.pin(seq)),
    errorMessage: "Could not change the pin",
  })

  const togglePinMutate = togglePin.mutate
  const togglePinHere = useCallback((seq: number) => togglePinMutate(seq), [togglePinMutate])
  const pinnedSeqs = pins.pinned

  // A side chat draws like this one, minus branching and file changes; its retries and skill
  // offers send straight into it, since its composer is its own.
  const sideTimeline = useCallback<SideTimeline>(
    ({ scroller: sideScroller, followingEnd: sideFollowingEnd, ...view }) => (
      <Timeline
        bot={bot}
        {...view}
        transcript={{
          scroller: sideScroller,
          followingEnd: sideFollowingEnd,
          expanded: !windowing || finding,
          reveal: null,
        }}
        onSaveSkill={(skill) => view.onSend(saveAsSkillPrompt(skill.name))}
        onRetry={(failed) => {
          const plan = retryPlan(failed, view.messages, view.toolCalls)

          if (plan) view.onSend(plan.text)
        }}
        changes={NO_CHANGES}
        onOpenChanges={() => undefined}
        pinned={pinnedSeqs}
        onTogglePin={togglePinHere}
      />
    ),
    [bot, finding, pinnedSeqs, togglePinHere, windowing],
  )

  const [revealSeq, setRevealSeq] = useState<number | null>(null)

  const revealTurn = (seq: number) => {
    setRevealSeq(seq)

    return messages.some((message) => message.firstSeq === seq)
  }

  const {
    scroller,
    content,
    atEnd,
    pinned: followingEnd,
    jump,
    release,
  } = useStickToBottom(messages.length > 0)
  const returningToLatest = useRef(false)
  // Older pages arrive as whole turns, so the first message moves whenever earlier ones load.
  const holdScroll = useKeepScrollOnPrepend(scroller, messages[0]?.firstSeq, MESSAGE_ATTRIBUTE)

  useEffect(() => {
    if (viewingHistory || !returningToLatest.current) return

    returningToLatest.current = false
    jump()
  }, [viewingHistory, jump])

  function jumpToLatest() {
    if (!viewingHistory) {
      showLatest()
      jump()

      return
    }

    returningToLatest.current = true
    showLatest()
  }

  const knownTags = useMemo(() => tagMap(tags), [tags])
  // One object per change that matters, so typing in the composer leaves the memoized timeline be.
  const transcript = useMemo(
    () => ({
      scroller,
      followingEnd,
      expanded: !windowing || finding,
      reveal: at ?? revealSeq,
      // Find needs every row; trimming waits until it closes.
      onTrim: finding ? undefined : trim,
    }),
    [scroller, followingEnd, windowing, finding, at, revealSeq, trim],
  )

  // Only the running turn's calls count: a call an interrupted turn left "running" would
  // otherwise pin the header line to it.
  const currentTurn = messages.at(-1)?.turnId
  const runningCall = busy
    ? toolCalls.findLast((call) => call.turnId === currentTurn && call.status === "running")
    : undefined

  // Working but not writing yet, and not waiting on the user: show the thinking bubble.
  const thinking =
    busy &&
    messages.at(-1)?.status !== "streaming" &&
    !cards.some((card) => card.state === "open") &&
    !runningCall

  const waiting = busy && cards.some((card) => card.state === "open")
  const asking = cards.some((card) => card.state === "open" && card.action === ASK_USER.name)
  const activity = activityLine({ waiting, messages, running: runningCall })
  const shown = transcriptState({
    count: messages.length,
    replaying: live.replaying,
    failed: live.replayFailed,
  })

  const [suggestOn] = useNextPromptSetting()
  const promptPlan =
    suggestOn && !viewingHistory
      ? nextPromptPlan({
          times: turnTimes,
          calls: toolCalls,
          waiting: cards.some((card) => card.state === "open"),
          busy,
        })
      : null
  const generated = useNextPrompt(
    botId,
    thread.id,
    promptPlan && !promptPlan.reply ? promptPlan.turnId : null,
  )
  const suggestion = nextPromptText(promptPlan, generated)
  // The list is newest activity first, so this is the side chat the header reopens.
  const latestSide = chats.threads?.find((chat) => chat.side?.parentId === thread.id)
  const canFork = turnTimes.some((time) => time.endedAt !== null)
  const sideThread =
    side?.kind === "open"
      ? (chats.threads?.find((chat) => chat.id === side.thread.id) ?? side.thread)
      : null

  const pinJump = usePinJump({
    at,
    botId,
    threadId: thread.id,
    scroller,
    release,
    messages,
    loading: live.loading,
    loadingEarlier,
    turnOf: live.turnOf,
    outlineComplete: live.outlineComplete,
    loadOutline,
    loadThrough,
    cancelHistory,
  })

  // `?ask=` filled the composer once; drop it from the URL so a reload does not fill it again.
  useEffect(() => {
    if (ask === undefined) return

    if (ask) setDraft(ask)

    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { thread: thread.id },
      replace: true,
    })
  }, [ask, botId, thread.id, navigate, setDraft])

  function showEarlier() {
    holdScroll()
    void loadEarlier()
  }

  function submit() {
    if (runnerMissing || composer.pending) return

    if (viewingHistory) jumpToLatest()

    const question = files.items.length === 0 ? sideQuestion(draft) : null

    // A bare command opens the panel locally. A question uses the composer's normal draft retry.
    if (question === "") {
      setDraft("")
      setSide({ kind: "new" })

      return
    }

    if (question === null && composer.canSend && cold.asks(context, liveTurnTimes, busy)) return

    void composer.submit()
  }

  function freshChat() {
    cold.dismiss()
    startFresh.mutate(draft)
  }

  function openPin(pin: PinnedMessage) {
    void navigate({
      to: "/bots/$botId",
      params: { botId },
      search: { thread: pin.threadId, at: pin.seq },
    })
  }

  async function startChat() {
    const fresh = await chats.create()

    await navigate({ to: "/bots/$botId", params: { botId }, search: { thread: fresh.id } })
  }

  const slashActions = chatSlashActions({
    bot,
    attach: support,
    changesIn: latestChanges ? (chatProject?.name ?? "Home") : null,
    canAskGuest: bot.kind === "bot" && !guest.opinion,
    canFork,
    startChat: () => void startChat(),
    openPicker: files.openPicker,
    reviewChanges: () => {
      if (latestChanges) setChangesTarget({ seq: latestChanges.seq, scope: "chat", path: null })
    },
    askGuest: guest.ask,
    openSideChat: () => setSide({ kind: "new" }),
    openSettings: () => void navigate({ to: "/bots/$botId/settings", params: { botId } }),
  })

  return (
    // Tags (skills, servers) in every message of this chat show as pills.
    <TagsContext value={knownTags}>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" {...files.dropProps}>
          <input {...files.inputProps} />
          <ReplyAnnouncement messages={outline} name={bot.name} turn={liveTurnTimes.at(-1)} />
          {files.dragging ? (
            <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-xl border-2 border-dashed border-brand bg-background text-md font-medium">
              Drop files to attach them
            </div>
          ) : null}
          <div className="@container relative shrink-0">
            <ChatHeader
              bot={bot}
              thread={thread}
              chats={chats}
              project={chatProject}
              busy={busy}
              activity={activity}
              changedFiles={chatChanged}
              onReviewChanges={
                latestChanges
                  ? () => setChangesTarget({ seq: latestChanges.seq, scope: "chat", path: null })
                  : null
              }
              bringingBack={bringBackHere.isPending}
              onBringBack={() => bringBackHere.mutate()}
              reopenSide={side ? undefined : latestSide}
              onOpenSide={(opened) => setSide({ kind: "open", thread: opened })}
              advanced={advanced}
              onOpenPin={openPin}
            />
            <FindInChat className="absolute top-full right-3 z-20 mt-2" onOpenChange={setFinding} />

            {/* Floats over the transcript's faded top edge, inside the chat column, so a failed
              refresh never pushes the conversation down. */}
            {chats.error ? (
              <div className="pointer-events-none absolute inset-x-0 top-full z-10 px-4">
                <div
                  role="alert"
                  className="pointer-events-auto mx-auto flex w-full max-w-(--app-chat-max-width) flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-destructive-edge bg-destructive-tint px-3 py-1.5 text-md text-destructive"
                >
                  <p className="min-w-0 flex-1">
                    Could not refresh the chat list. Showing the last one loaded.
                  </p>
                  <Button variant="outline" size="xs" onClick={() => void chats.retry()}>
                    Try again
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {shown === "empty" ? (
            <EmptyState
              bot={bot}
              projects={projectsOfBot(projects.data ?? [], botId)}
              onPrompt={setDraft}
            />
          ) : null}
          {shown === "loading" ? <ChatLoading /> : null}
          {shown === "failed" ? (
            <ChatLoadFailed message={live.error} onRetry={() => void live.retry()} />
          ) : null}
          {shown === "transcript" ? (
            <div className="@container relative flex min-h-0 flex-1 flex-col">
              <section
                ref={scroller}
                className="relative flex-1 overflow-y-auto mask-[linear-gradient(to_bottom,transparent,black_1.5rem)] [&:has([data-transcript-windowed])]:[overflow-anchor:none]"
                aria-label="Conversation"
              >
                <div
                  ref={content}
                  className="mx-auto grid w-full max-w-(--app-chat-max-width) grid-cols-1 gap-5 py-6 pr-4 pl-12 text-md leading-5 @min-[52rem]:pl-4"
                >
                  {hasEarlier ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-self-center text-muted-foreground"
                      disabled={loadingEarlier}
                      onClick={showEarlier}
                    >
                      {loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}
                    </Button>
                  ) : null}
                  <Timeline
                    bot={bot}
                    threadId={thread.id}
                    busy={busy}
                    messages={messages}
                    settled={settled}
                    streaming={streaming}
                    toolCalls={toolCalls}
                    turnTimes={turnTimes}
                    finishedTimes={finishedTimes}
                    plans={plans}
                    cards={cards}
                    toolDetail={toolDetail}
                    answer={answer}
                    stop={stop}
                    onSend={sendHere}
                    onSaveSkill={saveSkillHere}
                    onRetry={retryReply}
                    onBranch={branchHere}
                    onEdit={editHere}
                    changes={changes}
                    switches={switches}
                    onOpenChanges={openTurnChanges}
                    pinned={pins.pinned}
                    onTogglePin={togglePinHere}
                    notes={notes}
                    transcript={transcript}
                  />
                  {viewingHistory ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="justify-self-center text-muted-foreground"
                      disabled={loadingEarlier}
                      onClick={() => {
                        release()
                        void loadNewer()
                      }}
                    >
                      {loadingEarlier ? "Loading newer messages…" : "Load newer messages"}
                    </Button>
                  ) : null}
                  {!viewingHistory && thinking ? (
                    <ThinkingBubble reasoning={reasoning} status={false} />
                  ) : null}
                </div>
              </section>
              <ChatOutline
                outline={outline}
                shown={messages}
                turnTimes={turnTimes}
                scroller={scroller}
                atEnd={!viewingHistory && atEnd}
                loading={loadingEarlier}
                pinned={pins.pinned}
                onTogglePin={togglePinHere}
                onJump={release}
                onLoadThrough={loadThrough}
                onReveal={revealTurn}
                onOpen={loadOutline}
                revealSeq={revealSeq}
                observeWindow
              />
              <JumpToLatest
                visible={viewingHistory || !atEnd}
                onJump={jumpToLatest}
                className={viewingHistory ? "right-4 left-auto translate-x-0" : undefined}
              />
              <QuoteSelection
                container={scroller}
                onQuote={(text) => {
                  const quote = text
                    .split("\n")
                    .map((line) => `> ${line}`)
                    .join("\n")

                  setDraft(draft ? `${draft}\n\n${quote}\n\n` : `${quote}\n\n`)
                }}
              />
            </div>
          ) : null}

          <ComposerDock
            bot={bot}
            thread={thread}
            chats={chats}
            live={live}
            composer={composer}
            stash={stash}
            support={support}
            cold={cold}
            onFresh={freshChat}
            cliBot={cliBot}
            cloud={cloud}
            advanced={advanced}
            runnerMissing={runnerMissing}
            started={messages.length > 0}
            pinFailed={pinJump.failed}
            onRetryPin={pinJump.retry}
            opinion={guest.opinion}
            onContinueOpinion={guest.continueRound}
            onCloseOpinion={guest.close}
            asking={asking}
            suggestion={suggestion}
            history={history}
            tags={tags}
            actions={slashActions}
            contextWindow={facts?.context ?? null}
            onSubmit={submit}
            onStartChat={() => void startChat()}
          />
        </div>
        {side ? (
          <Suspense fallback={null}>
            <SideChatPanel
              userId={user.id}
              botId={botId}
              parent={thread}
              side={sideThread}
              openSide={(text, requestId) => chats.openSide(thread.id, text, requestId)}
              bringBack={chats.bringBack}
              onOpened={(opened) => setSide({ kind: "open", thread: opened })}
              onClose={() => setSide((current) => current && { ...current, closing: true })}
              closing={side.closing === true}
              onExited={() => setSide(null)}
              timeline={sideTimeline}
            />
          </Suspense>
        ) : null}
        {changesTarget ? (
          <Suspense fallback={null}>
            <ChangesPanel
              botId={botId}
              changes={changes}
              target={changesTarget}
              onTarget={setChangesTarget}
              onClose={() => setChangesTarget(null)}
              load={changesPatch}
              footer={
                thread.project ? (
                  <GitActions botId={botId} threadId={thread.id} chat={thread.project} />
                ) : null
              }
            />
          </Suspense>
        ) : null}
      </div>
      {guest.asking === null ? null : (
        <Suspense fallback={null}>
          <SecondOpinionDialog
            open
            host={bot}
            bots={guest.guests}
            question={guest.asking}
            onStart={guest.start}
            onCancel={guest.cancel}
          />
        </Suspense>
      )}
      {rewind.pending === null ? null : (
        <Suspense fallback={null}>
          <RevertFilesDialog
            rewind={rewind.pending}
            onKeep={rewind.keep}
            onRevert={rewind.revert}
            onCancel={rewind.cancel}
          />
        </Suspense>
      )}
    </TagsContext>
  )
}
