# @kriyabot/commitments

User-owned outcomes tracked independently of chats. UserHub stores an append-only lifecycle log and its current projection in one transaction. BotAgent tools cross the same approval/rules path for API and CLI engines.

| Import                            | Contents                                                                                                                                                                                              | Kind      |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/commitments/lifecycle` | `changeCommitment`: revision, lifecycle and evidence rules; `commitmentNoticeNeeded`: only newly needing the user or resolution warrants a push                                                       | pure      |
| `@kriyabot/commitments/store`     | `listCommitments`, `getCommitment`, `commitmentHistory`, `createCommitment`, `updateCommitment`, `commitmentCommandKey`: atomic projections/history, tool-call idempotency and responsible-bot checks | effectful |
| `@kriyabot/commitments/tools`     | `COMMITMENT_TOOLS`, `commitmentToolCommand`: explicit creation, listing and scoped progress tools                                                                                                     | pure/data |

- `commitment_propose` asks by default; `commitment_update` uses a separate, allowed bookkeeping rule. It grants no permission to external tools.
- Only the responsible bot can update; only the user can cancel or reopen. Bot resolution needs evidence. Failed/stale changes leave no event.
- The browser can add an update, resolve, cancel and reopen from Inbox → Tracking. Chat pin/snooze/done does not affect commitments.
- First slice: manual tracking, not automatic checking. No scheduler, deadline reminders, reassignment, or scope editing yet. The UI and tool descriptions say so explicitly.
- Run regression tests with `bun test tests/commitments.test.ts` from the repo root.
