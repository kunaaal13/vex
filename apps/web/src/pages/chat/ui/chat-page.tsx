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
  const { messages, error, send, busy } = useBotThread(user.id, botId, THREAD_ID)
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === botId)
  const [draft, setDraft] = useState("")
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (messages.length > 0) bottom.current?.scrollIntoView({ block: "end" })
  }, [messages])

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
            <BotAvatar avatar={bot.avatar} size={40} activity={activityOf(messages.at(-1))} />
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

      {bot ? <ToolAccess bot={bot} /> : null}

      <section className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground">Say hello to start.</p>
        ) : null}
        {messages.map((message) => (
          <Bubble key={message.firstSeq} message={message} />
        ))}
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
