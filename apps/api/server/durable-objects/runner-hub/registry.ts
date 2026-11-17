import {
  MIN_RUNNER_PROTOCOL,
  RunnerEngine,
  type FromRunner,
  type RunnerSummary,
} from "@vex/core/protocol/runner"
import { isNull } from "@vex/core/utils/guards"
import { sha256Text } from "@vex/core/utils/hash"
import { z } from "zod"

/** How long a pairing code works. */
const PAIR_TTL_MS = 10 * 60_000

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

  return `${name} runs ${which} of the runner, which this Vex no longer supports. Update it: in the Vex folder on that computer run git pull && bun install, then restart the runner.`
}

/** What an outdated runner is told when it lacks a feature, by what it would have done. */
export function tooOld(name: string, doing: string): string {
  return `${name} is too old to ${doing}. Update it: in the Vex folder on that computer run git pull && bun install, then restart the runner (the desktop app updates itself).`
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
  constructor(
    private readonly sql: SqlStorage,
    private readonly sockets: Pick<
      DurableObjectState,
      "getWebSockets" | "getWebSocketAutoResponseTimestamp"
    >,
  ) {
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
  }

  /** A one-time code (10 minutes) for `kriyabot-runner pair`. */
  createPairCode() {
    const code = pairCode()
    const expiresAt = Date.now() + PAIR_TTL_MS

    this.sql.exec("DELETE FROM pair_codes WHERE expires_at < ?", Date.now())
    this.sql.exec("INSERT INTO pair_codes (code, expires_at) VALUES (?, ?)", code, expiresAt)

    return { code, expiresAt }
  }

  /** Spends a pairing code: registers the runner and returns its secret, shown this once. */
  async pair(code: string, name: string): Promise<{ runnerId: string; secret: string } | null> {
    const [row] = this.sql
      .exec("SELECT expires_at FROM pair_codes WHERE code = ?", code.toUpperCase())
      .toArray()

    this.sql.exec("DELETE FROM pair_codes WHERE code = ?", code.toUpperCase())

    if (!row || Number(row.expires_at) < Date.now()) return null

    const runnerId = randomToken(9)
    const secret = randomToken(32)

    this.sql.exec(
      "INSERT INTO runners (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
      runnerId,
      name,
      await sha256Text(secret),
      Date.now(),
    )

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
        online: sockets.length > 0,
        version: row.version,
        outdated: this.outdated(row),
        capabilities: z.array(z.string()).catch([]).parse(JSON.parse(row.capabilities)),
        lastSeenAt: lastSeenAt > 0 ? lastSeenAt : null,
        createdAt: row.created_at,
      }
    })
  }

  /** Forgets a runner: its token stops working and its connection closes. */
  deleteRunner(runnerId: string): void {
    this.sql.exec("DELETE FROM runners WHERE id = ?", runnerId)

    for (const socket of this.sockets.getWebSockets(runnerId)) socket.close(4001, "Runner removed")
  }

  /** Whether a runner's id and secret match a paired runner: for its plain HTTPS calls. */
  async verifyRunner(runnerId: string, secret: string): Promise<boolean> {
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    return Boolean(row && secret && row.token_hash === (await sha256Text(secret)))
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
