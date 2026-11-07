import { engineById } from "@kriyabot/engines/catalog"
import { planEngine } from "@kriyabot/karta/snapshot"
import { KartaInputs } from "@kriyabot/karta/tools"
import { pickAvatar } from "@kriyabot/protocol/bot-avatars"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { CalendarClock, MessageSquareText } from "lucide-react"
import type { ReactNode } from "react"

import { useHub } from "@/shared/api/hub"

import { BotAvatar } from "./bot-avatar"
import { EngineLogo } from "./brand-logo"
import { ExpandableText } from "./expandable-text"
import { TagPill } from "./tag"

/** What a Karta card asks, in place of "Wants to use bot create". */
const TITLES: Record<string, string> = {
  bot_create: "Create a bot",
  bot_update: "Change a bot",
  routine_save: "Save a routine",
  routine_control: "Change a routine",
  skill_create: "Save a skill",
  template_install: "Add a bot from the gallery",
  service_connect: "Connect a service",
  room_create: "Create a room",
  room_update: "Change a room",
  bot_delete: "Delete a bot",
  routine_delete: "Delete a routine",
  room_delete: "Delete a room",
  service_disconnect: "Disconnect a service",
}

/** The card's title for a Karta tool; null for any other tool. */
export function kartaCardTitle(action: string): string | null {
  return TITLES[action] ?? null
}

/** `gpt-6.1-sol[low]` → `gpt-6.1-sol · low`. */
const modelLabel = (model: string) => model.replace(/^(.+)\[([^\]]+)\]$/, "$1 · $2")

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-2xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  )
}

/**
 * Karta's bot_create plan as the bot it will be: face, name, where it runs, role, skills,
 * services, routines and starter prompts. Null when the input is not a bot_create plan.
 */
export function KartaBotPlan({ input, settled }: { input: unknown; settled: boolean }) {
  const { state } = useHub()
  const parsed = KartaInputs.bot_create.safeParse(input)

  if (!parsed.success) return null

  const plan = parsed.data
  const bots = state.bots ?? []
  // Once created, show the bot as it is; before, the face the hub will pick.
  const created = settled ? bots.find((bot) => bot.name === plan.name) : undefined
  const avatar = created?.avatar ?? pickAvatar(bots.map((bot) => bot.avatar))
  const engine = created
    ? { engineId: created.engineId, model: created.model }
    : planEngine(
        bots.filter((bot) => bot.kind === "bot"),
        plan.engine,
        plan.model,
      )
  const engineName = engineById(engine.engineId)?.label.split(" (")[0] ?? engine.engineId
  const servers = state.mcpServers ?? []

  return (
    <div className="grid gap-3 rounded-lg border border-border bg-background/60 p-3">
      <div className="flex items-center gap-3">
        <BotAvatar avatar={avatar} size={40} activity={settled ? "idle" : "thinking"} />
        <div className="grid min-w-0 gap-0.5">
          <p className="truncate text-md font-semibold">{plan.name}</p>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <EngineLogo engine={engine.engineId} className="size-3.5 shrink-0" />
            <span className="truncate">
              {engineName} · {modelLabel(engine.model)}
            </span>
          </p>
        </div>
      </div>

      <ExpandableText lines={3} className="text-xs whitespace-pre-line text-muted-foreground">
        {plan.role}
      </ExpandableText>

      {plan.skills.length > 0 || plan.services.length > 0 ? (
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {plan.skills.length > 0 ? (
            <Row label="Skills">
              <p className="flex flex-wrap gap-1 text-xs">
                {plan.skills.map((name) => (
                  <TagPill key={name} tag={{ kind: "skill", name }} />
                ))}
              </p>
            </Row>
          ) : null}
          {plan.services.length > 0 ? (
            <Row label="Services">
              <p className="flex flex-wrap gap-1 text-xs">
                {plan.services.map((name) => (
                  <TagPill
                    key={name}
                    tag={{
                      kind: "server",
                      name,
                      url: servers.find((server) => server.name === name)?.url,
                    }}
                  />
                ))}
              </p>
            </Row>
          ) : null}
        </div>
      ) : null}

      {plan.routines.length > 0 ? (
        <Row label="Routines">
          <ul className="grid gap-1.5">
            {plan.routines.map((routine) => (
              <li key={routine.name} className="flex items-start gap-2 text-xs">
                <CalendarClock
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="grid min-w-0 gap-0.5">
                  <span>
                    <span className="font-medium">{routine.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {describeSchedule(routine.schedule)} ·{" "}
                      {routine.paused ? "starts paused" : "starts on"}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-muted-foreground">{routine.prompt}</span>
                </span>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}

      {plan.starterPrompts.length > 0 ? (
        <Row label="Try asking">
          <ul className="flex flex-wrap gap-1.5">
            {plan.starterPrompts.map((prompt) => (
              <li
                key={prompt}
                className="flex items-center gap-1.5 rounded-md bg-secondary px-2 py-1 text-xs"
              >
                <MessageSquareText
                  className="size-3 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                {prompt}
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </div>
  )
}
