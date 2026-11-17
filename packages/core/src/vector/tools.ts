import type { JsonValue } from "@vex/core/protocol/json"
import { RoutineSchedule } from "@vex/core/protocol/routines"
import type { ToolDef } from "@vex/core/protocol/tool-catalog"
import { z } from "zod"

/**
 * Vector's management tools: data rows for the engines, and the zod schemas their calls are parsed
 * with. Reads run on their own; changes wait for the user on a card; deletes always ask.
 */

/** Rule keys: changes and deletes are separate, so "always allow" on a change never covers a delete. */
export const VECTOR_READ = "vector-read"
export const VECTOR_CHANGE = "vector"
export const VECTOR_DELETE = "vector-delete"

/** One argument in a tool's JSON schema, as far as Vector's tools describe them. */
interface ArgumentSchema {
  readonly type: string | readonly string[]
  readonly description?: string
  readonly enum?: readonly string[]
  readonly minimum?: number
  readonly maximum?: number
  readonly items?: ArgumentSchema
  readonly properties?: Readonly<Record<string, ArgumentSchema>>
  readonly required?: readonly string[]
}

const BOT = { type: "string", description: "The bot's name" } as const

const SCHEDULE = {
  type: "object",
  description:
    'When it runs, in the user\'s timezone. kind "daily" or "weekdays" with time "HH:MM"; "weekly" with day (0 = Sunday … 6 = Saturday) and time; "every" with hours (1–24); "minutes" with minutes (5–55); "monthly" with day (1–31; short months use their last day) and time; "once" with date "YYYY-MM-DD" and time (the routine pauses after it).',
  properties: {
    kind: {
      type: "string",
      enum: ["daily", "weekdays", "weekly", "every", "minutes", "monthly", "once"],
    },
    time: { type: "string", description: "HH:MM, 24-hour" },
    day: {
      type: "integer",
      minimum: 0,
      maximum: 31,
      description: "weekly: 0 = Sunday … 6 = Saturday; monthly: 1–31",
    },
    date: { type: "string", description: "once: YYYY-MM-DD" },
    hours: { type: "integer", minimum: 1, maximum: 24 },
    minutes: { type: "integer", minimum: 5, maximum: 55 },
  },
  required: ["kind"],
} as const

const ROUTINE = {
  type: "object",
  properties: {
    name: { type: "string", description: "Short name, e.g. Morning briefing" },
    prompt: { type: "string", description: "What the bot does on each run, as a message to it" },
    schedule: SCHEDULE,
    paused: { type: "boolean", description: "Start paused (default true)" },
  },
  required: ["name", "prompt", "schedule"],
} as const

const NAMES = (description: string) =>
  ({ type: "array", items: { type: "string" }, description }) as const

const tool = (
  name: string,
  description: string,
  properties: Readonly<Record<string, ArgumentSchema>>,
  required: readonly string[],
  effect: ToolDef["effect"],
): ToolDef => ({
  name,
  description,
  inputSchema: { type: "object", properties, required: [...required], additionalProperties: false },
  effect,
  actionClass: { read: VECTOR_READ, write: VECTOR_CHANGE, destructive: VECTOR_DELETE }[effect],
  origin: { kind: "builtin" },
})

/** Every tool Vector has, on top of the built-ins every bot has. */
export const VECTOR_TOOLS: readonly ToolDef[] = [
  tool(
    "setup_overview",
    "Overview of the user's whole setup in full: every bot with its role, engine, model, skills, services, starter prompts and routines (prompts, schedules, paused), plus rooms, the skill library and connected services. Use when the [Setup] note is not enough.",
    {},
    [],
    "read",
  ),
  tool(
    "bot_details",
    "Details of one bot: full role, engine and model, skills, services, starter prompts, and its routines with prompts, schedules and last runs.",
    { bot: BOT },
    ["bot"],
    "read",
  ),
  tool(
    "bot_chat_read",
    "Read a bot's chats: without `chat`, its recent chats; with `chat` (a title), that chat's latest messages. For finding out why something went wrong, or what was said.",
    {
      bot: BOT,
      chat: { type: "string", description: "Chat title, from the list" },
      limit: { type: "integer", minimum: 1, maximum: 40, description: "Messages (default 20)" },
    },
    ["bot"],
    "read",
  ),
  tool(
    "bot_diagnose",
    "Diagnose a bot when something did not happen or went wrong: its routines (paused, schedule, recent runs), recent errors, usage limits, services and runner. Read the report, then name the cause and the fix.",
    { bot: BOT },
    ["bot"],
    "read",
  ),
  tool(
    "chats_find_old",
    "Find chats with nothing new for a while, across every bot or one bot, for tidying up. Room and routine chats are left out. Lists each chat's id, title and last activity.",
    {
      olderThanDays: {
        type: "integer",
        minimum: 7,
        description: "Quiet for at least this many days",
      },
      bot: { type: "string", description: "Only this bot (default every bot)" },
    },
    ["olderThanDays"],
    "read",
  ),
  tool(
    "bot_create",
    "Create a bot with everything it needs in one approval: role, engine and model, skills, services, routines and starter prompts. The user sees the whole plan on one card.",
    {
      name: { type: "string", description: "Short and friendly, at most 40 characters" },
      role: {
        type: "string",
        description: "Second person, four to eight short lines, written by writing-for-agents",
      },
      engine: { type: "string", description: "Engine id from [Setup]; default the usual one" },
      model: { type: "string", description: "Model id; default the engine's default" },
      skills: NAMES("Library skill names to give it"),
      services: NAMES("Connected service names to switch on for it"),
      routines: { type: "array", items: ROUTINE, description: "Scheduled jobs" },
      starterPrompts: NAMES("Up to three example first messages"),
    },
    ["name", "role"],
    "write",
  ),
  tool(
    "bot_update",
    "Change an existing bot: name, role, engine, model, starter prompts, and the skills and services it has. Send only what changes.",
    {
      bot: BOT,
      name: { type: "string" },
      role: { type: "string", description: "The whole new role" },
      engine: { type: "string" },
      model: { type: "string" },
      starterPrompts: NAMES("The whole new list, up to three"),
      addSkills: NAMES("Skill names to give it"),
      removeSkills: NAMES("Skill names to take away"),
      addServices: NAMES("Connected service names to switch on"),
      removeServices: NAMES("Service names to switch off"),
    },
    ["bot"],
    "write",
  ),
  tool(
    "routine_save",
    "Add a routine to a bot, or change the one with this name: what it does (prompt), when (schedule), and whether it starts paused.",
    { bot: BOT, ...ROUTINE.properties },
    ["bot", ...ROUTINE.required],
    "write",
  ),
  tool(
    "routine_control",
    "Pause, resume or run now one of a bot's routines.",
    {
      bot: BOT,
      routine: { type: "string", description: "The routine's name" },
      action: { type: "string", enum: ["pause", "resume", "run"] },
    },
    ["bot", "routine", "action"],
    "write",
  ),
  tool(
    "skill_create",
    "Save a new skill to the library and give it to bots, or to every bot. Draft it with writing-for-agents first.",
    {
      markdown: {
        type: "string",
        description: "The whole SKILL.md: front matter with name and description, then the body",
      },
      bots: NAMES("Bots to give it to"),
      everyBot: { type: "boolean", description: "Give it to every bot (global)" },
    },
    ["markdown"],
    "write",
  ),
  tool(
    "services_list",
    "Services the user can connect, from the vetted directory: name, what it does, whether it signs in or needs a token, and whether it is connected already.",
    {},
    [],
    "read",
  ),
  tool(
    "service_connect",
    "Connect a service from services_list that signs in (not token ones). Returns a sign-in link for the user to open; once they have signed in, switch it on for bots with bot_update.",
    { service: { type: "string", description: "The service's name from services_list" } },
    ["service"],
    "write",
  ),
  tool(
    "templates_list",
    "Ready-made bots in the gallery: name, what it is for, its skills, routines and the services it needs. Check here before building a bot from scratch.",
    {},
    [],
    "read",
  ),
  tool(
    "template_install",
    "Add a gallery bot as is: its role, skills, routines (paused) and starter prompts. Reports the services still to connect.",
    { template: { type: "string", description: "The template's name from templates_list" } },
    ["template"],
    "write",
  ),
  tool(
    "room_create",
    "Create a room: one chat where several bots answer together and hand over with @Name.",
    {
      name: { type: "string", description: "At most 60 characters" },
      bots: NAMES("Bots in the room, at least one"),
    },
    ["name", "bots"],
    "write",
  ),
  tool(
    "room_update",
    "Rename a room, or set which bots are in it (the whole new list).",
    {
      room: { type: "string", description: "The room's name" },
      name: { type: "string" },
      bots: NAMES("The whole new member list"),
    },
    ["room"],
    "write",
  ),
  tool(
    "bot_delete",
    "Delete a bot with its chats, memory, routines and files. Only on the user's explicit request.",
    { bot: BOT },
    ["bot"],
    "destructive",
  ),
  tool(
    "room_delete",
    "Delete a room and its messages; its bots and their own chats stay. Only on the user's explicit request.",
    { room: { type: "string", description: "The room's name" } },
    ["room"],
    "destructive",
  ),
  tool(
    "service_disconnect",
    "Disconnect a service: every bot loses its tools. Only on the user's explicit request.",
    { service: { type: "string", description: "The connected service's name" } },
    ["service"],
    "destructive",
  ),
  tool(
    "chats_archive",
    "Archive chats found with chats_find_old: they leave the chat list. Send every chat to archive with its id and title, so the user sees the full list on one card.",
    {
      bot: BOT,
      chats: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "integer" }, title: { type: "string" } },
          required: ["id", "title"],
        },
      },
    },
    ["bot", "chats"],
    "destructive",
  ),
  tool(
    "bots_delete",
    "Delete several bots at once (for example the ones unused for months), each with its chats, memory, routines and files. The card lists every bot. Only on the user's explicit request.",
    { bots: NAMES("The bots to delete") },
    ["bots"],
    "destructive",
  ),
  tool(
    "routine_delete",
    "Delete one of a bot's routines. Only on the user's explicit request.",
    { bot: BOT, routine: { type: "string", description: "The routine's name" } },
    ["bot", "routine"],
    "destructive",
  ),
]

const PERSON = {
  type: "string",
  description: "The person's email or name, from people_list",
} as const

/**
 * Tools only the owner's or an admin's Vector has: who is on this Vex, invites, monthly caps,
 * and turning someone off.
 */
export const VECTOR_ADMIN_TOOLS: readonly ToolDef[] = [
  tool(
    "people_list",
    "Everyone on this Vex: name, email, role, this month's turns and tokens, their monthly turn cap, and whether they are turned off.",
    {},
    [],
    "read",
  ),
  tool(
    "invite_create",
    "Create a one-time sign-up link for someone new; give it to the user to send. With `email`, only that address can use it.",
    { email: { type: "string", description: "Optional: lock the link to this email" } },
    [],
    "write",
  ),
  tool(
    "cap_set",
    "Set a person's monthly turn cap; null removes it. At the cap their bots answer with a message until the month resets.",
    {
      person: PERSON,
      turnsPerMonth: {
        type: ["integer", "null"],
        minimum: 0,
        description: "Turns a month, or null for no cap",
      },
    },
    ["person", "turnsPerMonth"],
    "write",
  ),
  tool(
    "person_turn_off",
    "Turn a person off (they cannot sign in and their bots stop) or back on. Only on the user's explicit request.",
    { person: PERSON, off: { type: "boolean", description: "true turns them off, false back on" } },
    ["person", "off"],
    "destructive",
  ),
]

const Names = z.array(z.string().trim().min(1)).max(20).default([])

/** A routine as Vector sends it; `paused` defaults to true. */
export const VectorRoutine = z.object({
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(8000),
  schedule: RoutineSchedule,
  paused: z.boolean().default(true),
})

export type VectorRoutine = z.infer<typeof VectorRoutine>

/** Each tool's arguments, parsed before it runs. */
export const VectorInputs = {
  setup_overview: z.object({}),
  bot_details: z.object({ bot: z.string() }),
  bot_chat_read: z.object({
    bot: z.string(),
    chat: z.string().optional(),
    limit: z.int().min(1).max(40).default(20),
  }),
  bot_diagnose: z.object({ bot: z.string() }),
  chats_find_old: z.object({ olderThanDays: z.int().min(7).max(3650), bot: z.string().optional() }),
  bot_create: z.object({
    name: z.string().trim().min(1).max(40),
    role: z.string().trim().min(1).max(2000),
    engine: z.string().optional(),
    model: z.string().optional(),
    skills: Names,
    services: Names,
    routines: z.array(VectorRoutine).max(5).default([]),
    starterPrompts: z.array(z.string().trim().min(1).max(200)).max(3).default([]),
  }),
  bot_update: z.object({
    bot: z.string(),
    name: z.string().trim().min(1).max(40).optional(),
    role: z.string().trim().min(1).max(2000).optional(),
    engine: z.string().optional(),
    model: z.string().optional(),
    starterPrompts: z.array(z.string().trim().min(1).max(200)).max(3).optional(),
    addSkills: Names,
    removeSkills: Names,
    addServices: Names,
    removeServices: Names,
  }),
  routine_save: VectorRoutine.extend({ bot: z.string() }),
  routine_control: z.object({
    bot: z.string(),
    routine: z.string(),
    action: z.enum(["pause", "resume", "run"]),
  }),
  skill_create: z.object({
    markdown: z.string().min(1).max(40_000),
    bots: Names,
    everyBot: z.boolean().default(false),
  }),
  services_list: z.object({}),
  service_connect: z.object({ service: z.string().trim().min(1) }),
  templates_list: z.object({}),
  template_install: z.object({ template: z.string().trim().min(1) }),
  room_create: z.object({
    name: z.string().trim().min(1).max(60),
    bots: z.array(z.string()).min(1).max(8),
  }),
  room_update: z.object({
    room: z.string(),
    name: z.string().trim().min(1).max(60).optional(),
    bots: z.array(z.string()).min(1).max(8).optional(),
  }),
  room_delete: z.object({ room: z.string() }),
  service_disconnect: z.object({ service: z.string() }),
  bot_delete: z.object({ bot: z.string() }),
  people_list: z.object({}),
  invite_create: z.object({ email: z.email().optional() }),
  cap_set: z.object({
    person: z.string().min(1),
    turnsPerMonth: z.int().min(0).max(1_000_000).nullable(),
  }),
  person_turn_off: z.object({ person: z.string().min(1), off: z.boolean() }),
  chats_archive: z.object({
    bot: z.string(),
    chats: z
      .array(z.object({ id: z.int(), title: z.string() }))
      .min(1)
      .max(200),
  }),
  bots_delete: z.object({ bots: z.array(z.string()).min(1).max(50) }),
  routine_delete: z.object({ bot: z.string(), routine: z.string() }),
} as const

/** A Vector tool's name. */
export type VectorToolName = keyof typeof VectorInputs

/** A Vector tool's arguments after its schema parsed them. */
export type VectorInput<Name extends VectorToolName> = z.output<(typeof VectorInputs)[Name]>

/** One schema per tool, typed so a tool's name picks its own parsed arguments. */
type VectorParsers = { [Name in VectorToolName]: z.ZodType<VectorInput<Name>> }

/** Parses a Vector tool's raw arguments with that tool's own schema; throws when they do not fit. */
export function parseVectorInput<Name extends VectorToolName>(
  name: Name,
  input: JsonValue,
): VectorInput<Name> {
  const parsers: VectorParsers = VectorInputs

  return parsers[name].parse(input)
}

/** Whether `name` is one of Vector's tools. */
export const isVectorTool = (name: string): name is VectorToolName => name in VectorInputs
