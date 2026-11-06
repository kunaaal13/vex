import type { ToolCallView } from "@kriyabot/chat/tool-calls"
import type { TurnView } from "@kriyabot/chat/turns"
import { toolLabel } from "@kriyabot/tools/mcp-catalog"
import { cn } from "cn"
import { Check, ChevronDown, Sparkle, Wrench, X } from "lucide-react"
import { useEffect, useState } from "react"

/** Seconds as "4s" or "1m 12s". */
function duration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))

  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** Ticks once a second while `running`, so the header's elapsed time counts up. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!running) return undefined

    const timer = setInterval(() => setNow(Date.now()), 1000)

    return () => clearInterval(timer)
  }, [running])

  return now
}

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)"

/**
 * One turn's work, as an expandable trace above the reply: a shimmering "Thinking" while the bot
 * works, then "Worked for 12s · 3 tools". Open, it shows the reasoning and each tool call; a call
 * opens to its input and output. Open while working, folded once done, unless the user chose.
 */
export function TurnTrace({ turn, tools }: { turn: TurnView; tools: ToolCallView[] }) {
  const running = turn.status === "running"
  const now = useNow(running)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? running
  const runningTool = tools.find((call) => call.status === "running")
  const elapsed = duration((turn.endAt ?? now) - turn.startAt)
  const toolCount = tools.length === 1 ? "1 tool" : `${tools.length} tools`
  const done = tools.length > 0 ? `Worked for ${elapsed} · ${toolCount}` : `Thought for ${elapsed}`
  const active = runningTool ? `Using ${toolLabel(runningTool.name)}` : "Thinking"

  return (
    <div className="ml-10 flex max-w-xl flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="-mx-1.5 flex w-fit items-center gap-2 rounded-control px-1.5 py-1 transition-colors duration-100 hover:bg-hover-2"
      >
        <Sparkle
          className={cn("size-3.5 shrink-0 fill-current", running ? "text-ink-2" : "text-ink-3")}
          aria-hidden="true"
        />
        <output className="contents">
          {running ? (
            <span
              className="bg-clip-text text-[13px] font-medium whitespace-nowrap text-transparent"
              style={{
                backgroundImage:
                  "linear-gradient(90deg, var(--color-ink-3) 35%, var(--color-ink) 50%, var(--color-ink-3) 65%)",
                backgroundSize: "200% 100%",
                animation: "shimmer-text 1.4s linear infinite",
              }}
            >
              {active} · {elapsed}
            </span>
          ) : (
            <span
              className={cn(
                "text-[13px] font-medium whitespace-nowrap",
                turn.status === "error" ? "text-red" : "text-ink-2",
              )}
              style={{ animation: "fade-in 350ms ease-out both" }}
            >
              {turn.status === "error" ? `Stopped after ${elapsed}` : done}
            </span>
          )}
        </output>
        <ChevronDown
          className="size-3.5 shrink-0 text-ink-3 transition-transform duration-300"
          style={{ transform: open ? "rotate(180deg)" : "none" }}
          aria-hidden="true"
        />
      </button>

      <div
        className="grid transition-[grid-template-rows,opacity] duration-400"
        style={{
          gridTemplateRows: open ? "1fr" : "0fr",
          opacity: open ? 1 : 0,
          transitionTimingFunction: EASE,
        }}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="relative mt-1 ml-[5px] flex flex-col gap-1 border-l border-line py-1 pl-4">
            {turn.reasoning.trim() ? (
              <p
                className="max-h-48 overflow-y-auto pr-2 text-[12.5px] leading-relaxed whitespace-pre-wrap text-ink-2"
                style={{ animation: `fade-up 320ms ${EASE} both` }}
              >
                {turn.reasoning.trim()}
              </p>
            ) : null}
            {tools.map((call) => (
              <ToolRow key={call.callId} call={call} />
            ))}
            {!turn.reasoning.trim() && tools.length === 0 ? (
              <span className="text-[12px] text-ink-3">
                {running ? "Working…" : "No reasoning shared."}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

/** A tool call: its name and arguments in a chip; opens to the full input and output. */
function ToolRow({ call }: { call: ToolCallView }) {
  const [open, setOpen] = useState(false)

  return (
    <div style={{ animation: `fade-up 300ms ${EASE} both` }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="group/row -mx-[3px] flex h-7 w-[calc(100%+6px)] min-w-0 items-center gap-2 rounded-control px-[3px] text-left transition-colors duration-100 hover:bg-hover-2"
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center text-ink-3">
          {call.status === "running" ? (
            <span className="size-3 animate-spin rounded-full border-[1.5px] border-line-strong border-t-ink-2 [animation-duration:700ms]" />
          ) : (
            <>
              <Wrench
                className={cn(
                  "size-3.5 transition-opacity duration-100 group-hover/row:opacity-0",
                  open && "opacity-0",
                )}
                aria-hidden="true"
              />
              <ChevronDown
                className={cn(
                  "absolute size-3.5 transition-[opacity,transform] duration-150 group-hover/row:opacity-100",
                  open ? "opacity-100" : "-rotate-90 opacity-0",
                )}
                aria-hidden="true"
              />
            </>
          )}
        </span>
        <span className="shrink-0 text-[12.5px] font-medium text-ink">{toolLabel(call.name)}</span>
        <span className="inline-flex h-5.5 min-w-0 flex-1 items-center truncate rounded-md bg-field px-1.5 font-mono text-[11.5px] text-ink-2 shadow-hairline">
          {call.input === "{}" ? "no arguments" : call.input}
        </span>
        {call.status === "ok" ? (
          <Check className="size-3.5 shrink-0 text-green" aria-label="done" />
        ) : call.status === "failed" ? (
          <X className="size-3.5 shrink-0 text-red" aria-label="failed" />
        ) : null}
      </button>

      <div
        className="grid transition-[grid-template-rows,opacity] duration-300"
        style={{
          gridTemplateRows: open ? "1fr" : "0fr",
          opacity: open ? 1 : 0,
          transitionTimingFunction: EASE,
        }}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="mt-0.5 mb-1 ml-2 grid gap-1.5 border-l border-line py-0.5 pl-3.5 font-mono text-[11.5px] leading-[1.6]">
            <div className="grid gap-0.5">
              <span className="text-ink-3">input</span>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">
                {call.input}
              </pre>
            </div>
            {call.output ? (
              <div className="grid gap-0.5">
                <span className="text-ink-3">output</span>
                <pre
                  className={cn(
                    "max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]",
                    call.status === "failed" ? "text-red" : "text-ink-2",
                  )}
                >
                  {call.output}
                </pre>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
