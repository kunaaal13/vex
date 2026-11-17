import type { ToolDef } from "@vex/core/protocol/tool-catalog"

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
          'When it runs: {"kind":"daily","time":"09:00"}, {"kind":"weekdays","time":"09:00"}, {"kind":"weekly","day":1,"time":"09:00"} (0 = Sunday), {"kind":"every","hours":4}, {"kind":"minutes","minutes":15}, {"kind":"monthly","day":1,"time":"09:00"}, {"kind":"once","date":"2026-12-01","time":"09:00"} (runs once, then pauses) or {"kind":"cron","expression":"30 9 * * 1-5"} (five-field cron, runs at least 5 minutes apart)',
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

/**
 * In a routine's own run: the bot says the run failed (a source it needs is down, the task cannot
 * be done) instead of replying as if it worked. The run is recorded as failed with the reason and
 * counts toward pausing the routine. Rule key `routines-report`, allowed: it only writes the log.
 */
export const ROUTINE_REPORT_FAILURE: ToolDef = {
  name: "routine_report_failure",
  description:
    "Only in a scheduled routine run: report that this run failed and why (a source is down, a page changed, the task cannot be done). The user sees the reason in the routine's runs, and repeated failures pause it. Use it instead of pretending the run worked; then reply in one line.",
  inputSchema: {
    type: "object",
    properties: {
      reason: {
        type: "string",
        minLength: 1,
        maxLength: 300,
        description: "What went wrong, in one line",
      },
    },
    required: ["reason"],
    additionalProperties: false,
  },
  effect: "write",
  actionClass: "routines-report",
  defaultMode: "allow",
  origin: { kind: "builtin" },
}
