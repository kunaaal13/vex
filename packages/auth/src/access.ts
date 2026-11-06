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
