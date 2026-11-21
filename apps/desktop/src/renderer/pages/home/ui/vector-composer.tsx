// Home's start box: the chat composer, wired to Vector's newest chat.

import { useNavigate } from "@tanstack/react-router"
import { attachmentSupport } from "@vex/core/attachments/support"
import type { Bot } from "@vex/core/bots/schema"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { PendingFiles, useComposer } from "@/features/attachments"
import { prepareGreetingCapture } from "@/features/contextual-greetings"
import { BotModelPicker } from "@/features/model-picker"
import { useBotThread } from "@/shared/api/bot-thread"
import { useBotThreads } from "@/shared/api/bot-threads"
import { useHubActions } from "@/shared/api/hub"
import { useModelFacts } from "@/shared/api/model-facts"
import { useTags } from "@/shared/api/tags"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useOnChange } from "@/shared/hooks/use-on-change"
import { recallHistory } from "@/shared/lib/prompt-recall"
import { Button } from "@/shared/ui/button"
import { Composer } from "@/shared/ui/composer"

import { vectorThread } from "../model/vector-thread"
import { type HomeDraft, VECTOR_PROMPT } from "./home-composer-draft"

import "./home-composer.css"

/** Jobs people often hand Vector: a short chip label and the request it puts in the box. */
const SUGGESTIONS = [
  { label: "Daily Linear summary", prompt: "Summarize my Linear issues every morning" },
  { label: "Watch a website", prompt: "Watch a website and tell me when it changes" },
  { label: "Draft email replies", prompt: "Draft replies to my emails" },
  { label: "Plan my meals", prompt: "Plan my meals for the week and make a shopping list" },
]

/** Short ideas under the box; a tap puts the full request in it. */
function Suggestions({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <ul aria-label="Ideas for Vector" className="flex flex-wrap justify-center gap-2">
      {SUGGESTIONS.map((idea) => (
        <li key={idea.label}>
          <button
            type="button"
            title={idea.prompt}
            onClick={() => onPick(idea.prompt)}
            className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border bg-app-content px-3 text-md text-muted-foreground transition-colors hover:border-control-edge hover:bg-hover hover:text-foreground focus-visible:focus-ring"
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
  pendingDraft,
}: {
  userId: string
  vector: Bot
  threadId: number
  pendingDraft: HomeDraft
}) {
  const navigate = useNavigate()
  const { actions } = useHubActions()
  const home = useRef<HTMLDivElement>(null)
  const [advanced] = useAdvancedMode()
  const { messages, send, busy, error, retry } = useBotThread(vector.id, threadId, {
    markSeen: false,
  })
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
  const { setReady } = pendingDraft
  const history = useMemo(() => recallHistory(messages), [messages])
  const alertMessage = [error ? "Could not load Vector's chat." : null, composer.error]
    .filter(Boolean)
    .join(" ")

  useLayoutEffect(() => {
    setReady(true)

    return () => setReady(false)
  }, [setReady])

  useLayoutEffect(() => {
    if (pendingDraft.text !== null) {
      const next = draft ? `${draft}\n\n${pendingDraft.text}` : pendingDraft.text

      setDraft(next)
      pendingDraft.write(null)
    }

    if (pendingDraft.takeFocus()) {
      home.current?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus()
    }
  }, [draft, pendingDraft, setDraft])

  useEffect(() => {
    const root = home.current
    const section = root?.closest("section")
    const viewport = root?.closest("main")
    const editor = root?.querySelector<HTMLElement>('[contenteditable="true"]')

    if (!root || !section || !viewport || !editor) return undefined

    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const style = getComputedStyle(section)
        const children = Array.from(section.children)
        const occupied = children.reduce(
          (sum, child) => sum + child.getBoundingClientRect().height,
          0,
        )
        const gaps = Math.max(0, children.length - 1) * (Number.parseFloat(style.rowGap) || 0)
        const padding =
          (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0)
        const available = Math.max(
          36,
          viewport.clientHeight - occupied - gaps - padding + editor.getBoundingClientRect().height,
        )

        root.style.setProperty("--home-editor-space", `${available}px`)
      })
    }
    const sizes = new ResizeObserver(measure)
    const observe = () => {
      sizes.disconnect()
      sizes.observe(viewport)
      sizes.observe(root)

      for (const child of section.children) sizes.observe(child)

      for (const child of root.querySelectorAll('[data-slot="composer-attachments"]'))
        sizes.observe(child)

      measure()
    }
    const changes = new MutationObserver(observe)

    changes.observe(section, { childList: true, subtree: true })
    observe()

    return () => {
      cancelAnimationFrame(frame)
      changes.disconnect()
      sizes.disconnect()
      root.style.removeProperty("--home-editor-space")
    }
  }, [])

  async function submit() {
    const capture = prepareGreetingCapture(userId, draft.trim(), actions.greetingContext)
    const accepted = await composer.submit()

    if (!accepted) return

    void capture()

    await navigate({
      to: "/bots/$botId",
      params: { botId: vector.id },
      search: { thread: threadId },
    })
  }

  return (
    <div ref={home} className="grid gap-4" {...files.dropProps}>
      <div role="alert" className="sr-only">
        {alertMessage}
      </div>
      <input {...files.inputProps} />
      <Composer
        className="home-composer"
        trailing={advanced ? <BotModelPicker bot={vector} /> : null}
        value={draft}
        onChange={setDraft}
        onSubmit={() => void submit()}
        label={VECTOR_PROMPT}
        placeholder={VECTOR_PROMPT}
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
      />
      {composer.error ? (
        <p className="text-center text-md text-destructive">{composer.error}</p>
      ) : null}
      {error ? (
        <div className="grid justify-items-center gap-2 text-center text-md text-destructive">
          <p>Could not load Vector's chat.</p>
          <Button variant="outline" onClick={() => void retry()}>
            Try again
          </Button>
        </div>
      ) : null}
      {files.dragging ? (
        <p className="text-center text-xs text-muted-foreground">Drop files to attach them</p>
      ) : null}
      <Suggestions onPick={setDraft} />
    </div>
  )
}

/** Home's start box, once Vector and its newest chat have loaded. */
export function VectorComposer({
  userId,
  vector,
  pendingDraft,
}: {
  userId: string
  vector: Bot
  pendingDraft: HomeDraft
}) {
  const chats = useBotThreads(vector.id)
  const [selectedId, setSelectedId] = useState<number | null>(
    () => vectorThread(chats.threads ?? [], null)?.id ?? null,
  )
  const create = useActionMutation({
    mutationFn: chats.create,
    errorMessage: "Could not start a chat with Vector",
    onSuccess: async (thread) => {
      setSelectedId(thread.id)
      await chats.retry()
    },
  })

  const thread = chats.threads ? vectorThread(chats.threads, selectedId) : null

  useOnChange(chats.threads, (next) => {
    if (next !== null) setSelectedId((previous) => vectorThread(next, previous)?.id ?? null)
  })

  const chatsAlertMessage =
    chats.threads === null && chats.error ? "Could not load Vector's chats." : ""

  return (
    <>
      <div role="alert" className="sr-only">
        {chatsAlertMessage}
      </div>
      {chats.threads === null && chats.error ? (
        <div className="grid justify-items-center gap-2 text-md text-destructive">
          <p>Could not load Vector's chats.</p>
          <Button variant="outline" onClick={() => void chats.retry()}>
            Try again
          </Button>
        </div>
      ) : chats.threads === null ? null : !thread ? (
        <div className="grid justify-items-center gap-2 text-md text-muted-foreground">
          <Button disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Starting…" : "Start a chat"}
          </Button>
        </div>
      ) : (
        <ThreadComposer
          key={thread.id}
          userId={userId}
          vector={vector}
          threadId={thread.id}
          pendingDraft={pendingDraft}
        />
      )}
    </>
  )
}
