import { useQuery } from "@tanstack/react-query"
import { engineById } from "@vex/core/engines/catalog"
import { pickOrb } from "@vex/core/protocol/bot-avatars"
import { describeSchedule } from "@vex/core/routines/schedule"
import { parseSkillMd } from "@vex/core/skills/skill-md"
import { planEngine } from "@vex/core/vector/snapshot"
import { VectorInputs } from "@vex/core/vector/tools"
import { cn } from "cn"
import type { ReactNode } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { lineDiff } from "@/shared/lib/line-diff"
import { parseModelName } from "@/shared/lib/parse-model-name"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { ArrowRight, CalendarClock, Loader2, MessageSquareText } from "@/shared/ui/icons"
import { RoomAvatar } from "@/shared/ui/room-avatar"
import { TagPill } from "@/shared/ui/tag"

/** What a Vector card asks, in place of "Wants to use bot create". */
const TITLES = new Map([
  ["bot_create", "Create a bot"],
  ["bot_update", "Change a bot"],
  ["routine_save", "Save a routine"],
  ["routine_control", "Change a routine"],
  ["skill_create", "Save a skill"],
  ["template_install", "Add a bot from the gallery"],
  ["service_connect", "Connect a service"],
  ["room_create", "Create a room"],
  ["room_update", "Change a room"],
  ["bot_delete", "Delete a bot"],
  ["bots_delete", "Delete bots"],
  ["chats_archive", "Archive chats"],
  ["routine_delete", "Delete a routine"],
  ["room_delete", "Delete a room"],
  ["service_disconnect", "Disconnect a service"],
  ["invite_create", "Create an invite link"],
  ["cap_set", "Set a monthly limit"],
  ["person_turn_off", "Turn someone off or on"],
])

/** The card's title for a Vector tool; null for any other tool. */
export function vectorCardTitle(action: string): string | null {
  return TITLES.get(action) ?? null
}

/** Plain-text model label for plan summaries and before/after values. */
function modelLabel(model: string): string {
  const { name, effort } = parseModelName(model)

  return effort ? `${name} (${effort})` : name
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-2xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  )
}

/**
 * Vector's bot_create plan: name, where it runs, role, skills,
 * services, routines and starter prompts. Null when the input is not a bot_create plan.
 */
export function VectorBotPlan({ input, settled }: { input: unknown; settled: boolean }) {
  const { userId } = useHubActions()
  const botList = useQuery(hubQueries.bots(userId))
  const serverList = useQuery(hubQueries.mcpServers(userId))

  const state = { bots: botList.data, mcpServers: serverList.data }
  const parsed = VectorInputs.bot_create.safeParse(input)

  if (!parsed.success) return null

  const plan = parsed.data
  const bots = state.bots ?? []
  const created = settled ? bots.find((bot) => bot.name === plan.name) : undefined
  // Before the bot exists, show the face Vector will pick and a clear pending cue.
  const avatar =
    created?.avatar ??
    pickOrb(
      plan.name,
      plan.role,
      bots.map((bot) => bot.avatar),
    )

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
    <div className="grid gap-3">
      <div className="flex items-center gap-3">
        <BotAvatar avatar={avatar} size={40} />
        <div className="grid min-w-0 gap-0.5">
          <p className="truncate text-md font-medium">{plan.name}</p>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <EngineLogo engine={engine.engineId} className="size-3.5 shrink-0" />
            <span className="truncate">
              {engineName} · {modelLabel(engine.model)}
            </span>
          </p>
          {!settled ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              Creating…
            </p>
          ) : null}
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

/** A bot's face and name as a small inline chip, for the cards that name bots. */
function BotChip({ name, struck = false }: { name: string; struck?: boolean }) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  const bot = bots.data?.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase())

  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary py-0.5 ps-1 pe-2 text-xs">
      {bot ? <BotAvatar avatar={bot.avatar} size={16} /> : null}
      <span className={cn(struck && "text-muted-foreground line-through")}>{name}</span>
    </span>
  )
}

/** "Before → after" for one changed field. */
function Change({ label, before, after }: { label: string; before: ReactNode; after: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground line-through">{before}</span>
        <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-medium">{after}</span>
      </span>
    </div>
  )
}

const DIFF_MARK = { added: "+", removed: "−", same: "" } as const

const DIFF_ROW = {
  added: "bg-success/8 text-foreground",
  removed: "bg-destructive/8 text-foreground/70",
  same: "text-muted-foreground",
} as const

const DIFF_GUTTER = {
  added: "text-success",
  removed: "text-destructive",
  same: "",
} as const

/** A role change as a line diff: removed and added lines on soft tints, marked in a gutter. */
function RoleDiff({ before, after }: { before: string; after: string }) {
  return (
    <div className="max-h-56 overflow-auto overscroll-contain rounded-md border border-border-light text-xs leading-relaxed">
      {lineDiff(before, after).map((line) => (
        <p
          key={line.id}
          className={cn("grid grid-cols-[1.5rem_minmax(0,1fr)] pe-3", DIFF_ROW[line.kind])}
        >
          <span
            aria-hidden="true"
            className={cn("text-center font-mono select-none", DIFF_GUTTER[line.kind])}
          >
            {DIFF_MARK[line.kind]}
          </span>
          <span className="py-0.5 whitespace-pre-wrap">
            <span className="sr-only">{line.kind === "same" ? "" : `${line.kind}: `}</span>
            {line.text || " "}
          </span>
        </p>
      ))}
    </div>
  )
}

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-3">{children}</div>
)

/** An engine's short name ("Codex"), or its id when unknown. */
const engineName = (id: string) => engineById(id)?.label.split(" (")[0] ?? id

/** bot_update: the bot with each changed field as before → after, the role as a diff. */
function BotChangePreview({ input }: { input: unknown }) {
  const { userId } = useHubActions()
  const botList = useQuery(hubQueries.bots(userId))
  const serverList = useQuery(hubQueries.mcpServers(userId))

  const state = { bots: botList.data, mcpServers: serverList.data }
  const parsed = VectorInputs.bot_update.safeParse(input)

  if (!parsed.success) return null

  const patch = parsed.data
  const bot = state.bots?.find((b) => b.name.toLowerCase() === patch.bot.toLowerCase())

  if (!bot) return null

  const servers = state.mcpServers ?? []

  const changed =
    (patch.name !== undefined && patch.name !== bot.name) ||
    (patch.engine !== undefined && patch.engine !== bot.engineId) ||
    (patch.model !== undefined && patch.model !== bot.model) ||
    patch.starterPrompts !== undefined

  return (
    <Frame>
      <div className="flex items-center gap-3">
        <BotAvatar avatar={bot.avatar} size={32} />
        <p className="truncate text-md font-medium">{bot.name}</p>
      </div>
      {changed ? (
        <div className="grid gap-1.5">
          {patch.name && patch.name !== bot.name ? (
            <Change label="Name" before={bot.name} after={patch.name} />
          ) : null}
          {patch.engine && patch.engine !== bot.engineId ? (
            <Change
              label="Runs on"
              before={engineName(bot.engineId)}
              after={engineName(patch.engine)}
            />
          ) : null}
          {patch.model && patch.model !== bot.model ? (
            <Change label="Model" before={modelLabel(bot.model)} after={modelLabel(patch.model)} />
          ) : null}
          {patch.starterPrompts ? (
            <Change
              label="Starter prompts"
              before={bot.starterPrompts.join(" · ") || "none"}
              after={patch.starterPrompts.join(" · ") || "none"}
            />
          ) : null}
        </div>
      ) : null}
      {patch.addSkills.length > 0 || patch.removeSkills.length > 0 ? (
        <Row label="Skills">
          <p className="flex flex-wrap gap-1 text-xs">
            {patch.addSkills.map((name) => (
              <TagPill key={`+${name}`} tag={{ kind: "skill", name }} />
            ))}
            {patch.removeSkills.map((name) => (
              <TagPill
                key={`-${name}`}
                tag={{ kind: "skill", name }}
                className="line-through opacity-60"
              />
            ))}
          </p>
        </Row>
      ) : null}
      {patch.addServices.length > 0 || patch.removeServices.length > 0 ? (
        <Row label="Services">
          <p className="flex flex-wrap gap-1 text-xs">
            {patch.addServices.map((name) => (
              <TagPill
                key={`+${name}`}
                tag={{ kind: "server", name, url: servers.find((s) => s.name === name)?.url }}
              />
            ))}
            {patch.removeServices.map((name) => (
              <TagPill
                key={`-${name}`}
                tag={{ kind: "server", name, url: servers.find((s) => s.name === name)?.url }}
                className="line-through opacity-60"
              />
            ))}
          </p>
        </Row>
      ) : null}
      {patch.role && patch.role !== bot.role ? (
        <Row label="Role">
          <RoleDiff before={bot.role} after={patch.role} />
        </Row>
      ) : null}
    </Frame>
  )
}

/** routine_save: the routine as it will run, on its bot. */
function RoutinePreview({ input }: { input: unknown }) {
  const parsed = VectorInputs.routine_save.safeParse(input)

  if (!parsed.success) return null

  const routine = parsed.data

  return (
    <Frame>
      <div className="flex items-start gap-2 text-xs">
        <CalendarClock
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span className="grid min-w-0 gap-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-md font-medium">{routine.name}</span>
            <span className="text-muted-foreground">on</span>
            <BotChip name={routine.bot} />
          </span>
          <span className="text-muted-foreground">
            {describeSchedule(routine.schedule)} · {routine.paused ? "starts paused" : "starts on"}
          </span>
          <ExpandableText lines={3} className="text-muted-foreground">
            {routine.prompt}
          </ExpandableText>
        </span>
      </div>
    </Frame>
  )
}

/** routine_control: which routine, on which bot, and what happens to it. */
function RoutineControlPreview({ input }: { input: unknown }) {
  const parsed = VectorInputs.routine_control.safeParse(input)

  if (!parsed.success) return null

  const verb = { pause: "Pause", resume: "Resume", run: "Run now" }[parsed.data.action]

  return (
    <Frame>
      <p className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-medium">{verb}</span>
        <span>“{parsed.data.routine}”</span>
        <span className="text-muted-foreground">on</span>
        <BotChip name={parsed.data.bot} />
      </p>
    </Frame>
  )
}

/** room_create / room_update: the room's face, name and members (added and removed). */
function RoomPreview({ action, input }: { action: string; input: unknown }) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const rooms = useQuery(hubQueries.rooms(userId))

  const state = { bots: bots.data, rooms: rooms.data }
  const created = action === "room_create" ? VectorInputs.room_create.safeParse(input) : null
  const updated = action === "room_update" ? VectorInputs.room_update.safeParse(input) : null

  const room = updated?.success
    ? state.rooms?.find((r) => r.name.toLowerCase() === updated.data.room.toLowerCase())
    : undefined

  const before = (room?.botIds ?? []).flatMap((id) => state.bots?.find((b) => b.id === id) ?? [])
  const name = created?.success ? created.data.name : (updated?.data?.name ?? room?.name ?? "")

  const after = created?.success
    ? created.data.bots
    : (updated?.data?.bots ?? before.map((bot) => bot.name))

  const removed = before.filter(
    (bot) => !after.some((n) => n.toLowerCase() === bot.name.toLowerCase()),
  )

  const faces = after.flatMap(
    (n) => state.bots?.find((b) => b.name.toLowerCase() === n.toLowerCase())?.avatar ?? [],
  )

  if (!created?.success && !updated?.success) return null

  return (
    <Frame>
      <div className="flex items-center gap-3">
        <RoomAvatar avatars={faces} size={32} />
        <p className="truncate text-md font-medium">
          {room && name !== room.name ? (
            <>
              <span className="text-muted-foreground line-through">{room.name}</span> → {name}
            </>
          ) : (
            name
          )}
        </p>
      </div>
      <Row label="Bots">
        <p className="flex flex-wrap gap-1.5">
          {after.map((botName) => (
            <BotChip key={botName} name={botName} />
          ))}
          {removed.map((bot) => (
            <BotChip key={bot.id} name={bot.name} struck />
          ))}
        </p>
      </Row>
    </Frame>
  )
}

/** skill_create: the skill's name, description and who gets it. */
function SkillPreview({ input }: { input: unknown }) {
  const parsed = VectorInputs.skill_create.safeParse(input)
  const skill = parsed.success ? parseSkillMd(parsed.data.markdown) : null

  if (!parsed.success || !skill?.ok) return null

  return (
    <Frame>
      <div className="grid gap-1">
        <p className="flex items-center gap-2">
          <TagPill tag={{ kind: "skill", name: skill.skill.name }} />
        </p>
        <p className="text-xs text-muted-foreground">{skill.skill.description}</p>
      </div>
      <Row label="Given to">
        <p className="flex flex-wrap gap-1.5 text-xs">
          {parsed.data.everyBot
            ? "Every bot"
            : parsed.data.bots.map((name) => <BotChip key={name} name={name} />)}
        </p>
      </Row>
      <ExpandableText lines={3} className="text-xs whitespace-pre-line text-muted-foreground">
        {skill.skill.body}
      </ExpandableText>
    </Frame>
  )
}

/** Deletes and archives: everything that goes, listed, in the destructive tone. */
function LossPreview({ action, input }: { action: string; input: unknown }) {
  const items: ReactNode[] = []
  let note = ""

  if (action === "bot_delete") {
    const call = VectorInputs.bot_delete.safeParse(input)

    if (call.success) items.push(<BotChip key="b" name={call.data.bot} />)

    note = "Its chats, memory, routines and files go too. This cannot be undone."
  } else if (action === "bots_delete") {
    const call = VectorInputs.bots_delete.safeParse(input)

    for (const name of call.data?.bots ?? []) items.push(<BotChip key={name} name={name} />)

    note = "Each one's chats, memory, routines and files go too. This cannot be undone."
  } else if (action === "chats_archive") {
    const call = VectorInputs.chats_archive.safeParse(input)

    for (const chat of call.data?.chats ?? []) {
      items.push(
        <span key={chat.id} className="rounded-md bg-secondary px-2 py-0.5 text-xs">
          {chat.title}
        </span>,
      )
    }

    note = call.data ? `From ${call.data.bot}. Archived chats leave the list.` : ""
  } else if (action === "room_delete") {
    const call = VectorInputs.room_delete.safeParse(input)

    if (call.success) {
      items.push(
        <span key="r" className="rounded-md bg-secondary px-2 py-0.5 text-xs">
          {call.data.room}
        </span>,
      )
    }

    note = "Its messages go; its bots and their own chats stay."
  } else if (action === "routine_delete") {
    const call = VectorInputs.routine_delete.safeParse(input)

    if (call.success) {
      items.push(
        <span key="r" className="flex items-center gap-1.5 text-xs">
          “{call.data.routine}” on <BotChip name={call.data.bot} />
        </span>,
      )
    }
  } else if (action === "service_disconnect") {
    const call = VectorInputs.service_disconnect.safeParse(input)

    if (call.success)
      items.push(<TagPill key="s" tag={{ kind: "server", name: call.data.service }} />)

    note = "Every bot that uses it loses its tools."
  }

  if (items.length === 0) return null

  return (
    <div className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
      <p className="flex flex-wrap gap-1.5">{items}</p>
      {note ? <p className="text-xs text-destructive">{note}</p> : null}
    </div>
  )
}

/** Vector actions whose card draws a preview instead of the text summary. */
const PREVIEWED = new Set([
  "bot_create",
  "bot_update",
  "routine_save",
  "routine_control",
  "room_create",
  "room_update",
  "skill_create",
  "bot_delete",
  "bots_delete",
  "chats_archive",
  "room_delete",
  "routine_delete",
  "service_disconnect",
])

/** Whether a card for `action` draws a preview (else it keeps its text summary). */
export const hasVectorPreview = (action: string) => PREVIEWED.has(action)

/** A Vector card's preview for its action; null for actions that keep the text summary. */
export function VectorCardPreview({
  action,
  input,
  settled,
}: {
  action: string
  input: unknown
  settled: boolean
}) {
  switch (action) {
    case "bot_create":
      return <VectorBotPlan input={input} settled={settled} />
    case "bot_update":
      return <BotChangePreview input={input} />
    case "routine_save":
      return <RoutinePreview input={input} />
    case "routine_control":
      return <RoutineControlPreview input={input} />
    case "room_create":
    case "room_update":
      return <RoomPreview action={action} input={input} />
    case "skill_create":
      return <SkillPreview input={input} />
    case "bot_delete":
    case "bots_delete":
    case "chats_archive":
    case "room_delete":
    case "routine_delete":
    case "service_disconnect":
      return <LossPreview action={action} input={input} />
    default:
      return null
  }
}
