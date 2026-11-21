import assert from "node:assert/strict"
import { createHmac } from "node:crypto"

import { handoffChallenge, newHandoffSecret } from "@vex/server/auth/desktop-handoff"
import {
  deliverAccountUsageAdjustments,
  recordAccountUsageAdjustment,
} from "@vex/server/database/account-usage-adjustments"
import {
  AccountUsageBlocked,
  accountUsageDatabase,
} from "@vex/server/database/account-usage-routing"
import { transferAccountUsage } from "@vex/server/database/account-usage-transfer"
import {
  addTokens,
  accountRefusal,
  claimTurn,
  listPeople,
  monthOf,
  setLimit,
} from "@vex/server/usage/monthly-turns"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

/** A billing provider that cannot be reached. */
const billingOutage = () => Promise.reject(new Error("fixture outage"))

/** Exercises a live account through interrupted D1 cutover without replacing its session. */
export async function checkAccountUsageShards(directory: string) {
  const { mf, worker, db } = await startWorker(
    directory,
    undefined,
    undefined,
    undefined,
    true,
    true,
  )

  try {
    const shard = await mf.getD1Database("ACCOUNT_USAGE_D1_001", FIXTURE.worker)
    const history = await mf.getD1Database("USAGE_HISTORY_D1_B", FIXTURE.worker)
    const alternateHistory = await mf.getD1Database("USAGE_HISTORY_D1_A", FIXTURE.worker)
    const schema = await Bun.file(
      new URL(
        "../../../../packages/server/account-shards/migrations/0000_account-usage.sql",
        import.meta.url,
      ),
    ).text()

    for (const statement of schema.split("--> statement-breakpoint")) {
      await shard.prepare(statement).run()
    }

    const historySchema = await Bun.file(
      new URL(
        "../../../../packages/server/usage-archive/migrations/0000_usage-archive.sql",
        import.meta.url,
      ),
    ).text()

    for (const statement of historySchema.split("--> statement-breakpoint")) {
      await history.prepare(statement).run()
      await alternateHistory.prepare(statement).run()
    }

    const account = "sharded_paid_fixture"
    const now = Date.now()
    const date = new Date(now)
    const older = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 2, 1)
    const env = {
      DB: db,
      ACCOUNT_USAGE_SHARDS: "ACCOUNT_USAGE_D1_001",
      ACCOUNT_USAGE_D1_001: shard,
    }
    const token = await seedOwnerSession(db, {
      userId: account,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const session = () =>
      worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
        headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin },
      })

    await db
      .prepare("INSERT INTO whop_buyers VALUES (?, 'fixture-paid', NULL, ?, ?, ?)")
      .bind(FIXTURE.email, account, now + 60 * 60 * 1000, now)
      .run()
    await setLimit(db, account, { turnsPerMonth: 2 })
    assert.equal(await claimTurn(db, account, now), null)
    await addTokens(db, account, now, { input: 10, output: 4 })
    assert.equal(await claimTurn(db, account, older), null)
    await addTokens(db, account, older, { input: 3, output: 2 })

    const before = await session()

    assert.equal(before.status, 200)
    await before.text()
    await shard
      .prepare(`CREATE TRIGGER fixture_copy_failure BEFORE INSERT ON usage_months
      BEGIN SELECT RAISE(ABORT, 'fixture interrupted the copy'); END`)
      .run()
    await assert.rejects(transferAccountUsage(env, 0), /fixture interrupted the copy/)
    await assert.rejects(accountUsageDatabase(env, account), /temporarily unavailable/)
    await assert.rejects(claimTurn(db, account, now), /write owner moved/)
    await recordAccountUsageAdjustment(env, account, now, { inputTokens: 7, outputTokens: 1 })
    const refund = { turnsDelta: -1, id: "fixture-unique-refund" } as const

    await recordAccountUsageAdjustment(env, account, now, refund)
    assert.equal(
      await db
        .prepare("SELECT turns FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("turns"),
      1,
    )

    const interrupted = await session()

    assert.equal(interrupted.status, 503)
    await interrupted.text()
    await shard.prepare("DROP TRIGGER fixture_copy_failure").run()
    await shard
      .prepare(`CREATE TRIGGER fixture_open_failure BEFORE UPDATE ON account_usage_owners
      WHEN NEW.phase = 'active' BEGIN SELECT RAISE(ABORT, 'fixture interrupted shard opening'); END`)
      .run()
    await assert.rejects(transferAccountUsage(env), /fixture interrupted shard opening/)
    assert.equal(
      await db.prepare("SELECT phase FROM account_usage_routes").first("phase"),
      "opening",
    )
    assert.equal(
      await db
        .prepare("SELECT turns FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("turns"),
      1,
    )
    await assert.rejects(accountUsageDatabase(env, account), /temporarily unavailable/)

    await shard.prepare("DROP TRIGGER fixture_open_failure").run()
    await db
      .prepare(`CREATE TRIGGER fixture_publish_failure BEFORE UPDATE ON account_usage_routes
      WHEN NEW.phase = 'active' BEGIN SELECT RAISE(ABORT, 'fixture interrupted route publication'); END`)
      .run()
    await assert.rejects(transferAccountUsage(env), /fixture interrupted route publication/)
    assert.equal(
      await shard.prepare("SELECT phase FROM account_usage_owners").first("phase"),
      "active",
    )
    assert.equal(
      await db.prepare("SELECT phase FROM account_usage_routes").first("phase"),
      "opening",
    )
    assert.equal(
      await db
        .prepare("SELECT turns FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("turns"),
      1,
    )
    await assert.rejects(accountUsageDatabase(env, account), /temporarily unavailable/)

    await db.prepare("DROP TRIGGER fixture_publish_failure").run()
    const resumed = await worker.scheduled({ cron: "*/15 * * * *" })

    assert.equal(resumed.outcome, "ok")
    assert.equal(
      await db.prepare("SELECT phase FROM account_usage_routes").first("phase"),
      "active",
    )
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM usage_months").first("n"), 0)
    assert.equal(
      await db
        .prepare("SELECT disabled FROM user_limits WHERE user_id = ?")
        .bind(account)
        .first("disabled"),
      1,
    )
    assert.equal(
      await shard
        .prepare("SELECT input_tokens FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("input_tokens"),
      10,
    )
    const delivered = await worker.scheduled({ cron: "*/5 * * * *" })

    assert.equal(delivered.outcome, "ok")
    assert.equal(
      await db.prepare("SELECT COUNT(*) AS n FROM account_usage_adjustments").first("n"),
      0,
    )
    await recordAccountUsageAdjustment(env, account, now, refund)
    assert.deepEqual(
      await shard
        .prepare(
          "SELECT turns, input_tokens, output_tokens FROM usage_months WHERE user_id = ? AND month = ?",
        )
        .bind(account, monthOf(now))
        .first(),
      { turns: 0, input_tokens: 17, output_tokens: 5 },
    )

    await shard
      .prepare(`CREATE TRIGGER fixture_adjustment_delay BEFORE INSERT ON account_usage_adjustments_applied
      WHEN NEW.id GLOB 'fixture-delay-*' BEGIN SELECT RAISE(ABORT, 'fixture delay'); END`)
      .run()
    await db
      .prepare(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 61)
      INSERT INTO account_usage_adjustments
        (id, user_id, at, turns_delta, input_tokens, output_tokens, transfer_id)
      SELECT CASE WHEN n = 61 THEN 'fixture-healthy' ELSE 'fixture-delay-' || n END,
        user_id, ?1 + n, 0, 0, 0, transfer_id
      FROM account_usage_routes CROSS JOIN numbers WHERE user_id = ?2`)
      .bind(now, account)
      .run()
    await assert.rejects(deliverAccountUsageAdjustments(env), /could not be delivered/)
    await deliverAccountUsageAdjustments(env)
    assert.deepEqual(
      await db
        .prepare(
          "SELECT COUNT(*) AS pending, SUM(retry_at > 0) AS deferred FROM account_usage_adjustments",
        )
        .first(),
      { pending: 60, deferred: 60 },
    )
    await db.prepare("DELETE FROM account_usage_adjustments WHERE id GLOB 'fixture-delay-*'").run()
    await shard.prepare("DROP TRIGGER fixture_adjustment_delay").run()

    const authority = await accountUsageDatabase(env, account)
    const billingEnv = { ...env, WHOP_API_KEY: "fixture-key", WHOP_PLAN_ID: "fixture-plan" }
    const expiredAt = Date.now() - 1000

    await shard
      .prepare("UPDATE whop_buyers SET paid_until = ?, checked_at = 0 WHERE user_id = ?")
      .bind(expiredAt, account)
      .run()
    assert.deepEqual(await accountRefusal(billingEnv, account, Date.now(), billingOutage), {
      reason: "billing",
      endedAt: expiredAt,
    })
    const renewDuringOutage = async () => {
      await shard
        .prepare("UPDATE whop_buyers SET paid_until = ?, checked_at = 0 WHERE user_id = ?")
        .bind(now + 60 * 60 * 1000, account)
        .run()

      throw new Error("fixture outage")
    }

    assert.equal(await accountRefusal(billingEnv, account, Date.now(), renewDuringOutage), null)
    await shard
      .prepare("UPDATE whop_buyers SET checked_at = ? WHERE user_id = ?")
      .bind(Date.now(), account)
      .run()
    const claims = await Promise.all([
      claimTurn(authority, account, now),
      claimTurn(authority, account, now),
      claimTurn(authority, account, now),
    ])

    assert.equal(claims.filter((claim) => claim === null).length, 2)
    assert.equal(claims.find((claim) => claim !== null)?.reason, "cap")
    await assert.rejects(addTokens(db, account, now, { input: 1, output: 1 }))
    await assert.rejects(claimTurn(shard, "wrong-account", now), /does not own this account/)
    assert.equal(
      await shard
        .prepare("SELECT turns FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("turns"),
      2,
    )

    const freshGrant = () =>
      shard
        .prepare("UPDATE whop_buyers SET checked_at = ? WHERE user_id = ?")
        .bind(Date.now(), account)
        .run()

    await freshGrant()
    const after = await session()

    assert.equal(after.status, 200)
    await after.text()
    const [person] = await listPeople(db, now, env)

    assert.equal(person?.turns, 2)
    assert.equal(person?.disabled, false)

    const ticket = newHandoffSecret()
    const verifier = newHandoffSecret()
    const ticketExpiry = Date.now() + 60_000

    await db
      .prepare(`INSERT INTO workos_sessions
        (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at, challenge, redeem_by)
        VALUES (?, ?, 'routed-desktop-session', 'sealed_fixture', ?, ?, ?, ?)`)
      .bind(
        await handoffChallenge(ticket),
        account,
        ticketExpiry,
        ticketExpiry,
        await handoffChallenge(verifier),
        ticketExpiry,
      )
      .run()

    const redeem = () =>
      worker.fetch(`${FIXTURE.origin}/api/desktop/handoff`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket, verifier }),
      })

    await freshGrant()
    const attempts = await Promise.all([redeem(), redeem()])

    assert.deepEqual(
      attempts.map((response) => response.status).toSorted((a, b) => a - b),
      [200, 404],
    )
    await Promise.all(attempts.map((response) => response.text()))

    const archived = await worker.scheduled({ cron: "23 * * * *", scheduledTime: new Date(now) })
    const subject = await db
      .prepare("SELECT subject FROM usage_archive_subjects WHERE user_id = ?")
      .bind(account)
      .first("subject")

    assert.equal(archived.outcome, "ok")
    assert.deepEqual(
      await history
        .prepare(
          "SELECT subject, turns, input_tokens, output_tokens FROM usage_history WHERE month = ?",
        )
        .bind(monthOf(older))
        .first(),
      {
        subject,
        turns: 1,
        input_tokens: 3,
        output_tokens: 2,
      },
    )
    assert.equal(
      await shard
        .prepare("SELECT COUNT(*) AS n FROM usage_months WHERE user_id = ?")
        .bind(account)
        .first("n"),
      1,
    )

    await freshGrant()
    const hub = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${account}`, {
      headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin, Upgrade: "websocket" },
    })

    assert.equal(hub.status, 101)
    const socket = hub.webSocket

    assert.ok(socket)
    socket.accept()
    const pairing = await callSocket(socket, crypto.randomUUID(), "createRunnerPairing")
    const { pairToken } = z.object({ pairToken: z.string() }).parse(pairing.result)

    socket.close(1000)
    await shard
      .prepare("UPDATE whop_buyers SET paid_until = 0, checked_at = ? WHERE user_id = ?")
      .bind(Date.now(), account)
      .run()
    const lapsed = await session()

    assert.equal(lapsed.status, 401)
    await lapsed.text()
    assert.equal((await claimTurn(authority, account, now))?.reason, "billing")

    const payload = JSON.stringify({
      id: "event_fixture_routed_account_deletion",
      event: "user.deleted",
      created_at: new Date().toISOString(),
      data: { object: "user", id: account, email: FIXTURE.email },
    })
    const timestamp = Date.now()
    const signature = createHmac("sha256", FIXTURE.workosWebhookSecret)
      .update(`${timestamp}.${payload}`)
      .digest("hex")
    const deleted = await worker.fetch(`${FIXTURE.origin}/auth/workos/events`, {
      method: "POST",
      headers: { "WorkOS-Signature": `t=${timestamp},v1=${signature}` },
      body: payload,
    })

    assert.equal(deleted.status, 204, await deleted.text())
    assert.ok(
      await db
        .prepare("SELECT blocked_at FROM account_usage_routes WHERE user_id = ?")
        .bind(account)
        .first("blocked_at"),
    )
    await assert.rejects(accountUsageDatabase(env, account), AccountUsageBlocked)
    const refused = await worker.fetch(`${FIXTURE.origin}/runner/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairToken, name: "Revoked account fixture" }),
    })

    assert.equal(refused.status, 401, await refused.text())
    await recordAccountUsageAdjustment(env, account, now, { inputTokens: 1, outputTokens: 0 })
    assert.equal(
      await shard
        .prepare("SELECT input_tokens FROM usage_months WHERE user_id = ? AND month = ?")
        .bind(account, monthOf(now))
        .first("input_tokens"),
      18,
    )
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM workos_sessions WHERE user_id = ?")
        .bind(account)
        .first("n"),
      0,
    )
    console.log(
      "PASS live account transfer preserves credentials, refunds and caps, and honors WorkOS deletion",
    )
  } finally {
    await mf.dispose()
  }
}
