import {
  MIN_RUNNER_PROTOCOL,
  RunnerEngine,
  type FromRunner,
  type RunnerSummary,
} from "@vex/core/protocol/runner"
import { isNull } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import { z } from "zod"

import { closeSessionSockets } from "../../transport/agent-sockets"

/** How long a pairing code works. */
const PAIR_TTL_MS = 10 * 60_000
const CI_CONTACT_TTL_MS = 60_000

const RunnerRow = z.object({
  id: z.string(),
  name: z.string(),
  token_hash: z.string(),
  engines: z.string(),
  version: z.string().nullable(),
  protocol: z.int(),
  capabilities: z.string(),
  created_at: z.int(),
  last_seen: z.int().nullable(),
})

type RunnerRow = z.infer<typeof RunnerRow>

/** The text of an old runner's "update me" error, named so Settings and turns say the same. */
export function updateHint(name: string, version: string | null): string {
  const which = version ? `version ${version}` : "an old version"

  return `${name} runs ${which} of the runner, which this Vex no longer supports. Update Vex Runner on that computer, then try again.`
}

/** What an outdated runner is told when it lacks a feature, by what it would have done. */
export function tooOld(name: string, doing: string): string {
  return `${name} is too old to ${doing}. Update Vex Runner on that computer, then try again.`
}

function randomToken(bytes: number): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes))

  return btoa(String.fromCharCode(...values))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** "K7Q2-9XFD": easy to read aloud and type. */
function pairCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const values = crypto.getRandomValues(new Uint8Array(8))
  const chars = [...values].map((value) => alphabet[value % alphabet.length])

  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`
}

/** Paired runner credentials and advertised capabilities, backed by the hub's durable SQL. */
export class RunnerRegistry {
  private readonly ciContacts = new Map<string, number>()
  private readonly sql: SqlStorage

  constructor(
    private readonly storage: Pick<DurableObjectStorage, "sql" | "transactionSync">,
    private readonly sockets: Pick<
      DurableObjectState,
      "getWebSockets" | "getWebSocketAutoResponseTimestamp"
    >,
    private readonly online: (runnerId: string) => boolean,
  ) {
    this.sql = storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS runners (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      engines TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      last_seen INTEGER
    )`)

    // Columns added after the table first shipped; SQLite has no ADD COLUMN IF NOT EXISTS.
    const columns = new Set(
      this.sql
        .exec("PRAGMA table_info(runners)")
        .toArray()
        .map((column) => z.object({ name: z.string() }).parse(column).name),
    )

    if (!columns.has("version")) this.sql.exec("ALTER TABLE runners ADD COLUMN version TEXT")

    if (!columns.has("protocol")) {
      this.sql.exec("ALTER TABLE runners ADD COLUMN protocol INTEGER NOT NULL DEFAULT 1")
    }

    if (!columns.has("capabilities")) {
      this.sql.exec("ALTER TABLE runners ADD COLUMN capabilities TEXT NOT NULL DEFAULT '[]'")
    }

    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS pair_codes (code TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)",
    )
    const pairColumns = this.sql.exec("PRAGMA table_info(pair_codes)").toArray()

    if (!pairColumns.some((column) => column.name === "runner_id")) {
      this.sql.exec("ALTER TABLE pair_codes ADD COLUMN runner_id TEXT")
    }
  }

  /** A one-time code (10 minutes) to pair a Vex runner. */
  createPairCode(runnerId: string | null = null) {
    const code = pairCode()
    const expiresAt = Date.now() + PAIR_TTL_MS

    this.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM pair_codes WHERE expires_at < ?", Date.now())

      if (runnerId) this.sql.exec("DELETE FROM pair_codes WHERE runner_id = ?", runnerId)

      this.sql.exec(
        "INSERT INTO pair_codes (code, expires_at, runner_id) VALUES (?, ?, ?)",
        code,
        expiresAt,
        runnerId,
      )
    })

    return { code, expiresAt }
  }

  /** Spends a pairing code: registers the runner and returns its secret, shown this once. */
  async pair(code: string, name: string): Promise<{ runnerId: string; secret: string } | null> {
    const secret = randomToken(32)
    const tokenHash = await sha256Text(secret)
    const runnerId = this.storage.transactionSync(() => {
      const [row] = this.sql
        .exec(
          "DELETE FROM pair_codes WHERE code = ? RETURNING expires_at, runner_id",
          code.toUpperCase(),
        )
        .toArray()

      if (!row || Number(row.expires_at) < Date.now()) return null

      const fixedId = z.string().nullable().parse(row.runner_id)
      const id = fixedId ?? randomToken(9)
      const [saved] = this.sql
        .exec<{ id: string }>(
          `INSERT INTO runners (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET token_hash = excluded.token_hash WHERE ? IS NOT NULL
           RETURNING id`,
          id,
          fixedId ? "Vex cloud computer" : name,
          tokenHash,
          Date.now(),
          fixedId,
        )
        .toArray()

      if (!saved) throw new Error("Could not register the runner. Try again.")

      return saved.id
    })

    if (runnerId === null) return null

    this.ciContacts.delete(runnerId)

    return { runnerId, secret }
  }

  /** The paired runners for Settings: online state, version, and whether each needs an update. */
  listRunners(): RunnerSummary[] {
    return this.rows().map((row) => {
      const sockets = this.sockets.getWebSockets(row.id)

      // A ping answered by auto-response does not wake the hub to touch `last_seen`.
      const pinged = sockets
        .map((socket) => this.sockets.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0)
        .reduce((latest, time) => Math.max(latest, time), 0)

      const lastSeenAt = Math.max(row.last_seen ?? 0, pinged)

      return {
        id: row.id,
        name: row.name,
        engines: z.array(RunnerEngine).catch([]).parse(JSON.parse(row.engines)),
        online: this.online(row.id),
        version: row.version,
        outdated: this.outdated(row),
        capabilities: z.array(z.string()).catch([]).parse(JSON.parse(row.capabilities)),
        lastSeenAt: lastSeenAt > 0 ? lastSeenAt : null,
        createdAt: row.created_at,
      }
    })
  }

  /** Gives a paired runner a new name; false when no runner has that id. */
  renameRunner(runnerId: string, name: string): boolean {
    return this.sql.exec("UPDATE runners SET name = ? WHERE id = ?", name, runnerId).rowsWritten > 0
  }

  /** Whether this socket's runner is still registered, without reading its credential. */
  isPaired(runnerId: string): boolean {
    return this.sql.exec("SELECT 1 FROM runners WHERE id = ?", runnerId).toArray().length > 0
  }

  /** Forgets a runner: its token stops working and its connection closes. */
  deleteRunner(runnerId: string): void {
    this.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM pair_codes WHERE runner_id = ?", runnerId)
      this.sql.exec("DELETE FROM runners WHERE id = ?", runnerId)
    })
    this.ciContacts.delete(runnerId)

    try {
      closeSessionSockets(this.sockets.getWebSockets(runnerId), 4001, "Runner removed")
    } catch {
      console.warn("Could not close all removed runner sockets")
    }
  }

  /** Whether a runner's id and secret match a paired runner: for its plain HTTPS calls. */
  async verifyRunner(runnerId: string, secret: string, ciPoll = false): Promise<boolean> {
    if (!secret) return false

    const tokenHash = await sha256Text(secret)
    const [row] = this.sql.exec("SELECT token_hash FROM runners WHERE id = ?", runnerId).toArray()

    if (row?.token_hash !== tokenHash) return false

    if (ciPoll) this.ciContacts.set(runnerId, Date.now())

    return true
  }

  /** CI contact expires without storage writes and never authorizes a job. */
  hasRecentCiContact(runnerId: string): boolean {
    const seenAt = this.ciContacts.get(runnerId) ?? 0

    return Date.now() - seenAt < CI_CONTACT_TTL_MS
  }

  clearCiContacts(): void {
    this.ciContacts.clear()
  }

  /** An online runner that can run `engineId`, if any (an outdated one still lists models). */
  onlineRunnerFor(engineId: RunnerEngine): string | null {
    return (
      this.listRunners().find((runner) => runner.online && runner.engines.includes(engineId))?.id ??
      null
    )
  }

  rows(): RunnerRow[] {
    return this.sql
      .exec("SELECT * FROM runners ORDER BY created_at")
      .toArray()
      .map((row) => RunnerRow.parse(row))
  }

  touch(runnerId: string): void {
    this.sql.exec("UPDATE runners SET last_seen = ? WHERE id = ?", Date.now(), runnerId)
  }

  /** Whether a runner speaks too old a protocol to be given turns. */
  outdated(row: RunnerRow): boolean {
    // Never connected yet: nothing known, so nothing to complain about.
    if (isNull(row.version)) return false

    return row.protocol < MIN_RUNNER_PROTOCOL
  }

  /** Whether a runner said in its `hello` that it can do `capability`. */
  capable(runnerId: string, capability: string): boolean {
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    const capabilities = z
      .array(z.string())
      .catch([])
      .parse(JSON.parse(row?.capabilities ?? "[]"))

    return capabilities.includes(capability)
  }

  /** Records the runner's negotiated protocol and capabilities before reconciling turns. */
  recordHello(runnerId: string, message: Extract<FromRunner, { type: "hello" }>): void {
    this.sql.exec(
      "UPDATE runners SET engines = ?, version = ?, protocol = ?, capabilities = ? WHERE id = ?",
      JSON.stringify(message.engines),
      message.version,
      message.protocol,
      JSON.stringify(message.capabilities),
      runnerId,
    )
  }
}
