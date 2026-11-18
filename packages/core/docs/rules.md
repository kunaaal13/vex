# @vex/rules

Whether a tool call runs, asks first, or is blocked. Pure.

| Import                         | Contents                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `@vex/core/rules/evaluate`     | `evaluatePermission`, `decideFromSignals`, `deterministicBlock`                 |
| `@vex/core/rules/classify`     | `classifyToolCall`: category, summary, risk, targets, untrusted risk flags      |
| `@vex/core/rules/context`      | `PermissionEvalContext`, `argsHash`, `proposalInput`, `applicableStandingRules` |
| `@vex/core/rules/conversation` | `resolveConversationalMessage`, `readBareConfirmation`, `replyTarget`           |
| `@vex/core/rules/guardian`     | `runCloudGuardian` behind injected Jev and Workers AI reviewers                 |
| `@vex/core/rules/auto-200m-2`  | `reviewWithAuto200m2` behind the runner guard or a guard endpoint               |

`evaluatePermission` runs a fixed order and stops at the first answer. The order is the safety
property, so it is written once, in [the permission gate](../../../docs/permissions.md#decision-order).

Ambiguity resolves toward asking. A reviewer that fails to answer, a reviewer lookup that failed, a
reply that two pending requests could both claim, and a Never rule the model reports all leave the
call pending rather than allowed.

`replyTarget` binds a chat yes or no to the single request the assistant's last message displayed.
Two candidates in one turn make the reply ambiguous, so nothing is committed and the assistant asks
which one.
