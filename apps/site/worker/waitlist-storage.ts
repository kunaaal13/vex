import { D1_WARNING_BYTES } from "@vex/server/database/d1-capacity"

/** Native D1 databases available for waitlist buckets. DB owns routing and unassigned buckets. */
export interface WaitlistStorageEnv {
  DB?: D1Database
  WAITLIST_SHARDS?: string
  [binding: `WAITLIST_D1_${string}`]: D1Database | undefined
}

type Binding = `WAITLIST_D1_${string}`

interface BucketRoute {
  binding: Binding
  shard_id: string
}

interface SignupRoute extends BucketRoute {
  already_on_source: number
}

function shardName(value: string): value is Binding {
  return /^WAITLIST_D1_[A-Z0-9_]+$/.test(value)
}

/** Stable partition key for a normalized waitlist email. */
export async function emailBucket(email: string): Promise<number> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email))

  return new DataView(digest).getUint8(0)
}

/** Writes one normalized signup to its authoritative database. */
export async function storeWaitlistSignup(
  source: D1Database,
  env: WaitlistStorageEnv,
  email: string,
  createdAt: number,
): Promise<boolean> {
  if (!env.WAITLIST_SHARDS) {
    const result = await source
      .prepare("INSERT OR IGNORE INTO waitlist (email, created_at) VALUES (?, ?)")
      .bind(email, createdAt)
      .run()

    return result.meta.changes > 0
  }

  const bucket = await emailBucket(email)
  const [write, lookup] = await source.batch<SignupRoute>([
    source
      .prepare(`INSERT OR IGNORE INTO waitlist (email, created_at, bucket)
        SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM waitlist_routes WHERE bucket = ?3)`)
      .bind(email, createdAt, bucket),
    source
      .prepare(`SELECT binding, shard_id,
        EXISTS (SELECT 1 FROM waitlist WHERE email = ?1) AS already_on_source
        FROM waitlist_routes WHERE bucket = ?2`)
      .bind(email, bucket),
  ])
  const route = lookup?.results[0]

  if (!route) return (write?.meta.changes ?? 0) > 0

  // An older row may still be on the source. Once removed, the verified copy deduplicates it.
  if (route.already_on_source) return false

  const target = env[route.binding]

  if (!target) throw new Error("Waitlist shard is missing.")

  const [identity, insert] = await target.batch<{ id: string }>([
    target.prepare("SELECT id FROM waitlist_identity WHERE singleton = 1"),
    target
      .prepare(`INSERT OR IGNORE INTO waitlist (email, created_at, bucket)
        SELECT ?1, ?2, ?3 FROM waitlist_identity WHERE singleton = 1 AND id = ?4`)
      .bind(email, createdAt, bucket, route.shard_id),
  ])

  if (identity?.results[0]?.id !== route.shard_id || !insert) {
    throw new Error("Waitlist shard identity changed.")
  }

  return insert.meta.changes > 0
}

interface WaitlistShard {
  binding: Binding
  database: D1Database
  id: string
  bytes: number
}

async function readyShards(env: WaitlistStorageEnv): Promise<WaitlistShard[]> {
  const names = env.WAITLIST_SHARDS?.split(",") ?? []

  if (new Set(names).size !== names.length) throw new Error("Duplicate waitlist shard binding.")

  const shards = await Promise.all(
    names.map(async (binding) => {
      if (!shardName(binding)) throw new Error("Invalid waitlist shard binding.")

      const database = env[binding]

      if (!database) throw new Error(`Missing waitlist shard ${binding}.`)

      const result = await database
        .prepare("SELECT id FROM waitlist_identity WHERE singleton = 1")
        .all<{ id: string }>()
      const id = result.results[0]?.id
      const bytes = result.meta.size_after

      if (!id || !/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(bytes) || bytes < 0) {
        throw new Error(`Could not verify waitlist shard ${binding}.`)
      }

      console.info("d1.waitlist_shard.capacity", { binding, bytes, warningBytes: D1_WARNING_BYTES })

      return { binding, database, id, bytes }
    }),
  )

  if (new Set(shards.map(({ id }) => id)).size !== shards.length) {
    throw new Error("Waitlist shard bindings must refer to distinct databases.")
  }

  return shards
}

const COPY_BATCH = 500
const COPY_BATCHES = 100

interface WaitlistRow {
  email: string
  created_at: number
  ip_address: string | null
}

/** Backfills the partition key in bounded batches before the first source fence. */
async function backfillBuckets(source: D1Database) {
  const { results } = await source
    .prepare("SELECT email FROM waitlist WHERE bucket IS NULL ORDER BY email LIMIT ?")
    .bind(COPY_BATCH)
    .all<{ email: string }>()

  if (!results.length) return true

  const batch = await Promise.all(
    results.map(async ({ email }) => ({ email, bucket: await emailBucket(email) })),
  )

  await source
    .prepare(`UPDATE waitlist AS original SET bucket = patch.value ->> '$.bucket'
      FROM json_each(?) AS patch
      WHERE original.email = patch.value ->> '$.email' AND original.bucket IS NULL`)
    .bind(JSON.stringify(batch))
    .run()

  return false
}

/** Moves at most one bucket. A retry resumes the same bucket and accounts for partial copies. */
export async function moveWaitlistBucket(env: WaitlistStorageEnv, threshold = D1_WARNING_BYTES) {
  const source = env.DB

  if (!source || !env.WAITLIST_SHARDS) return

  const shards = await readyShards(env)
  const pending = await source
    .prepare(
      "SELECT bucket, binding, shard_id FROM waitlist_routes WHERE state = 'moving' ORDER BY bucket LIMIT 1",
    )
    .first<BucketRoute & { bucket: number }>()

  if (pending) return copyWaitlistBucket(source, shards, pending)

  let backfilled = false

  for (let batch = 0; batch < COPY_BATCHES; batch++) {
    backfilled = await backfillBuckets(source)

    if (backfilled) break
  }

  if (!backfilled) return

  const capacity = await source.prepare("SELECT 1").all()

  if (capacity.meta.size_after < threshold) return

  const target = shards.find(({ bytes }) => bytes < D1_WARNING_BYTES)

  if (!target) throw new Error("No waitlist shard has capacity for another bucket.")

  // Choose and fence in one transaction. A stale writer cannot leave a new unbucketed row.
  const [, outcome] = await source.batch<BucketRoute & { bucket: number }>([
    source
      .prepare(`INSERT OR IGNORE INTO waitlist_routes (bucket, binding, shard_id, state)
        SELECT signup.bucket, ?1, ?2, 'moving' FROM waitlist AS signup
        WHERE signup.bucket IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM waitlist WHERE bucket IS NULL)
          AND NOT EXISTS (SELECT 1 FROM waitlist_routes WHERE state = 'moving')
          AND NOT EXISTS (SELECT 1 FROM waitlist_routes WHERE bucket = signup.bucket)
        ORDER BY signup.bucket LIMIT 1`)
      .bind(target.binding, target.id),
    source.prepare(
      "SELECT bucket, binding, shard_id FROM waitlist_routes WHERE state = 'moving' ORDER BY bucket LIMIT 1",
    ),
  ])
  const route = outcome?.results[0]

  if (route) await copyWaitlistBucket(source, shards, route)
}

async function copyWaitlistBucket(
  source: D1Database,
  shards: WaitlistShard[],
  route: Pick<BucketRoute, "binding" | "shard_id"> & { bucket: number },
) {
  const target = shards.find(
    ({ binding, id }) => binding === route.binding && id === route.shard_id,
  )

  if (!target) throw new Error("The assigned waitlist shard is unavailable.")

  for (let batch = 0; batch < COPY_BATCHES; batch++) {
    const { results } = await source
      .prepare(
        "SELECT email, created_at, ip_address FROM waitlist WHERE bucket = ? ORDER BY email LIMIT ?",
      )
      .bind(route.bucket, COPY_BATCH)
      .all<WaitlistRow>()

    if (!results.length) {
      await source
        .prepare(`UPDATE waitlist_routes SET state = 'active'
          WHERE bucket = ?1 AND shard_id = ?2 AND state = 'moving'
            AND NOT EXISTS (SELECT 1 FROM waitlist WHERE bucket = ?1)`)
        .bind(route.bucket, target.id)
        .run()

      return
    }

    const rows = JSON.stringify(results)
    const incoming = `SELECT value ->> '$.email' AS email, value ->> '$.created_at' AS created_at,
        value ->> '$.ip_address' AS ip_address FROM json_each(?2)`
    const [, verified] = await target.database.batch<{ matches: number }>([
      target.database
        .prepare(`INSERT OR IGNORE INTO waitlist (bucket, email, created_at, ip_address)
          SELECT ?1, email, created_at, ip_address FROM (${incoming})`)
        .bind(route.bucket, rows),
      target.database
        .prepare(`SELECT COUNT(*) AS matches FROM (${incoming}) AS batch
          JOIN waitlist AS saved ON saved.email = batch.email AND saved.bucket = ?1
            AND saved.created_at = batch.created_at AND saved.ip_address IS batch.ip_address`)
        .bind(route.bucket, rows),
    ])

    if (verified?.results[0]?.matches !== results.length) {
      throw new Error("The waitlist shard copy differs from the source.")
    }

    await source
      .prepare(`DELETE FROM waitlist WHERE bucket = ?1
        AND email IN (SELECT value ->> '$.email' FROM json_each(?2))
        AND EXISTS (SELECT 1 FROM waitlist_routes WHERE bucket = ?1 AND shard_id = ?3 AND state = 'moving')`)
      .bind(route.bucket, rows, target.id)
      .run()
  }
}
