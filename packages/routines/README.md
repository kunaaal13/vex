# @kriyabot/routines

Prompts a bot runs on a schedule. Each routine has its own chat; a run is a background turn there.

| Import                             | Contents                                                                                                                                                                                                                                  | Kind      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/routines/schedule`      | `nextRunAt(schedule, timezone, after)` (DST-aware, via `Intl`), `describeSchedule`, `isTimezone`, `isQuiet`, `afterQuiet`, `nextRunOutsideQuiet`                                                                                          | pure      |
| `@kriyabot/routines/watch`         | `watchText(text)` (what is compared between checks), `lineDiff(before, after)`, `watchPrompt(prompt, source, diff, current)`, `watchSource(watch)`, `checkInPrompt(prompt, activity)`, `isQuietReply`, `CHECK_IN_QUIET`, `WATCH_TEXT_MAX` | pure      |
| `@kriyabot/routines/routine-store` | `routineRows`, `routineRow`, `insertRoutine`, `updateRoutine`, `setRoutineNext`, `setRoutinePaused`, `markRoutineRun`, `setWatchState`, `deleteRoutine`, `toRoutine`, `quietHoursOf`, `RoutineFields`                                     | effectful |

- Schedules are data (`RoutineSchedule` in `@kriyabot/protocol/routines`): daily, weekdays, weekly or every N hours, read in the routine's IANA timezone.
- The BotAgent schedules one alarm per run with the expected `next_at` in the payload; an alarm whose `at` no longer matches (the routine was edited, paused or deleted) does nothing.
- A run is skipped while its chat already has a turn going.
- A watch routine fetches its page (or runs its command in the sandbox) on every scheduled run and runs the bot only when the text changed (by SHA-256 of `watchText`). The first check records a baseline; **Run now** always runs.
- Quiet hours move any run due inside them to their end (windows may cross midnight).
- A check-in routine sees a digest of recent activity across the bot's chats and may reply `NOTHING`: no push, and the chat shows it small.
