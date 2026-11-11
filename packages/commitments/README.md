# @kriyabot/commitments

User-owned outcomes tracked independently of chats. UserHub stores each commitment's current snapshot (`commitments`) and a bounded snapshot history (`commitment_events`) in one transaction. BotAgent tools cross the same approval/rules path for API and CLI engines.

| Import                            | Contents                                                                                                                                                                                                                                                                                                                                                                    | Kind      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/commitments/lifecycle` | `changeCommitment` (revision, lifecycle and evidence rules; empty evidence keeps the previous evidence), `commitmentNoticeNeeded` (only newly needing the user or resolution warrants a push), `commitmentNoticeCurrent` (pre-send recheck by state, not revision), `commitmentChanges` (fields a history entry changed), `RECENT_CLOSED_LIMIT` (50), `HISTORY_LIMIT` (100) | pure      |
| `@kriyabot/commitments/store`     | `listCommitments(storage, { botId? })` (every open item plus the 50 newest closed), `findCommitment`, `getCommitment`, `commitmentHistory`, `createCommitment`, `updateCommitment`, `commitmentCommandKey`: atomic snapshot + history writes, tool-call idempotency and responsible-bot checks                                                                              | effectful |
| `@kriyabot/commitments/tools`     | `COMMITMENT_TOOLS`, `commitmentToolCommand` (`commitment_list`, `commitment_propose`, `commitment_update`; any other name throws)                                                                                                                                                                                                                                           | pure/data |

- `commitment_propose` asks by default; `commitment_update` uses a separate, allowed bookkeeping rule. It grants no permission to external tools.
- Only the responsible bot can update; only the user can cancel or reopen. Bot resolution needs evidence. Failed/stale changes leave no history entry.
- Idempotency: a bot command's key is `bot:<botId>:<threadId>:<turnId>:<callId>` (identity from BotAgent). A replayed key returns its earlier result; a replay naming a different commitment throws. User changes are guarded by revision alone.
- History keeps the newest 100 entries per commitment, each with the action, actor and changed fields. A command key older than that can no longer be replayed.
- Unreadable rows are skipped (and logged by id) by lists and history, never fatal.
- The browser can add an update, resolve, cancel and reopen from Inbox → Tracking. Chat pin/snooze/done does not affect commitments.
- First slice: manual tracking, not automatic checking. No scheduler, deadline reminders, reassignment, or scope editing yet. The UI and tool descriptions say so explicitly.
- Run regression tests with `bun test tests/commitments.test.ts` from the repo root.
