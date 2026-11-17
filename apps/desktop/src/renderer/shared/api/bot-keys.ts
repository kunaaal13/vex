/** Every bot-level cache resource. */
export type BotResource =
  | "routines"
  | "memoryFiles"
  | "memoryFile"
  | "memoryHistory"
  | "webhooks"
  | "secrets"
  | "permissionAudits"

/** Bot-scoped identities; `bot` is the prefix that removing a deleted bot clears. */
export const botKeys = {
  bot: (userId: string, botId: number) => ["account", userId, "bot", botId] as const,
  changesPatch: (userId: string, botId: number, seq: number | null) =>
    [...botKeys.bot(userId, botId), "changes-patch", seq] as const,
  resource: (userId: string, botId: number, resource: BotResource) =>
    [...botKeys.bot(userId, botId), resource] as const,
}
