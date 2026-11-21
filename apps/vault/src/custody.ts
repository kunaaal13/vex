import { sha256Text } from "@vex/core/utils/hash"
import { open, seal } from "@vex/server/vault/sealing"
import { deriveUserKey } from "@vex/server/vault/user-key"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

import { review } from "./inference"
import {
  AccountId,
  GrantId,
  GrantInput,
  GrantToken,
  KeyInput,
  OPERATION,
  PROVIDER,
  ReviewInput,
} from "./protocol"

/** The master key for this Worker, separate from the public application's key. */
export const SealKey = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)

interface CustodyEnv {
  VAULT_SEAL_KEY?: string
}

const UseInput = ReviewInput.extend({ grant: GrantToken })
const SealedKey = z.object({
  ciphertext: z.instanceof(ArrayBuffer),
  iv: z.instanceof(ArrayBuffer),
})
const GrantRow = z.object({ id: GrantId })
const SLOT = "provider-vault:v1:" + PROVIDER

type ReviewResult = { kind: "denied" | "provider-error" } | { kind: "success"; text: string }

function newGrantToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const opaque = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")

  return "vvg_" + opaque
}

/** Owns the sealed provider key and finite grants for one account. */
export class VaultAccount extends DurableObject<CustodyEnv> {
  private readonly sql: SqlStorage
  private key: Promise<CryptoKey> | null = null

  constructor(ctx: DurableObjectState, env: CustodyEnv) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS keys (provider TEXT PRIMARY KEY, ciphertext BLOB NOT NULL, iv BLOB NOT NULL)",
    )
    this.sql.exec(`CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY,
      digest TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL,
      operation TEXT NOT NULL,
      remaining INTEGER NOT NULL CHECK (remaining >= 0),
      expires_at INTEGER NOT NULL
    )`)
  }

  /** Replace the key and invalidate grants for the previous key. */
  async enroll(input: z.infer<typeof KeyInput>): Promise<void> {
    const { key } = KeyInput.parse(input)
    const sealed = await seal(await this.accountKey(), key, SLOT)

    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM grants WHERE provider = ?", PROVIDER)
      this.sql.exec(
        "INSERT INTO keys (provider, ciphertext, iv) VALUES (?, ?, ?) ON CONFLICT (provider) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv",
        PROVIDER,
        sealed.ciphertext,
        sealed.iv,
      )
    })
  }

  /** Remove the key and all its grants together. */
  remove(): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM grants WHERE provider = ?", PROVIDER)
      this.sql.exec("DELETE FROM keys WHERE provider = ?", PROVIDER)
    })
  }

  /** Mint an opaque grant and return its plaintext once to the control entrypoint. */
  async issue(input: z.infer<typeof GrantInput>) {
    const { provider, operation, uses, ttlSeconds } = GrantInput.parse(input)
    const id = crypto.randomUUID()
    const token = newGrantToken()
    const digest = await sha256Text(token)
    const now = Date.now()
    const expiresAt = now + ttlSeconds * 1000

    this.sql.exec("DELETE FROM grants WHERE expires_at <= ?", now)

    const [issued] = this.sql
      .exec(
        `INSERT INTO grants (id, digest, provider, operation, remaining, expires_at)
         SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM keys WHERE provider = ?)
         RETURNING id`,
        id,
        digest,
        provider,
        operation,
        uses,
        expiresAt,
        provider,
      )
      .toArray()

    return issued ? { id, token, expiresAt } : null
  }

  /** Stop this grant from authorizing further provider calls. */
  revoke(input: string): void {
    const id = GrantId.parse(input)

    this.sql.exec("DELETE FROM grants WHERE id = ?", id)
  }

  /** Reserve one use before any provider call and never return the provider key. */
  async infer(input: z.infer<typeof UseInput>): Promise<ReviewResult> {
    const { grant, system, prompt } = UseInput.parse(input)
    const digest = await sha256Text(grant)
    const now = Date.now()
    const reservation = this.ctx.storage.transactionSync(() => {
      const [row] = this.sql
        .exec(
          `UPDATE grants SET remaining = remaining - 1
           WHERE digest = ? AND provider = ? AND operation = ? AND expires_at > ? AND remaining > 0
           RETURNING id`,
          digest,
          PROVIDER,
          OPERATION,
          now,
        )
        .toArray()

      if (!row) return null

      const [key] = this.sql
        .exec("SELECT ciphertext, iv FROM keys WHERE provider = ?", PROVIDER)
        .toArray()

      return { id: GrantRow.parse(row).id, sealed: SealedKey.parse(key) }
    })

    if (!reservation) return { kind: "denied" }

    try {
      const key = await open(await this.accountKey(), reservation.sealed, SLOT)
      const [current] = this.sql
        .exec("SELECT id FROM grants WHERE id = ? AND expires_at > ?", reservation.id, Date.now())
        .toArray()

      if (!current) return { kind: "denied" }

      const text = await review(key, { system, prompt }, reservation.id)

      return text === null ? { kind: "provider-error" } : { kind: "success", text }
    } catch {
      return { kind: "provider-error" }
    }
  }

  private accountKey() {
    const masterKey = SealKey.parse(this.env.VAULT_SEAL_KEY)
    const accountId = AccountId.parse(this.ctx.id.name)

    this.key ??= deriveUserKey(masterKey, "provider-vault:v1:" + accountId)

    return this.key
  }
}
