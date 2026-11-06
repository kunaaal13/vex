import type { ChatMessage } from "@kriyabot/chat/messages"
import { Link } from "@tanstack/react-router"
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react"

import { useBotThread } from "@/shared/api/bot-thread"
import { useHub } from "@/shared/api/hub"
import type { SessionUser } from "@/shared/auth/session.functions"
import { Badge } from "@/shared/ui/badge"
import { type BotActivity, BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Textarea } from "@/shared/ui/textarea"

import { EnginePicker } from "./engine-picker"
import { ApprovalCardView, ThinkingBubble, ToolChip } from "./timeline-items"
import { ToolAccess } from "./tool-access"

/** What the bot's face shows, read off the newest message. */
function activityOf(last: ChatMessage | undefined): BotActivity {
  if (last?.role === "user") return "thinking"

  if (last?.status === "streaming") return "speaking"

  return "idle"
}

/** Phase 1 has one thread per bot. */
const THREAD_ID = 1

function Bubble({ message }: { message: ChatMessage }) {
  const mine = message.role === "user"

  return (
    <div className={mine ? "flex justify-end" : "flex justify-start"}>
      <div
        className={
          mine
            ? "max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2 text-primary-foreground"
            : "max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-4 py-2"
        }
      >
        <p className="text-sm whitespace-pre-wrap">
          {message.text}
          {message.status === "streaming" ? <span className="animate-pulse">▍</span> : null}
        </p>
        {message.status === "error" ? (
          <Badge variant="destructive" className="mt-2">
            Reply failed
          </Badge>
        ) : null}
      </div>
    </div>
  )
}

export function ChatPage({ user, botId }: { user: SessionUser; botId: number }) {
  const { messages, cards, toolCalls, reasoning, error, send, answer, busy } = useBotThread(
    user.id,
    botId,
    THREAD_ID,
  )
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === botId)
  const [draft, setDraft] = useState("")
  const bottom = useRef<HTMLDivElement>(null)

  // One timeline in log order: bubbles, tool chips and approval cards.
  const timeline = [
    ...messages.map((message) => ({
      seq: message.firstSeq,
      node: <Bubble key={`m${message.firstSeq}`} message={message} />,
    })),
    ...toolCalls.map((call) => ({
      seq: call.firstSeq,
      node: <ToolChip key={`t${call.callId}`} call={call} />,
    })),
    ...cards.map((card) => ({
      seq: card.openedSeq,
      node: (
        <ApprovalCardView
          key={`c${card.id}`}
          card={card}
          onAnswer={(input) => void answer(input)}
        />
      ),
    })),
  ].toSorted((a, b) => a.seq - b.seq)

  // Working but not writing yet, and not waiting on the user: show the thinking bubble.
  const thinking =
    busy &&
    messages.at(-1)?.status !== "streaming" &&
    !cards.some((card) => card.state === "open") &&
    !toolCalls.some((call) => call.status === "running")

  const items = timeline.length + (thinking ? 1 : 0)
  const lastText = messages.at(-1)?.text

  // Follow the conversation: new items and streaming text both scroll to the end.
  useEffect(() => {
    if (items > 0 || lastText) bottom.current?.scrollIntoView({ block: "end" })
  }, [items, lastText])

  async function submit() {
    const text = draft.trim()

    if (!text || busy) return

    setDraft("")

    await send(text)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    void submit()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()

      void submit()
    }
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b p-3">
        {bot ? (
          <>
            <BotAvatar
              avatar={bot.avatar}
              size={40}
              activity={
                busy && cards.some((card) => card.state === "open")
                  ? "idle"
                  : activityOf(messages.at(-1))
              }
            />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold">{bot.name}</h1>
              <p className="truncate text-xs text-muted-foreground">{bot.role || "No role yet"}</p>
            </div>
            <EnginePicker key={bot.id} bot={bot} />
          </>
        ) : (
          <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">
            This bot no longer exists. Create one
          </Link>
        )}
      </header>

      {bot ? <ToolAccess userId={user.id} bot={bot} /> : null}

      <section className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground">Say hello to start.</p>
        ) : null}
        {timeline.map((item) => item.node)}
        {thinking ? <ThinkingBubble reasoning={reasoning} /> : null}
        <div ref={bottom} />
      </section>

      {error ? <p className="px-4 text-sm text-destructive">{error}</p> : null}

      <form className="flex items-end gap-2 border-t p-4" onSubmit={onSubmit}>
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Message your bot…"
          rows={1}
          className="max-h-40 min-h-10 resize-none"
        />
        <Button type="submit" disabled={busy || !draft.trim()}>
          Send
        </Button>
      </form>
    </main>
  )
}
