/** The BotAgent's timings, limits and storage keys. */

/** Who the background memory review writes as, in memory history. */
export const REVIEW_AUTHOR = { actor: "system", source: null, restoredFrom: null }

export const INBOX_EVENTS = new Set(["user_msg", "approval", "answer", "done", "error"])

/** Events that change what a running turn shows it is doing (its working item's `activity`). */
export const ACTIVITY_EVENTS = new Set(["tool_start", "tool_end"])

/** Where the user's browser timezone is kept (sent with each message), for routines Vector adds. */
export const TIMEZONE_KEY = "user-timezone"

/** Where the slash commands the bot's CLI last offered are kept (`CliCommands`). */
export const CLI_COMMANDS_KEY = "cli-commands"

/** How many of a thread's newest files a sandbox turn makes sure are in the bot's folder. */
export const SANDBOX_FILES_KEPT = 10

/** Set once Vector's weekly check-in exists, so it is created only once. */
export const CHECK_IN_KEY = "vector-check-in"

/** How long an MCP message waits for the bot's reply before answering "still working". */
export const MCP_WAIT_MS = 90_000

/** How long inbox changes gather before one push to the UserHub. */
export const INBOX_PUSH_MS = 500

/** The fastest the Agent's screen sends frames: 4 a second. */
export const SCREEN_FRAME_MS = 250

/** An unanswered approval card gets a reminder push after this long. */
export const CARD_REMINDER_SECONDS = 4 * 60 * 60

/** Unanswered approval cards close as `expired` (denied) after this long. */
export const CARD_TTL_SECONDS = 24 * 60 * 60

/** How long the user may keep the browser on a handoff card; Browser Run's own cap is 30 minutes. */
export const HANDOFF_SECONDS = 30 * 60

/** How often merged reasoning text is written and sent while a model thinks. */
export const REASONING_FLUSH_MS = 250

/**
 * How often merged reply text is written and sent while a model writes. Short enough that the chat
 * still reads as a stream, long enough that a burst of tiny deltas becomes one log row.
 */
export const TEXT_FLUSH_MS = 100
