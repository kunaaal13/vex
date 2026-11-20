import assert from "node:assert/strict"

import { z } from "zod"

import { FIXTURE, startWorker } from "./worker-harness"

/** Exercises attachment leases and deletion reservations in local workerd and R2. */
export async function checkAttachmentGc(directory: string) {
  const { mf } = await startWorker(directory, undefined, undefined, undefined, false, false, true)

  try {
    const worker = await mf.getWorker("attachment-collector-fixture")
    const name = "attachment_gc_fixture"
    const id = "20000000-0000-4000-8000-000000000001"
    const orphan = "20000000-0000-4000-8000-000000000002"
    const uncertain = "20000000-0000-4000-8000-000000000003"
    const orphan2 = "20000000-0000-4000-8000-000000000004"
    const token = "30000000-0000-4000-8000-000000000001"
    const url = `${FIXTURE.origin}/?name=${name}`
    const post = (action: string, value: { token: string; ids?: string[] }) =>
      worker.fetch(`${url}&${action}=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      })

    assert.equal((await worker.fetch(`${url}&upload=${id}`)).status, 200)
    assert.equal((await worker.fetch(`${url}&upload=${orphan}`)).status, 200)
    assert.equal((await worker.fetch(`${url}&upload=${orphan2}`)).status, 200)
    assert.equal((await post("pin", { token, ids: [id] })).status, 200)
    assert.equal((await worker.fetch(`${url}&sweep=1`)).status, 200)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${id}`)).json(), { exists: true })
    assert.deepEqual(await (await worker.fetch(`${url}&head=${orphan}`)).json(), { exists: false })
    assert.deepEqual(await (await worker.fetch(`${url}&head=${orphan2}`)).json(), { exists: false })
    assert.equal((await post("release", { token })).status, 200)
    assert.equal((await post("release", { token })).status, 200)
    assert.equal((await worker.fetch(`${url}&sweep=1`)).status, 200)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${id}`)).json(), { exists: false })

    assert.equal((await worker.fetch(`${url}&upload=${uncertain}`)).status, 200)
    const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", { name })

    await storage.exec("INSERT INTO attachment_deletions (attachment_id) VALUES (?)", uncertain)
    await assert.rejects(post("pin", { token, ids: [uncertain] }), /temporarily unavailable/)
    await worker.fetch(`${url}&gate=fail-delete`)
    assert.equal((await worker.fetch(`${url}&sweep=1`)).status, 200)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${uncertain}`)).json(), {
      exists: true,
    })
    await worker.fetch(`${url}&sweep=1`)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${uncertain}`)).json(), {
      exists: false,
    })
    assert.deepEqual(
      await storage.exec(
        "SELECT attachment_id FROM attachment_deletions WHERE attachment_id = ?",
        uncertain,
      ),
      [],
    )

    const capped = "20000000-0000-4000-8000-000000000005"
    const tokens = Array.from(
      { length: 33 },
      (_, index) => `40000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    )

    assert.equal((await worker.fetch(`${url}&upload=${capped}`)).status, 200)

    for (const lease of tokens.slice(0, 32)) {
      assert.equal((await post("pin", { token: lease, ids: [capped] })).status, 200)
    }

    await assert.rejects(
      post("pin", { token: tokens[32] ?? "", ids: [capped] }),
      /temporarily unavailable/,
    )
    assert.equal((await worker.fetch(`${url}&sweep=1`)).status, 200)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${capped}`)).json(), { exists: true })

    const raced = "20000000-0000-4000-8000-000000000006"
    const raceToken = "30000000-0000-4000-8000-000000000002"

    assert.equal((await worker.fetch(`${url}&upload=${raced}`)).status, 200)
    await worker.fetch(`${url}&gate=arm`)
    const sweep = worker.fetch(`${url}&sweep=1`)
    let waiting = false

    for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
      const response = await worker.fetch(`${url}&gate=status`)
      const status = z.object({ waiting: z.boolean() }).parse(await response.json())

      waiting = status.waiting

      if (!waiting) await Bun.sleep(10)
    }

    assert.ok(waiting, "sweep did not reach the fixture gate")
    assert.equal((await post("pin", { token: raceToken, ids: [raced] })).status, 200)
    assert.equal((await post("release", { token: raceToken })).status, 200)
    await worker.fetch(`${url}&gate=open`)
    assert.equal((await sweep).status, 200)
    assert.deepEqual(await (await worker.fetch(`${url}&head=${raced}`)).json(), { exists: true })

    console.log("PASS attachment leases protect a file across a real local sweep")
  } finally {
    await mf.dispose()
  }
}
