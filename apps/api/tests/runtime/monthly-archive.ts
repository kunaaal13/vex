import assert from "node:assert/strict"

import { archiveMonthlyUsage } from "@vex/server/usage/monthly-archive"
import { addTokens, claimTurn, refundTurn } from "@vex/server/usage/monthly-turns"

import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

/** Exercise interrupted archiving and normal turn admission in the real Worker runtime. */
export async function checkMonthlyArchive(directory: string) {
  const { mf, worker, db } = await startWorker(directory, undefined, undefined, undefined, true)

  try {
    const archive = await mf.getD1Database("USAGE_HISTORY_D1_A", FIXTURE.worker)
    const next = await mf.getD1Database("USAGE_HISTORY_D1_B", FIXTURE.worker)
    const firstArchive = {
      USAGE_HISTORY_SHARDS: "USAGE_HISTORY_D1_A",
      USAGE_HISTORY_D1_A: archive,
    }
    const schema = await Bun.file(
      new URL(
        "../../../../packages/server/usage-archive/migrations/0000_usage-archive.sql",
        import.meta.url,
      ),
    ).text()

    for (const statement of schema.split("--> statement-breakpoint")) {
      await archive.prepare(statement).run()
      await next.prepare(statement).run()
    }

    const account = "archive_owner"
    const subject = "0123456789abcdef0123456789abcdef"
    const older = Date.UTC(2026, 8, 30)
    const prior = Date.UTC(2026, 9, 1)
    const current = Date.UTC(2026, 10, 1)
    const scheduled = { cron: "27 3 * * *", scheduledTime: new Date(current) }

    await seedOwnerSession(db, {
      userId: account,
      email: "archive@example.test",
      token: FIXTURE.token,
    })
    assert.equal(await claimTurn(db, account, older), null)
    await addTokens(db, account, older, { input: 20, output: 10 })
    assert.equal(await claimTurn(db, account, prior), null)
    assert.equal(await claimTurn(db, account, current), null)

    await assert.rejects(
      archiveMonthlyUsage(db, { ...firstArchive, USAGE_HISTORY_D1_A: db }, current),
      /usage_archive_identity/,
    )
    assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM archived_usage_months").first("n"), 0)

    await db
      .prepare("INSERT INTO usage_archive_subjects VALUES (?, ?)")
      .bind(account, subject)
      .run()
    await archive
      .prepare("INSERT INTO usage_history VALUES ('2026-09', ?, 2, 20, 10)")
      .bind(subject)
      .run()
    await assert.rejects(archiveMonthlyUsage(db, firstArchive, current), /differs from the source/)
    await assert.rejects(
      archiveMonthlyUsage(db, { ...firstArchive, USAGE_HISTORY_D1_A: next }, current),
      /Missing the assigned usage archive/,
    )
    assert.equal(
      await db.prepare("SELECT turns FROM usage_months WHERE month = '2026-09'").first("turns"),
      1,
    )
    await assert.rejects(refundTurn(db, account, older), /Usage month is archived/)
    await assert.rejects(
      db.prepare("UPDATE usage_months SET input_tokens = 21 WHERE month = '2026-09'").run(),
      /Usage month is archived/,
    )

    // Repair a conflicting copy to the verified source values and resume under the same assignment.
    await archive.prepare("UPDATE usage_history SET turns = 1 WHERE month = '2026-09'").run()
    const first = await worker.scheduled(scheduled)
    const retry = await worker.scheduled(scheduled)

    assert.equal(first.outcome, "ok")
    assert.equal(retry.outcome, "ok")
    assert.deepEqual(await archive.prepare("SELECT * FROM usage_history").first(), {
      month: "2026-09",
      subject,
      turns: 1,
      input_tokens: 20,
      output_tokens: 10,
    })
    assert.equal(
      await db.prepare("SELECT turns FROM usage_months WHERE month = '2026-09'").first(),
      null,
    )
    await assert.rejects(claimTurn(db, account, older), /Usage month is archived/)
    await refundTurn(db, account, prior)
    assert.equal(await claimTurn(db, account, current), null)
    assert.equal(
      await db.prepare("SELECT turns FROM usage_months WHERE month = '2026-11'").first("turns"),
      2,
    )
    const followingMonth = await worker.scheduled({
      ...scheduled,
      scheduledTime: new Date(Date.UTC(2026, 11, 1)),
    })

    assert.equal(followingMonth.outcome, "ok")
    assert.equal(await next.prepare("SELECT month FROM usage_history").first("month"), "2026-10")
    assert.equal(await archive.prepare("SELECT month FROM usage_history").first("month"), "2026-09")
    await db.prepare("DELETE FROM user WHERE id = ?").bind(account).run()
    assert.equal(
      await db
        .prepare("SELECT subject FROM usage_archive_subjects WHERE user_id = ?")
        .bind(account)
        .first(),
      null,
    )
    // A reserved batch stays on its destination after a failed copy. The next range can rotate.
    const aId = await archive.prepare("SELECT id FROM usage_archive_identity").first<string>("id")

    assert.ok(aId)
    await db.batch([
      db.prepare(`INSERT INTO user (id, name, email) VALUES
        ('rotate-a', 'a', 'rotate-a@example.test'), ('rotate-b', 'b', 'rotate-b@example.test')`),
      db.prepare(`INSERT INTO usage_months (user_id, month, turns) VALUES
        ('rotate-a', '2026-08', 1), ('rotate-b', '2026-08', 1)`),
      db.prepare("INSERT INTO archived_usage_months VALUES ('2026-08')"),
      db.prepare("INSERT INTO usage_archive_catalog VALUES ('2026-08', ?)").bind(aId),
      db
        .prepare(`INSERT INTO usage_archive_pending VALUES
        (1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '2026-08', ?, 'rotate-a')`)
        .bind(aId),
      db.prepare("INSERT INTO usage_archive_subjects VALUES ('rotate-a', ?)").bind(subject),
    ])
    await archive
      .prepare("INSERT INTO usage_history VALUES ('2026-08', ?, 2, 0, 0)")
      .bind(subject)
      .run()
    await archive.prepare("CREATE TABLE fixture_padding (data BLOB)").run()
    const padded = await archive
      .prepare("INSERT INTO fixture_padding VALUES (zeroblob(32768))")
      .run()
    const threshold = padded.meta.size_after
    const nextCapacity = await next.prepare("SELECT 1").all()

    assert.ok(nextCapacity.meta.size_after < threshold)

    const rotated = {
      USAGE_HISTORY_SHARDS: "USAGE_HISTORY_D1_A,USAGE_HISTORY_D1_B",
      USAGE_HISTORY_D1_A: archive,
      USAGE_HISTORY_D1_B: next,
    }

    await assert.rejects(
      archiveMonthlyUsage(db, rotated, current, threshold),
      /differs from the source/,
    )
    assert.equal(
      await db.prepare("SELECT archive_id FROM usage_archive_pending").first("archive_id"),
      aId,
    )
    await archive.prepare("UPDATE usage_history SET turns = 1 WHERE month = '2026-08'").run()
    assert.equal(await archiveMonthlyUsage(db, rotated, current, threshold), 2)
    assert.equal(
      await archive
        .prepare("SELECT COUNT(*) AS n FROM usage_history WHERE month = '2026-08'")
        .first("n"),
      1,
    )
    assert.equal(
      await next
        .prepare("SELECT COUNT(*) AS n FROM usage_history WHERE month = '2026-08'")
        .first("n"),
      1,
    )
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM usage_archive_catalog WHERE month = '2026-08'")
        .first("n"),
      2,
    )
    assert.equal(await db.prepare("SELECT * FROM usage_archive_pending").first(), null)

    console.log(
      "PASS Worker archives closed turn usage, resumes a copy, and preserves active counters",
    )
  } finally {
    await mf.dispose()
  }
}
