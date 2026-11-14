import { parseBotAgentName } from "@kriyabot/auth/access"
import { engineById } from "@kriyabot/engines/catalog"
import { bindChatProject, chatProjectOf } from "@kriyabot/projects/chat-project-store"
import { type ProjectTurn, projectTurn } from "@kriyabot/projects/project-turn"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { type ChatProject, SetChatProjectInput } from "@kriyabot/protocol/projects"
import { RunnerEngine } from "@kriyabot/protocol/runner"
import { getAgentByName } from "agents"

import { publishThreads } from "./events"
import { socketError } from "./helpers"
import type { BotHost } from "./host"

/** Project chats: binding a chat to a project, and where its CLI turns work. */

/** The runner a bot's CLI turns run on, or null for the cloud sandbox (or an API engine). */
export function runnerOf(bot: Bot): string | null {
  const profile = engineById(bot.engineId)
  const onRunner = profile?.kind === "cli" && RunnerEngine.safeParse(profile.id).success

  return onRunner ? bot.runnerId : null
}

/** Where a chat's CLI turns work: the bot's folder, its project's folder, or why they cannot. */
export async function chatWorkFolder(
  host: BotHost,
  userId: string,
  threadId: number,
  bot: Bot,
): Promise<ProjectTurn> {
  const binding = chatProjectOf(host.storage, threadId)

  if (!binding) return { kind: "bot" }

  const hub = await getAgentByName(host.env.USER_HUB, userId)
  const project = await hub.projectFor(binding.projectId)

  return projectTurn(binding, project, runnerOf(bot))
}

/**
 * Binds a chat to a project (or back to the bot's folder) before its first message. Only CLI bots
 * on a runner can work in a project, and only one on that runner; archived projects take no new
 * chats.
 */
export async function setChatProject(host: BotHost, input: SetChatProjectInput): Promise<void> {
  const { threadId, projectId, environment } = SetChatProjectInput.parse(input)
  let binding: ChatProject | null = null

  if (projectId !== null) {
    const owner = parseBotAgentName(host.name)

    if (!owner) throw new Error(`Malformed bot name: ${host.name}`)

    const hub = await getAgentByName(host.env.USER_HUB, owner.userId)
    const bot = await hub.getBot(owner.botId)
    const project = await hub.projectFor(projectId)

    if (!bot || !project) throw socketError("not_found", "That project or bot no longer exists")

    if (project.archived) {
      throw socketError("invalid_input", `${project.name} is archived. Unarchive it first.`)
    }

    if (runnerOf(bot) !== project.runnerId) {
      throw socketError(
        "invalid_input",
        `${bot.name} does not run on the computer that holds ${project.name}`,
      )
    }

    if (environment !== "checkout") {
      throw socketError("invalid_input", "New worktrees are not available yet")
    }

    binding = { projectId, environment, worktreePath: null, branch: null }
  }

  const refused = bindChatProject(host.storage, threadId, binding)

  if (refused === "missing") throw socketError("not_found", "No such chat")

  if (refused === "started") {
    throw socketError(
      "busy",
      "A chat's project is set before its first message. Start a new chat to pick another.",
    )
  }

  publishThreads(host)
}
