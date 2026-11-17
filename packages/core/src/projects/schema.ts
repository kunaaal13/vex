import { z } from "zod"

import { ThreadId } from "../chat/ids"

/**
 * Projects: a real folder (often a git repository) on one of the user's runners that CLI bots work
 * in, instead of the bot's own folder. The roster lives in the UserHub; each chat that works in a
 * project records it on its BotAgent thread.
 */

export const ProjectId = z.int().positive()

export type ProjectId = z.infer<typeof ProjectId>

/** An absolute folder path on a runner machine, as the user picked it. */
export const ProjectPath = z
  .string()
  .min(1)
  .max(1024)
  .refine((path) => path.startsWith("/"), "A project folder is an absolute path")

/** A project as the browser sees it. */
export const Project = z.object({
  id: ProjectId,
  name: z.string(),
  /** The runner whose machine holds the folder. */
  runnerId: z.string(),
  path: ProjectPath,
  /** The branch checked out when the project was added; null when the folder is not a git repo. */
  defaultBranch: z.string().nullable(),
  /** Run in a new worktree before its first turn (`npm install`, …); null: nothing. */
  setupCommand: z.string().nullable(),
  /** What a worktree chat's branch starts with (`vex/`; a project made before the rename keeps its stored one). */
  branchPrefix: z.string().default("vex/"),
  /** The project's team: the bots that work here. A bot joins when one of its chats binds here. */
  botIds: z.array(z.int().positive()).default([]),
  pinned: z.boolean(),
  archived: z.boolean(),
  createdAt: z.int(),
})

export type Project = z.infer<typeof Project>

/** A project's settings: its worktrees' setup command and branch prefix. */
export const ProjectSettingsInput = z.object({
  projectId: ProjectId,
  /** Empty or null: no setup command. */
  setupCommand: z.string().trim().max(2000).nullable(),
  branchPrefix: z.string().trim().max(40),
})

export type ProjectSettingsInput = z.infer<typeof ProjectSettingsInput>

/** Adds a bot to a project's team, or takes it off (`member: false`). */
export const ProjectTeamInput = z.object({
  projectId: ProjectId,
  botId: z.int().positive(),
  member: z.boolean(),
})

export type ProjectTeamInput = z.infer<typeof ProjectTeamInput>

const ProjectName = z.string().trim().min(1).max(60)

/** Adds a folder on a runner as a project; the hub checks it there and detects git. */
export const CreateProjectInput = z.object({
  runnerId: z.string().min(1),
  path: ProjectPath,
  /** Defaults to the folder's name. */
  name: ProjectName.optional(),
})

export type CreateProjectInput = z.infer<typeof CreateProjectInput>

/** Rename, pin or archive a project; fields left out stay as they are. */
export const UpdateProjectInput = z.object({
  projectId: ProjectId,
  name: ProjectName.optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
})

export type UpdateProjectInput = z.infer<typeof UpdateProjectInput>

export const ProjectIdInput = z.object({ projectId: ProjectId })

export type ProjectIdInput = z.infer<typeof ProjectIdInput>

/**
 * Where a project chat works: `checkout` is the project folder itself; `worktree` is a git
 * worktree of its own on a new branch, made before the chat's first turn.
 */
export const ChatEnvironment = z.enum(["checkout", "worktree"])

export type ChatEnvironment = z.infer<typeof ChatEnvironment>

/** A chat's project, fixed once its first message is sent. */
export const ChatProject = z.object({
  projectId: ProjectId,
  environment: ChatEnvironment,
  /** The worktree's folder (absolute, on the runner); null for a checkout chat. */
  worktreePath: z.string().nullable(),
  /** The worktree's branch; null for a checkout chat. */
  branch: z.string().nullable(),
})

export type ChatProject = z.infer<typeof ChatProject>

/** Binds a chat that has no messages yet to a project, or back to the bot's folder (`null`). */
export const SetChatProjectInput = z.object({
  threadId: ThreadId,
  projectId: ProjectId.nullable(),
  environment: ChatEnvironment.default("checkout"),
})

export type SetChatProjectInput = z.input<typeof SetChatProjectInput>

/**
 * Where a chat's CLI turns run when the chat says so itself: the cloud sandbox, or one of the
 * user's runners. A chat without one (null) runs where its bot is set to run.
 */
export const ChatRunner = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cloud") }),
  z.object({ kind: z.literal("runner"), runnerId: z.string().min(1).max(64) }),
])

export type ChatRunner = z.infer<typeof ChatRunner>

/**
 * Sets where a chat that has no messages yet runs (null: where its bot runs). A project that is
 * not on the new runner is let go.
 */
export const SetChatRunnerInput = z.object({
  threadId: ThreadId,
  runner: ChatRunner.nullable(),
})

export type SetChatRunnerInput = z.input<typeof SetChatRunnerInput>

/** One chat in a project, from any of the user's bots, as the project page lists it. */
export const ProjectChat = z.object({
  botId: z.int().positive(),
  threadId: ThreadId,
  title: z.string().nullable(),
  lastAt: z.int(),
  environment: ChatEnvironment,
  branch: z.string().nullable(),
  /** A reply is being written now. */
  running: z.boolean(),
  /** An approval or question card waits for the user. */
  waiting: z.boolean(),
})

export type ProjectChat = z.infer<typeof ProjectChat>

/** "New chat in project": a new chat of `botId`, bound to the project. */
export const StartProjectChatInput = z.object({
  projectId: ProjectId,
  botId: z.int().positive(),
  environment: ChatEnvironment.default("checkout"),
})

export type StartProjectChatInput = z.input<typeof StartProjectChatInput>

/** Remove an archived worktree chat's worktree, and its branch when git calls it merged. */
export const RemoveChatWorktreeInput = z.object({
  threadId: ThreadId,
  deleteBranch: z.boolean().default(true),
})

export type RemoveChatWorktreeInput = z.input<typeof RemoveChatWorktreeInput>

/** What removing a chat's worktree did: the folder is gone; the branch only when it was merged. */
export const WorktreeRemoval = z.object({
  branchDeleted: z.boolean(),
})

export type WorktreeRemoval = z.infer<typeof WorktreeRemoval>

/** The pull request `gh` finds for the checked-out branch, with its health. */
export const GitPullRequest = z.object({
  number: z.int().positive(),
  url: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  title: z.string(),
  headBranch: z.string(),
  headSha: z.string().nullable(),
  review: z.enum(["approved", "changes_requested"]).nullable(),
  ci: z.enum(["pending", "passing", "failing"]).nullable(),
})

export type GitPullRequest = z.infer<typeof GitPullRequest>

/** A project chat's git state on its runner, for the Changes drawer's git actions. */
export const GitStatus = z.object({
  /** The checked-out branch; null when detached. */
  branch: z.string().nullable(),
  /** Its upstream (`origin/main`); null before the first push. */
  upstream: z.string().nullable(),
  ahead: z.int().nonnegative(),
  behind: z.int().nonnegative(),
  /** Changed, added or deleted paths not yet committed. */
  files: z.array(z.string()),
  /** The uncommitted diff (cut), for a commit message. */
  patch: z.string(),
  /** Whether the repository has a remote to push to. */
  remote: z.boolean(),
  /** Whether the GitHub CLI (`gh`) is installed on the runner, for Open PR. */
  gh: z.boolean(),
  /** The repository's local branches, for the composer's branch picker; older runners send none. */
  branches: z.array(z.string()).default([]),
  /** The branch's pull request, when `gh` finds one; older runners send none. */
  pullRequest: GitPullRequest.nullable().default(null),
})

export type GitStatus = z.infer<typeof GitStatus>

/** What a git action button asks the runner to do, in the chat's folder only. */
export const GitAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("status") }),
  z.object({ kind: z.literal("commit"), message: z.string().trim().min(1).max(5000) }),
  z.object({ kind: z.literal("push") }),
  z.object({ kind: z.literal("pr") }),
  /** Check out `branch` in the chat's folder, making it from the current commit with `create`. */
  z.object({
    kind: z.literal("switch"),
    branch: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^(?!-)[^\s~^:?*[\\]+$/, "Not a valid branch name"),
    create: z.boolean().default(false),
  }),
])

export type GitAction = z.infer<typeof GitAction>

/** How a git action went: the state after it, what git printed, and a pull request's link. */
export const GitResult = z.object({
  status: GitStatus,
  output: z.string(),
  url: z.string().nullable(),
})

export type GitResult = z.infer<typeof GitResult>

/** A git action in one project chat's folder (its worktree, or the project folder). */
export const ChatGitInput = z.object({ threadId: ThreadId, action: GitAction })

export type ChatGitInput = z.infer<typeof ChatGitInput>

/** Browse a runner's folders when adding a project; no path starts at the home folder. */
export const ListDirsInput = z.object({
  runnerId: z.string().min(1),
  path: ProjectPath.nullable().default(null),
})

export type ListDirsInput = z.input<typeof ListDirsInput>

/** One child folder in a listing. */
export const DirEntry = z.object({
  name: z.string(),
  path: z.string(),
  /** Whether it is the top of a git repository. */
  git: z.boolean(),
})

export type DirEntry = z.infer<typeof DirEntry>

/** A folder on a runner and its child folders (hidden ones left out), never above the home. */
export const DirListing = z.object({
  path: z.string(),
  /** The folder above, or null at the home folder. */
  parent: z.string().nullable(),
  home: z.string(),
  /** The branch checked out there when the folder is a git repository's top; else null. */
  branch: z.string().nullable(),
  git: z.boolean(),
  dirs: z.array(DirEntry),
})

export type DirListing = z.infer<typeof DirListing>
