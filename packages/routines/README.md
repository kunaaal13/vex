# @kriyabot/routines

Prompts a bot runs on a schedule. Each routine has its own chat; a run is a background turn there.

| Import                             | Contents                                                                                                                                            | Kind      |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/routines/schedule`      | `nextRunAt(schedule, timezone, after)` (DST-aware, via `Intl`), `describeSchedule`, `isTimezone`                                                    | pure      |
| `@kriyabot/routines/routine-store` | `routineRows`, `routineRow`, `insertRoutine`, `updateRoutine`, `setRoutineNext`, `setRoutinePaused`, `markRoutineRun`, `deleteRoutine`, `toRoutine` | effectful |

- Schedules are data (`RoutineSchedule` in `@kriyabot/protocol/routines`): daily, weekdays, weekly or every N hours, read in the routine's IANA timezone.
- The BotAgent schedules one alarm per run with the expected `next_at` in the payload; an alarm whose `at` no longer matches (the routine was edited, paused or deleted) does nothing.
- A run is skipped while its chat already has a turn going.
