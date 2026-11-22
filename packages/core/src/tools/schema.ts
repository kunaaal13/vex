import { z } from "zod"

/** What running a tool can do to the world. Drives the default rule and background behaviour. */
export const ToolEffect = z.enum(["read", "write", "destructive"])

export type ToolEffect = z.infer<typeof ToolEffect>

/** Where a tool runs. Built-ins run in the BotAgent; MCP tools run on a server the UserHub holds. */
export const ToolOrigin = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("builtin") }),
  z.object({
    kind: z.literal("mcp"),
    serverId: z.string(),
    toolName: z.string(),
    callRouter: z.literal("executor").optional(),
  }),
])

export type ToolOrigin = z.infer<typeof ToolOrigin>

/** One tool a bot may call this turn: a data row, derived from built-ins and connected MCP servers. */
export const ToolDef = z.object({
  /** The name the model sees: `[a-zA-Z0-9_-]{1,64}`, unique per turn. */
  name: z.string().regex(/^[\w-]{1,64}$/),
  description: z.string(),
  /** JSON Schema for the arguments. */
  inputSchema: z.record(z.string(), z.unknown()),
  effect: ToolEffect,
  /** The rule key: `mcp:<server name>` or a built-in class like `memory`. */
  actionClass: z.string(),
  /** The mode when no rule is saved, if this tool's effect default does not fit (memory writes run). */
  defaultMode: z.enum(["allow", "ask", "block"]).optional(),
  origin: ToolOrigin,
})

export type ToolDef = z.infer<typeof ToolDef>
