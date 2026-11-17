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

`evaluatePermission` runs a fixed order and stops at the first answer:

1. Hard invariants: unsafe schemes, metadata hosts, credential paths, remote code execution.
2. Internal assistant housekeeping runs.
3. A structured Never rule blocks, with no model call.
4. An approved consent whose `argsHash` matches the call runs, once.
5. A structured Always rule whose tool and every target match runs, with no model call.
6. Reviewers run only when the call is not a clean read. Both go out together.
7. An allow needs a basis the server can check: a saved rule by id, an owner-set action class, a
   consent, the owner's own words hashed, or the classifier's own safe reading. No basis asks.

Ambiguity resolves toward asking. A reviewer that fails to answer, a reviewer lookup that failed, a
reply that two pending requests could both claim, and a Never rule the model reports all leave the
call pending rather than allowed.

`replyTarget` binds a chat yes or no to the single request the assistant's last message displayed.
Two candidates in one turn make the reply ambiguous, so nothing is committed and the assistant asks
which one.
