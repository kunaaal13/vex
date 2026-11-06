/** A request aimed at one Durable Object instance: `/agents/<agent>/<instance>/...`. */
export interface AgentTarget {
  agent: string
  instance: string
}

/** Parses an agents SDK path. Anything else is not an agent request. */
export function parseAgentPath(pathname: string): AgentTarget | null {
  const [, prefix, agent, instance] = pathname.split("/")

  if (prefix !== "agents" || !agent || !instance) return null

  return { agent, instance: decodeURIComponent(instance) }
}

/** A user reaches only their own hub (`userId`) and their own bots (`userId:botId`). */
export function ownsInstance(userId: string, target: AgentTarget): boolean {
  if (target.agent === "user-hub") return target.instance === userId

  if (target.agent === "bot-agent") return target.instance.startsWith(`${userId}:`)

  return false
}

/** The BotAgent instance name for one user's bot. */
export function botAgentName(userId: string, botId: number): string {
  return `${userId}:${botId}`
}

/** Splits a BotAgent instance name back into its owner and bot id. */
export function parseBotAgentName(name: string): { userId: string; botId: number } | null {
  const separator = name.lastIndexOf(":")
  const botId = Number(name.slice(separator + 1))

  if (separator <= 0 || !Number.isInteger(botId) || botId <= 0) return null

  return { userId: name.slice(0, separator), botId }
}
