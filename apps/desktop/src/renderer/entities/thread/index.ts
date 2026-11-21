/**
 * A bot chat as the app holds it: one thread live (`useBotThread`), a bot's list of threads
 * (`useBotThreads`) and its pinned messages (`useBotPins`). The socket they ride is `shared/api`'s.
 */
export { type BotThread, useBotThread } from "./model/bot-thread"

export { type BotThreads, useBotThreads } from "./model/bot-threads"

export { type BotPins, useBotPins } from "./model/bot-pins"
