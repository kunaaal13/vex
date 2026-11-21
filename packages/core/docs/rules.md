# Rules

Whether a tool call runs, asks first, or is blocked. Pure.

| Import                           | Contents                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------- |
| `@vex/core/rules/evaluate`       | `evaluatePermission`, `decideFromSignals`, `deterministicBlock`                 |
| `@vex/core/rules/classify`       | `classifyToolCall`: category, summary, risk, targets, untrusted risk flags      |
| `@vex/core/rules/context`        | `PermissionEvalContext`, `argsHash`, `proposalInput`, `applicableStandingRules` |
| `@vex/core/rules/conversation`   | `resolveConversationalMessage`, `readBareConfirmation`, `replyTarget`           |
| `@vex/core/rules/bind`           | `bindStandingRule`: the tool, targets or category a rule's words bind to        |
| `@vex/core/rules/standing-match` | `compileStandingRule`, `standingRuleCovers`: the deterministic rule matcher     |

Cloud Guardian (`rules/guardian`) and `auto-200m-2` (`rules/auto-200m-2`) review are internal to
`evaluate`: the server injects their effects as `cloudReviewers` (`@vex/engines/permission-review`)
and `autoReviewers` (the runner guard, and `@vex/engines/auto-guard-endpoint` for HTTP). Nothing
in this folder does I/O. `@vex/core/protocol/permissions` re-exports the matcher for older
importers; new code imports `rules/standing-match`.

Private and metadata hosts are read by `@vex/core/utils/private-host`, the one check the
classifier and the custom-provider URL share.

`evaluatePermission` runs a fixed order and stops at the first answer. The order is the safety
property, so it is written once, in [the permission gate](../../../docs/permissions.md#decision-order).

Ambiguity resolves toward asking. A reviewer that fails to answer, a reviewer lookup that failed, a
reply that two pending requests could both claim, and a Never rule the model reports all leave the
call pending rather than allowed.

`replyTarget` binds a chat yes or no to the single request the assistant's last message displayed.
Two candidates in one turn make the reply ambiguous, so nothing is committed and the assistant asks
which one.
