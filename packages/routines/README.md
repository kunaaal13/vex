# @kriyabot/routines

Prompts a bot runs on a schedule. Each routine has its own chat; a run is a background turn there.

| Import                             | Contents                                                                                                                                                                                                                                                                                                  | Kind      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/routines/schedule`      | `nextRunAt(schedule, timezone, after)` (DST-aware, via `Intl`), `describeSchedule`, `isTimezone`, `isQuiet`, `afterQuiet`, `nextRunOutsideQuiet`, `upcomingRuns` (next three runs, including quiet hours and an optional existing next run)                                                               | pure      |
| `@kriyabot/routines/watch`         | `watchText(text)` (what is compared between checks), `lineDiff(before, after)`, `watchPrompt(prompt, source, diff, current)`, `watchSource(watch)`, `checkInPrompt(prompt, activity)`, `isQuietReply`, `CHECK_IN_QUIET`, `WATCH_TEXT_MAX`                                                                 | pure      |
| `@kriyabot/routines/routine-store` | `routineRows`, `routineRow`, `insertRoutine`, `updateRoutine`, `setRoutineNext`, `setRoutinePaused`, `markRoutineRun`, `recordRoutineRun`, `routineRuns` (newest 20 kept), `setRoutineFailures`, `pauseRoutineWithReason`, `setWatchState`, `deleteRoutine`, `toRoutine`, `quietHoursOf`, `RoutineFields` | effectful |
| `@kriyabot/routines/run-rules`     | `runOutcome({ failed, reply, blocked? })` (messaged, quiet, failed, skipped, blocked), `stopWhenNote`, `isStopReply`, `STOP_MARKER` (`ROUTINE_DONE`), `MAX_FAILURES` (3), `MISFIRE_GRACE_MS` (30 min)                                                                                                     | pure      |
| `@kriyabot/routines/routine-tools` | `ROUTINE_PROPOSE` (a bot proposes a routine; created when the user allows the card)                                                                                                                                                                                                                       | data      |

- Schedules are data (`RoutineSchedule` in `@kriyabot/protocol/routines`): daily, weekdays, weekly or every N hours, read in the routine's IANA timezone.
- The BotAgent schedules one alarm per run with the expected `next_at` in the payload; an alarm whose `at` no longer matches (the routine was edited, paused or deleted) does nothing.
- A run is skipped while its chat already has a turn going.
- A watch routine fetches its page (or runs its command in the sandbox) on every scheduled run and runs the bot only when the text changed (by SHA-256 of `watchText`). The first check records a baseline; **Run now** always runs.
- Quiet hours move any run due inside them to their end (windows may cross midnight).
- A check-in routine sees a digest of recent activity across the bot's chats and may reply `NOTHING`: no push, and the chat shows it small.
- Every run is logged in `routine_runs` with its outcome. Three failed runs in a row pause the routine with a reason; a run due more than 30 minutes ago (the object was asleep) is skipped and logged.
- A routine may have a stop condition: each run's prompt tells the bot to end with `ROUTINE_DONE` once it is met, and the routine then pauses itself as finished.
- Bots propose routines with `routine_propose` (rule key `routines`, asks by default); the routine exists once the user allows the card.
