import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { attachmentSupport } from "@vex/core/attachments/support"
import type { Bot } from "@vex/core/bots/schema"
import { canRevertFrom, type ChangesView } from "@vex/core/chat/changes"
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
import { errorMessage } from "@vex/core/shared/errors"
import { ASK_USER } from "@vex/core/tools/ask-user"
import { saveAsSkillPrompt } from "@vex/core/tools/reply-tools"
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { projectsOfBot } from "@/entities/project"
import { ThinkingBubble } from "@/entities/timeline"
import { useComposer } from "@/features/attachments"
import { ChatOutline } from "@/features/chat-outline"
import { ChangesPanel, type ChangesTarget } from "@/features/code-changes"
import { FindInChat } from "@/features/find-in-chat"
import { GitActions } from "@/features/project-git"
import { useBotPins } from "@/shared/api/bot-pins"
import { type BotThread, useBotThread } from "@/shared/api/bot-thread"
import { type BotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import { canUseCloudCli, type SessionUser } from "@/shared/auth/session"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useDesktopWindowing } from "@/shared/hooks/use-desktop-windowing"
import { useDraftStash } from "@/shared/hooks/use-draft-stash"
import { useKeepScrollOnPrepend } from "@/shared/hooks/use-keep-scroll-on-prepend"
import { useLatest } from "@/shared/hooks/use-latest"
import type { SendMessage } from "@/shared/hooks/use-message-draft"
import { useNextPromptSetting } from "@/shared/hooks/use-next-prompt-setting"
import { useShowingChat } from "@/shared/hooks/use-showing-chat"
import { useStickToBottom } from "@/shared/hooks/use-stick-to-bottom"
import { saveDraft } from "@/shared/lib/drafts"
import { recallHistory } from "@/shared/lib/prompt-recall"
import { Button } from "@/shared/ui/button"
import {
  GitCompare,
  MessageSquarePlus,
  Paperclip,
  Settings,
  SideChat,
  Users,
} from "@/shared/ui/icons"
import { JumpToLatest } from "@/shared/ui/jump-to-latest"
import type { SlashAction } from "@/shared/ui/prompt-editor"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"
import { TagsContext, tagMap } from "@/shared/ui/tag"
import { toast } from "@/shared/ui/toast"

import { useCliCommands } from "../api/cli-commands"
import { useNextPrompt } from "../api/next-prompt"
import { createChatDrafts } from "../model/chat-branching"
import { droppedFrom, revertBeforeRewind, type Rewind } from "../model/chat-rewind"
import { useSecondOpinion } from "../model/second-opinion"
import { ChatHeader } from "./chat-header"
import { ComposerDock } from "./composer-dock"
import { EmptyState } from "./empty-state"
import { QuoteSelection } from "./quote-selection"
import { ReplyAnnouncement } from "./reply-announcement"
import type { SideTimeline } from "./side-chat-panel"
import { MESSAGE_ATTRIBUTE, Timeline } from "./timeline-view"
import { useColdResume } from "./use-cold-resume"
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

/**
 * A chat with no messages on screen. Its history is still loading or failed to load, or it really
 * is empty: only a read that succeeded may show the bot's "send a message to start".
 */
function EmptyChat({
  live,
  empty,
}: {
  live: Pick<BotThread, "loading" | "error" | "retry">
  empty: ReactNode
}) {
  if (live.loading) {
    return (
      <div className="mx-auto w-full max-w-(--app-chat-max-width) flex-1 px-4">
        <LoadingState>Loading this chat…</LoadingState>
      </div>
    )
  }

  if (live.error) {
    return (
      <div className="mx-auto w-full max-w-(--app-chat-max-width) flex-1 px-4">
        <ErrorState message={live.error} onRetry={() => void live.retry()} />
      </div>
    )
  }

  return empty
}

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
  const { available: nativeWindowing, allowed: windowing } = useDesktopWindowing()
  const [finding, setFinding] = useState(false)
  const [changesTarget, setChangesTarget] = useState<ChangesTarget | null>(null)
  // The docked side chat: `new` until its first question forks this chat.
  const [side, setSide] = useState<SideOpen | null>(null)
  // A branch or an edit waiting on "Revert files too?".
  const [rewind, setRewind] = useState<Rewind | null>(null)
  const changeSets = useLatest(changes)
  const latestChanges = changes.at(-1)
  const chatChanged = latestChanges?.chatFiles.length ?? 0

  // Stable, so the memoized timeline does not re-render for it.
  const openTurnChanges = useCallback(
    (seq: number, path: string | null) => setChangesTarget({ seq, scope: "turn", path }),
    [],
  )
  const secondOpinion = useSecondOpinion(botId, thread.id)
  const roster = useQuery(hubQueries.bots(user.id))
  const projects = useQuery(hubQueries.projects(user.id))
  // A project chat's breadcrumb starts at its project.
  const chatProject = projects.data?.find((item) => item.id === thread.project?.projectId)
  // The composer's text when "Second opinion" was picked; null keeps the dialog closed.
  const [askingGuest, setAskingGuest] = useState<string | null>(null)
  const guestBots = (roster.data ?? []).filter((candidate) => candidate.kind === "bot")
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
    runnerId !== null &&
    runners.isSuccess &&
    runners.data?.some((runner) => runner.id === runnerId) === false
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

  const startOpinion = useActionMutation({
    mutationFn: secondOpinion.start,
    onSuccess: () => setDraft(""),
    errorMessage: "Could not start the second opinion",
  })

  const continueOpinion = useActionMutation({
    mutationFn: secondOpinion.continueRound,
    errorMessage: "Could not continue the second opinion",
  })

  const closeOpinion = useActionMutation({
    mutationFn: secondOpinion.close,
    errorMessage: "Could not close the second opinion",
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

  const branchChat = useActionMutation({
    mutationFn: (turnId: number) => chats.branch(thread.id, turnId),
    onSuccess: (branch) =>
      navigate({ to: "/bots/$botId", params: { botId }, search: { thread: branch.id } }),
    successMessage: "Branched into a new chat",
    errorMessage: "Could not branch this chat",
  })

  const chatDrafts = createChatDrafts({
    create: chats.create,
    branch: (throughTurnId) => chats.branch(thread.id, throughTurnId),
    saveDraft: (destinationId, text) => saveDraft(user.id, `bot:${botId}:${destinationId}`, text),
  })
  const editInBranch = useActionMutation({
    mutationFn: (message: ChatMessage) =>
      chatDrafts.edit(message, latestMessages.current[0]?.turnId, hasEarlier),
    onSuccess: (branch) => {
      void navigate({ to: "/bots/$botId", params: { botId }, search: { thread: branch.id } })
    },
    successMessage: "Edit your message in this branch, then send it",
    errorMessage: "Could not branch to edit this message",
  })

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

  const editTurn = editInBranch.mutate
  const branchTurn = branchChat.mutate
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
        transcript={
          nativeWindowing
            ? {
                scroller: sideScroller,
                followingEnd: sideFollowingEnd,
                expanded: !windowing || finding,
                reveal: null,
              }
            : undefined
        }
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
    [bot, finding, nativeWindowing, pinnedSeqs, togglePinHere, windowing],
  )

  const rewindNow = useCallback(
    (next: Rewind) => {
      if (next.kind === "edit") editTurn(next.message)
      else branchTurn(next.turnId)
    },
    [editTurn, branchTurn],
  )

  // A plain toast, not a mutation: Undo still works once the page has moved to the branch.
  const undoRevert = useCallback(() => {
    toast.promise(undoRevertFiles(), {
      loading: "Putting the files back…",
      success: "Files put back as they were",
      error: (cause: unknown) => ({
        message: "Could not undo the revert",
        description: errorMessage(cause, "Try again."),
      }),
    })
  }, [undoRevertFiles])

  // The folder comes back first; a failed revert leaves the chat where it is.
  const revertThenRewind = useActionMutation({
    mutationFn: (next: Rewind) =>
      revertBeforeRewind(next, {
        revertFiles: async (fromTurnId) => {
          await revertFiles(fromTurnId)
        },
        rewind: rewindNow,
      }),
    loadingMessage: "Reverting files…",
    successMessage: "Files reverted",
    successAction: () => ({ label: "Undo", onClick: undoRevert }),
    successDuration: 15_000,
    errorMessage: "Could not revert the files",
  })

  const revertAndRewind = revertThenRewind.mutate

  // Ask about the files only when a dropped turn changed some that can be put back.
  const rewindOrAsk = useCallback(
    (next: Rewind) => {
      const revertable = canRevertFrom(changeSets.current, droppedFrom(next))

      if (revertable) setRewind(next)
      else rewindNow(next)
    },
    [changeSets, rewindNow],
  )

  const editHere = useCallback(
    (message: ChatMessage) => rewindOrAsk({ kind: "edit", message }),
    [rewindOrAsk],
  )
  const branchHere = useCallback(
    (turnId: number) => rewindOrAsk({ kind: "branch", turnId }),
    [rewindOrAsk],
  )
  const [revealSeq, setRevealSeq] = useState<number | null>(null)

  const revealTurn = (seq: number) => {
    if (!nativeWindowing) return false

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

  // What `/` can do in this chat, besides skills and the CLI's commands.
  const slashActions: SlashAction[] = [
    {
      id: "new-chat",
      label: "New chat",
      detail: `Start fresh with ${bot.name}`,
      icon: MessageSquarePlus,
      keywords: "clear reset start",
      run: () => void startChat(),
    },
    ...(support.reason === null
      ? [
          {
            id: "attach",
            label: "Attach files",
            detail: support.hint ?? "Images, PDFs and text",
            icon: Paperclip,
            keywords: "upload file image",
            run: files.openPicker,
          },
        ]
      : []),
    ...(latestChanges
      ? [
          {
            id: "changes",
            label: "Review changes",
            detail: `What this chat changed in ${chatProject?.name ?? "Home"}`,
            icon: GitCompare,
            keywords: "diff files",
            run: () => setChangesTarget({ seq: latestChanges.seq, scope: "chat", path: null }),
          },
        ]
      : []),
    ...(bot.kind === "bot" && !secondOpinion.opinion
      ? [
          {
            id: "second-opinion",
            label: "Second opinion",
            detail: "Bring in another bot or model as a read-only guest",
            icon: Users,
            keywords: "review guest compare consult",
            // What is typed so far is the question; the slash command itself is already gone.
            run: () => setAskingGuest(draft),
          },
        ]
      : []),
    ...(canFork
      ? [
          {
            id: "side-chat",
            label: "Side chat",
            detail: "Ask on the side while this chat keeps going · /btw",
            icon: SideChat,
            keywords: "btw aside fork question",
            run: () => setSide({ kind: "new" }),
          },
        ]
      : []),
    {
      id: "settings",
      label: "Bot settings",
      detail: "Engine, permissions, skills and memory",
      icon: Settings,
      keywords: "configure",
      run: () => void navigate({ to: "/bots/$botId/settings", params: { botId } }),
    },
  ]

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
          <FindInChat
            className="absolute top-[calc(var(--app-header-height)+0.5rem)] right-3 z-20"
            onOpenChange={setFinding}
          />

          {/* Floats over the transcript's faded top edge, inside the chat column, so a failed
              refresh never pushes the conversation down. */}
          {chats.error ? (
            <div className="pointer-events-none absolute inset-x-0 top-(--app-header-height) z-10 px-4">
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

          {messages.length === 0 ? (
            <EmptyChat
              live={live}
              empty={
                <EmptyState
                  bot={bot}
                  projects={projectsOfBot(projects.data ?? [], botId)}
                  onPrompt={setDraft}
                />
              }
            />
          ) : (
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
                    transcript={
                      nativeWindowing
                        ? {
                            scroller,
                            followingEnd,
                            expanded: !windowing || finding,
                            reveal: at ?? revealSeq,
                            onTrim: trim,
                          }
                        : undefined
                    }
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
                observeWindow={nativeWindowing}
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
          )}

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
            opinion={secondOpinion.opinion}
            onContinueOpinion={() => continueOpinion.mutate()}
            onCloseOpinion={() => closeOpinion.mutate()}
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
      {askingGuest === null ? null : (
        <Suspense fallback={null}>
          <SecondOpinionDialog
            open
            host={bot}
            bots={guestBots}
            question={askingGuest}
            onStart={(request) => {
              setAskingGuest(null)
              startOpinion.mutate(request)
            }}
            onCancel={() => setAskingGuest(null)}
          />
        </Suspense>
      )}
      {rewind === null ? null : (
        <Suspense fallback={null}>
          <RevertFilesDialog
            rewind={rewind}
            onKeep={(next) => {
              setRewind(null)
              rewindNow(next)
            }}
            onRevert={(next) => {
              setRewind(null)
              revertAndRewind(next)
            }}
            onCancel={() => setRewind(null)}
          />
        </Suspense>
      )}
    </TagsContext>
  )
}
