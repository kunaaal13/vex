import { CommitmentIdInput } from "@kriyabot/protocol/commitments"
import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads tracked commitments. */
export const readCommitments = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listCommitments())

/** Reads one commitment's checks, newest first. */
export const readCommitmentChecks = createServerFn({ method: "GET" })
  .validator(AccountInput.extend(CommitmentIdInput.shape))
  .handler(async ({ data }) => (await accountHub(data.userId)).commitmentChecks({ id: data.id }))

/** Reads one commitment's revision history. */
export const readCommitmentHistory = createServerFn({ method: "GET" })
  .validator(AccountInput.extend(CommitmentIdInput.shape))
  .handler(async ({ data }) => (await accountHub(data.userId)).commitmentHistory({ id: data.id }))
