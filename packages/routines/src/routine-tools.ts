import type { ToolDef } from "@kriyabot/protocol/tool-catalog"

/**
 * A bot proposes a routine; it is created only when the user allows the card. Runs in the BotAgent
 * (rule key `routines`, so it asks by default).
 */
export const ROUTINE_PROPOSE: ToolDef = {
  name: "routine_propose",
  description:
    "Propose a recurring routine (a prompt you will run on a schedule in its own chat). The user approves it on a card before it exists. Use it when the user asks for something regular, or when a repeat check would clearly help them.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short name, e.g. Morning brief" },
      prompt: { type: "string", description: "What you will do on each run" },
      schedule: {
        description:
          'When it runs: {"kind":"daily","time":"09:00"}, {"kind":"weekdays","time":"09:00"}, {"kind":"weekly","day":1,"time":"09:00"} (0 = Sunday), {"kind":"every","hours":4}, {"kind":"minutes","minutes":15}, {"kind":"monthly","day":1,"time":"09:00"} or {"kind":"once","date":"2026-12-01","time":"09:00"} (runs once, then pauses)',
        type: "object",
      },
      timezone: { type: "string", description: "The user's IANA timezone, e.g. Asia/Kolkata" },
      stopWhen: {
        type: "string",
        description: "Optional: when this becomes true, the routine stops",
      },
    },
    required: ["name", "prompt", "schedule", "timezone"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "routines",
  origin: { kind: "builtin" },
}
