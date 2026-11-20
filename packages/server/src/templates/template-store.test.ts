import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { URL } from "node:url"

import { BUILTIN_TEMPLATES } from "@vex/core/templates/builtin-templates"
import { BotTemplate } from "@vex/core/templates/template-schema"
import { Miniflare } from "miniflare"
import { z } from "zod"

import { publishedTemplate, savePublishedTemplate } from "./template-store"

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: "template-store-test",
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
        env: { DB: { type: "d1", id: "template-store-test" } },
      },
    },
  ],
})
let db: D1Database

/** How long a hook here may take to boot local workerd and apply the file's migrations. */
const WORKER_RUNTIME_TIMEOUT_MS = 60_000

setDefaultTimeout(WORKER_RUNTIME_TIMEOUT_MS)

const StoredRow = z.object({ id: z.string(), template: z.string() })

beforeAll(async () => {
  db = await mf.getD1Database("DB")

  for (const migration of ["0000_init.sql", "0001_bot-templates.sql"]) {
    const source = await readFile(new URL(`../../migrations/${migration}`, import.meta.url), "utf8")

    for (const statement of source.split("--> statement-breakpoint")) {
      await db.prepare(statement).run()
    }
  }

  await db
    .prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)")
    .bind("creator", "Creator", "creator@example.com")
    .run()
})

afterAll(async () => {
  await mf.dispose()
})

test("concurrent first publishes of one bot agree on the row's id, in the JSON too", async () => {
  const base = BUILTIN_TEMPLATES[0]

  if (!base) throw new Error("No built-in template to publish")

  const publish = () =>
    savePublishedTemplate(db, {
      creatorUserId: "creator",
      sourceBotId: 7,
      build: (id) => ({ ...base, id, creator: "Creator" }),
    })

  const saved = await Promise.all([publish(), publish(), publish()])
  const row = StoredRow.parse(
    await db.prepare("SELECT id, template FROM bot_templates WHERE source_bot_id = 7").first(),
  )
  const stored = BotTemplate.parse(JSON.parse(row.template))

  expect(stored.id).toBe(row.id)
  expect(saved.map((entry) => entry.template.id)).toEqual([row.id, row.id, row.id])
  expect((await publishedTemplate(db, row.id))?.template).toEqual(stored)
})
