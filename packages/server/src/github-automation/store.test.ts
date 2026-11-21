import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { URL } from "node:url"

import { Miniflare } from "miniflare"

import { GitHubCiStore } from "./ci-store"
import { GitHubAutomationStore, SUPERSEDED_SUMMARY, type GitHubConnection } from "./store"

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "github-automation-test",
        compatibilityDate: "2026-11-01",
        manifest: {
          mainModule: "index.js",
          modules: {
            "index.js": {
              type: "esm",
              contents: "export default { fetch() { return new Response('ok') } }",
            },
          },
        },
        env: { DB: { type: "d1", id: "github-automation-test" } },
      },
    },
  ],
})
let db: D1Database

/** How long a hook here may take to boot local workerd and apply every migration. */
setDefaultTimeout(60_000)

beforeAll(async () => {
  db = await mf.getD1Database("DB")

  const folder = new URL("../../migrations/", import.meta.url)
  const files = (await readdir(folder)).filter((name) => name.endsWith(".sql")).toSorted()

  for (const file of files) {
    const source = await readFile(new URL(file, folder), "utf8")

    for (const statement of source.split("--> statement-breakpoint")) {
      if (statement.trim()) await db.prepare(statement).run()
    }
  }
})

afterAll(() => mf.dispose())

let repository = 0

/** A fresh account and repository connection, so each test has its own queue. */
async function connection(ciRunnerId: string | null = null): Promise<GitHubConnection> {
  repository += 1

  const userId = `user-${repository}`

  await db
    .prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)")
    .bind(userId, userId, `${userId}@example.com`)
    .run()

  const connected = await new GitHubAutomationStore(db).connect({
    userId,
    projectId: 1,
    installationId: 1,
    repositoryId: repository,
    owner: "vex",
    name: `repo-${repository}`,
    defaultBranch: "main",
    ciRunnerId,
  })

  if (!connected) throw new Error("The connection was not stored")

  return connected
}

function head(connectionId: string, headSha: string, pullNumber = 1) {
  return { connectionId, pullNumber, headSha, baseSha: "base" }
}

async function statusOf(id: string | null) {
  return db
    .prepare("SELECT status, summary FROM github_automation_runs WHERE id = ?")
    .bind(id)
    .first<{ status: string; summary: string | null }>()
}

test("a newer commit cancels the PR's older review that has not started", async () => {
  const store = new GitHubAutomationStore(db)
  const repo = await connection()
  const older = await store.enqueue(head(repo.id, "a"), false, 1_000)
  const other = await store.enqueue(head(repo.id, "x", 2), false, 1_500)
  const newer = await store.enqueue(head(repo.id, "b"), false, 2_000)

  expect(await statusOf(older)).toEqual({ status: "cancelled", summary: SUPERSEDED_SUMMARY })
  expect((await statusOf(other))?.status).toBe("queued")
  expect((await statusOf(newer))?.status).toBe("queued")
})

test("a review already running is left to reconcile its own check", async () => {
  const store = new GitHubAutomationStore(db)
  const repo = await connection()
  const older = await store.enqueue(head(repo.id, "a"), false, 1_000)

  if (!older) throw new Error("Not queued")

  await store.claim(older, 1_100)
  await store.enqueue(head(repo.id, "b"), false, 2_000)
  expect((await statusOf(older))?.status).toBe("running")
})

test("a head superseded by a late, older delivery is put back", async () => {
  const store = new GitHubAutomationStore(db)
  const repo = await connection()
  const real = await store.enqueue(head(repo.id, "b"), false, 1_000)

  await store.enqueue(head(repo.id, "a"), false, 2_000)
  expect((await statusOf(real))?.status).toBe("cancelled")
  await store.revive(repo.id, 1, "b")
  expect((await statusOf(real))?.status).toBe("queued")
})

test("pending reviews take turns between repositories", async () => {
  const store = new GitHubAutomationStore(db)
  const now = 10_000_000

  // Only this test's runs are waiting.
  await db.prepare("UPDATE github_automation_runs SET status = 'completed'").run()
  const busy = await connection()
  const quiet = await connection()
  const first: string[] = []

  for (let pull = 1; pull <= 4; pull++) {
    first.push((await store.enqueue(head(busy.id, `busy-${pull}`, pull), false, now + pull)) ?? "")
  }

  const late = await store.enqueue(head(quiet.id, "quiet", 1), false, now + 10)
  const pending = (await store.pending(now + 20)).map(({ id }) => id)

  expect(pending.indexOf(late ?? "")).toBeLessThan(pending.indexOf(first[1] ?? ""))
  expect(pending.indexOf(first[0] ?? "")).toBeLessThan(pending.indexOf(late ?? ""))
})

test("a CI job whose source could not be staged is queued again while attempts remain", async () => {
  const ci = new GitHubCiStore(db)
  const repo = await connection("runner-1")
  const runner = { userId: repo.userId, runnerId: "runner-1" }

  await ci.enqueue(repo, { pullNumber: 1, headSha: "a" }, 1_000)

  const first = await ci.claim(runner, 2_000)

  if (!first) throw new Error("Not claimed")

  expect(await ci.requeue(first.job.id, first.leaseId, runner, 2_100)).toBe(true)
  expect(await ci.claim(runner, 2_200)).toBeNull()

  const second = await ci.claim(runner, 2_100 + 30_000)

  if (!second) throw new Error("Not claimed again")

  expect(second.job.id).toBe(first.job.id)

  // The last attempt is not requeued: the caller fails it.
  expect(await ci.requeue(second.job.id, second.leaseId, runner, 40_000)).toBe(false)
})
