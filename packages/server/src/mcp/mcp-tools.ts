import { McpServer } from "@modelcontextprotocol/server"
import type { InboxItem } from "@vex/core/inbox/schema"
import { z } from "zod"

/**
 * Vex as an MCP server: the tools an MCP client (Claude Code, Cursor, …) gets once the user
 * connects it. The Worker injects `VexMcpApi`, bound to the signed-in user's Durable Objects.
 */

/** See bots, rooms, chats and the inbox. The wire name is part of existing OAuth grants. */
export const READ_SCOPE = "kriyabot:read"

/** Message bots and rooms, deny approval cards, run routines, as the user. */
export const ACT_SCOPE = "kriyabot:act"

export const MCP_SCOPES = [READ_SCOPE, ACT_SCOPE] as const

/** What the tools can reach, for one user. */
export interface VexMcpApi {
  listBots(): Promise<{ id: number; name: string; role: string; engine: string }[]>
  listRooms(): Promise<{ id: number; name: string; bots: string[] }[]>
  inbox(): Promise<InboxItem[]>
  listChats(botId: number): Promise<{ id: number; title: string; lastAt: number }[]>
  readChat(botId: number, chatId: number, limit: number): Promise<{ role: string; text: string }[]>
  listRoutines(botId: number): Promise<{ id: number; name: string; paused: boolean }[]>
  /** Sends `text` (queued if the chat is busy) and waits a while for the reply. */
  messageBot(
    botId: number,
    text: string,
    chatId: number | null,
  ): Promise<{ chatId: number; reply: string | null; status: "replied" | "working" | "queued" }>
  /** MCP tools only ever pass `allow: false`; allowing a card stays inside Vex. */
  answerCard(botId: number, cardId: string, allow: boolean): Promise<void>
  runRoutine(botId: number, routineId: number): Promise<{ chatId: number }>
  messageRoom(roomId: number, text: string): Promise<void>
  readRoom(roomId: number, limit: number): Promise<{ name: string; text: string }[]>
}

/** What a tool reports as JSON: a list from the API, or a short note on a message sent. */
type ToolReport =
  | Awaited<
      ReturnType<
        VexMcpApi[
          | "listBots"
          | "listRooms"
          | "inbox"
          | "listChats"
          | "readChat"
          | "listRoutines"
          | "readRoom"]
      >
    >
  | { chat: number; reply: string | null }
  | { chat: number; status: "working" | "queued"; note: string }

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] })
const json = (value: ToolReport) => text(JSON.stringify(value, null, 2))
const failure = (message: string) => ({ ...text(message), isError: true })

/** Finds a bot by id or (case-insensitive) name. */
async function findBot(api: VexMcpApi, bot: string) {
  const bots = await api.listBots()
  const wanted = bot.trim().toLowerCase()

  return bots.find(
    (candidate) => String(candidate.id) === wanted || candidate.name.toLowerCase() === wanted,
  )
}

async function findRoom(api: VexMcpApi, room: string) {
  const rooms = await api.listRooms()
  const wanted = room.trim().toLowerCase()

  return rooms.find(
    (candidate) => String(candidate.id) === wanted || candidate.name.toLowerCase() === wanted,
  )
}

/** The tool result for a bot name that matches none of the user's bots. */
function unknownBot(bot: string) {
  return failure(`No bot called ${bot}. Use list_bots to see them.`)
}

const BotArg = z.string().describe("The bot's name or id, e.g. Scout")

/** The MCP server for one connection: read tools always, act tools when that scope was granted. */
export function buildMcpServer(api: VexMcpApi, scopes: readonly string[]): McpServer {
  const server = new McpServer({ name: "vex", version: "0.1.0" })

  server.registerTool(
    "list_bots",
    { description: "List the user's Vex bots: id, name, engine and what each is for." },
    async () => json(await api.listBots()),
  )

  server.registerTool(
    "list_rooms",
    { description: "List the user's rooms (chats shared by several bots) and who is in each." },
    async () => json(await api.listRooms()),
  )

  server.registerTool(
    "inbox",
    {
      description:
        "What needs the user across their bots (approval cards, usage limits, paused routines), what is running, and replies they have not read.",
    },
    async () => json(await api.inbox()),
  )

  server.registerTool(
    "list_chats",
    {
      description: "List a bot's chats, newest activity first.",
      inputSchema: z.object({ bot: BotArg }),
    },
    async ({ bot }) => {
      const found = await findBot(api, bot)

      return found ? json(await api.listChats(found.id)) : unknownBot(bot)
    },
  )

  server.registerTool(
    "read_chat",
    {
      description: "Read the latest messages of one of a bot's chats.",
      inputSchema: z.object({
        bot: BotArg,
        chat: z.int().describe("The chat id, from list_chats"),
        limit: z.int().min(1).max(100).default(20).describe("How many recent messages"),
      }),
    },
    async ({ bot, chat, limit }) => {
      const found = await findBot(api, bot)

      return found ? json(await api.readChat(found.id, chat, limit)) : unknownBot(bot)
    },
  )

  server.registerTool(
    "read_room",
    {
      description: "Read the latest messages in a room.",
      inputSchema: z.object({
        room: z.string().describe("The room's name or id"),
        limit: z.int().min(1).max(100).default(20),
      }),
    },
    async ({ room, limit }) => {
      const found = await findRoom(api, room)

      return found ? json(await api.readRoom(found.id, limit)) : failure(`No room called ${room}.`)
    },
  )

  server.registerTool(
    "list_routines",
    {
      description: "List a bot's routines (scheduled prompts).",
      inputSchema: z.object({ bot: BotArg }),
    },
    async ({ bot }) => {
      const found = await findBot(api, bot)

      return found ? json(await api.listRoutines(found.id)) : unknownBot(bot)
    },
  )

  if (!scopes.includes(ACT_SCOPE)) return server

  server.registerTool(
    "message_bot",
    {
      description:
        "Send a message to one of the user's bots, as the user, and wait up to about 90 seconds for its reply. Without `chat`, it goes to this connection's own chat with the bot. If the bot is still working, read the reply later with read_chat. The bot still asks the user before changing anything; such asks show up in inbox.",
      inputSchema: z.object({
        bot: BotArg,
        text: z.string().min(1).max(20_000),
        chat: z.int().optional().describe("A chat id from list_chats, to continue that chat"),
      }),
    },
    async ({ bot, text: message, chat }) => {
      const found = await findBot(api, bot)

      if (!found) return unknownBot(bot)

      const result = await api.messageBot(found.id, message, chat ?? null)

      if (result.status === "replied") return json({ chat: result.chatId, reply: result.reply })

      return json({
        chat: result.chatId,
        status: result.status,
        note:
          result.status === "queued"
            ? "The chat was busy; the message is queued and runs next."
            : "Still working. Read the reply later with read_chat.",
      })
    },
  )

  server.registerTool(
    "message_room",
    {
      description:
        "Post a message to a room as the user. Its bots answer in turn (@Name asks one). Read their replies with read_room.",
      inputSchema: z.object({ room: z.string(), text: z.string().min(1).max(20_000) }),
    },
    async ({ room, text: message }) => {
      const found = await findRoom(api, room)

      if (!found) return failure(`No room called ${room}.`)

      await api.messageRoom(found.id, message)

      return text(`Posted to ${found.name}. Read the replies with read_room.`)
    },
  )

  // An outside client may deny a card but never allow one: approving a tool call stays with the
  // user in Vex, so a prompt-injected client cannot approve its own bot's request.
  server.registerTool(
    "deny_card",
    {
      description:
        "Deny a bot's pending approval card, as the user. Find cards with inbox (kind card). Allowing a card is done in Vex itself.",
      inputSchema: z.object({ bot: BotArg, card: z.string().describe("The card id") }),
    },
    async ({ bot, card }) => {
      const found = await findBot(api, bot)

      if (!found) return unknownBot(bot)

      await api.answerCard(found.id, card, false)

      return text("Denied.")
    },
  )

  server.registerTool(
    "run_routine",
    {
      description: "Run one of a bot's routines now.",
      inputSchema: z.object({ bot: BotArg, routine: z.int().describe("The routine id") }),
    },
    async ({ bot, routine }) => {
      const found = await findBot(api, bot)

      if (!found) return unknownBot(bot)

      const { chatId } = await api.runRoutine(found.id, routine)

      return text(`Started. Its reply lands in chat ${chatId}; read it with read_chat.`)
    },
  )

  return server
}
