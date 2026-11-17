import { test, expect } from "bun:test"

import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import type { Agent } from "agents"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { HubSkills } from "./skills"

function fixture() {
  const db = sqliteStorage()

  applyMigrations(db.storage, USER_HUB_MIGRATIONS)

  const sql: Agent<Env>["sql"] = <T>(
    parts: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    const rows = db.storage.sql.exec(parts.join("?"), ...values).toArray()

    // SAFETY: mirrors Agent.sql's caller-supplied row contract; SQLite preserves the selected columns.
    return rows as T[]
  }

  return { ...db, sql }
}

test("skill seeding is idempotent and does not resurrect deleted bundled skills", () => {
  const db = fixture()

  try {
    const skills = new HubSkills(db)

    skills.seedSkills()
    const first = skills.listSkills()

    expect(first.length).toBeGreaterThan(0)
    skills.seedSkills()
    expect(skills.listSkills()).toEqual(first)
    skills.deleteSkill({ id: first[0]!.id })
    skills.seedSkills()
    expect(skills.listSkills().length).toBe(first.length - 1)
  } finally {
    db.close()
  }
})

test("installed skill files survive edits while digest/version are cleared; global grant never downgrades", () => {
  const db = fixture()

  try {
    const skills = new HubSkills(db)
    const found = {
      name: "example",
      description: "Example",
      digest: "digest",
      skipped: [],
      files: [
        {
          path: "SKILL.md",
          content: "---\nname: example\ndescription: Example\n---\nInstructions",
        },
        { path: "guide.md", content: "Guide" },
      ],
    }

    skills.storeInstalledSkill(found, "source", "commit", true)
    skills.storeInstalledSkill(found, "source", "commit", false)
    const installed = skills.listSkills()[0]!

    expect(installed.global).toBe(true)
    expect(installed.digest).toBe("digest")
    skills.saveSkill({
      id: installed.id,
      markdown: "---\nname: example\ndescription: Edited\n---\nNew body",
    })
    const edited = skills.listSkills()[0]!

    expect(edited.digest).toBeNull()
    expect(edited.version).toBeNull()
    expect(skills.skillsForBot(123)[0]?.files).toEqual([{ path: "guide.md", content: "Guide" }])
  } finally {
    db.close()
  }
})
