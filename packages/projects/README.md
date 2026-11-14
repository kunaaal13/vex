# @kriyabot/projects

Projects: a real folder (often a git repository) on one of the user's runners that CLI bots work in, instead of the bot's own folder. The UserHub keeps the roster; each chat records its project on its BotAgent thread before its first message. Design: `docs/architecture.md` §9 Projects.

| Import                                  | Contents                                                                                                                                                                                                  | Kind    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `@kriyabot/projects/project-path`       | `projectPathProblem(path, home)` (absolute, no `.`/`..`/empty parts, inside the home and not the home itself), `isInsideFolder(child, parent)`, `withoutTrailingSlash(path)`, `folderName(path)`          | pure    |
| `@kriyabot/projects/project-turn`       | `projectTurn(binding, project, runnerId)`: where a CLI turn works (`ProjectTurn`: the bot's folder, the project's `RunnerProject`, or a refusal with the words to show)                                   | pure    |
| `@kriyabot/projects/project-store`      | The UserHub's `projects` table: `listProjects`, `projectById`, `insertProject` (`NewProject`; refuses a folder already added), `updateProject` (rename, pin, archive), `deleteProject`                    | storage |
| `@kriyabot/projects/chat-project-store` | A BotAgent thread's project columns: `chatProjectOf`, `toChatProject(row)`, `bindChatProject` (only before the chat's first message; `BindRefusal`), `copyChatProject` (a branch keeps its chat's folder) | storage |
