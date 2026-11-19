import { and, eq, gt, isNull, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { runnerDevicePairs } from "../database/d1/auth"
import { open, seal } from "../vault/sealing"
import { deriveUserKey } from "../vault/user-key"
import { fromBase64Url, hmacSignature, toBase64Url } from "./hmac"

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
const lifetimeSeconds = 600

export const runnerDeviceInterval = 5

function codeHash(secret: string, code: string) {
  return hmacSignature(secret, `runner-device:entry:${code}`)
}

function deviceHash(secret: string, code: string) {
  return hmacSignature(secret, `runner-device:poll:${code}`)
}

export function normalizeRunnerCode(input: string): string | null {
  const code = input.trim().toUpperCase().replace(/[ -]/g, "")

  return /^[2-9A-HJ-NP-Z]{8}$/.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : null
}

export async function startRunnerDevice(
  db: D1Database,
  secret: string,
  caller: string,
  name: string,
) {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const code = Array.from(bytes, (byte) => alphabet.charAt(byte % alphabet.length)).join("")
  const userCode = `${code.slice(0, 4)}-${code.slice(4)}`
  const deviceCode = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
  const [device, entry, callerHash] = await Promise.all([
    deviceHash(secret, deviceCode),
    codeHash(secret, userCode),
    hmacSignature(secret, `runner-device:start:${caller}`),
  ])
  const now = Date.now()
  const expiresAt = now + lifetimeSeconds * 1000
  const client = drizzle(db)

  await client.run(sql`
    delete from ${runnerDevicePairs} where device_hash in (
      select device_hash from ${runnerDevicePairs} where expires_at <= ${now}
      order by expires_at limit 64
    )
  `)

  const admitted = await client.all<{ device_hash: string }>(sql`
    insert into ${runnerDevicePairs} (device_hash, user_code_hash, caller_hash, name, expires_at)
    select ${device}, ${entry}, ${callerHash}, ${name}, ${expiresAt}
    where not exists (
      select 1 from ${runnerDevicePairs}
      where caller_hash = ${callerHash} and expires_at > ${expiresAt - 60_000}
      limit 1 offset 4
    )
    on conflict do nothing returning device_hash
  `)

  return admitted.length ? { deviceCode, userCode, expiresIn: lifetimeSeconds } : null
}

export async function pendingRunnerDevice(db: D1Database, secret: string, userCode: string) {
  return drizzle(db)
    .select({ deviceHash: runnerDevicePairs.deviceHash, name: runnerDevicePairs.name })
    .from(runnerDevicePairs)
    .where(
      and(
        eq(runnerDevicePairs.userCodeHash, await codeHash(secret, userCode)),
        isNull(runnerDevicePairs.userId),
        gt(runnerDevicePairs.expiresAt, Date.now()),
      ),
    )
    .get()
}

export async function approveRunnerDevice(
  db: D1Database,
  masterKey: string,
  hash: string,
  userId: string,
  token: string,
) {
  const key = await deriveUserKey(masterKey, userId)
  const encrypted = await seal(key, token, `runner_device_pairs:${hash}`)
  const sealedToken = `${toBase64Url(new Uint8Array(encrypted.iv))}.${toBase64Url(new Uint8Array(encrypted.ciphertext))}`

  return drizzle(db)
    .update(runnerDevicePairs)
    .set({ userId, sealedToken })
    .where(
      and(
        eq(runnerDevicePairs.deviceHash, hash),
        isNull(runnerDevicePairs.userId),
        gt(runnerDevicePairs.expiresAt, Date.now()),
      ),
    )
    .returning({ deviceHash: runnerDevicePairs.deviceHash })
    .get()
}

export async function pollRunnerDevice(
  db: D1Database,
  secret: string,
  masterKey: string,
  deviceCode: string,
) {
  const hash = await deviceHash(secret, deviceCode)
  const row = await drizzle(db)
    .select({ userId: runnerDevicePairs.userId, sealedToken: runnerDevicePairs.sealedToken })
    .from(runnerDevicePairs)
    .where(and(eq(runnerDevicePairs.deviceHash, hash), gt(runnerDevicePairs.expiresAt, Date.now())))
    .get()

  if (!row) return { state: "expired" } as const

  if (!row.userId || !row.sealedToken) return { state: "pending" } as const

  const [iv = "", ciphertext = ""] = row.sealedToken.split(".")
  const key = await deriveUserKey(masterKey, row.userId)
  const pairToken = await open(
    key,
    { iv: fromBase64Url(iv).buffer, ciphertext: fromBase64Url(ciphertext).buffer },
    `runner_device_pairs:${hash}`,
  )

  return { state: "approved", pairToken } as const
}
