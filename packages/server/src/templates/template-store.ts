import { BotTemplate } from "@vex/core/templates/template-schema"
import { PUBLISHED_PREFIX } from "@vex/core/templates/template-snapshot"
import { and, desc, eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { user } from "../database/d1/auth"
import { type BotTemplateRow, botTemplates } from "../database/d1/templates"

/** A published template as D1 keeps it: the template plus who published it from which bot. */
export interface PublishedTemplate {
  template: BotTemplate
  creatorUserId: string
  sourceBotId: number
  updatedAt: number
}

/** Rows whose JSON no longer parses (an older shape) are skipped rather than failing the list. */
function toPublished(row: BotTemplateRow): PublishedTemplate[] {
  let json: unknown

  try {
    json = JSON.parse(row.template)
  } catch {
    return []
  }

  const parsed = BotTemplate.safeParse(json)

  if (!parsed.success) return []

  // The row's columns win over the JSON copy: they are what the creator's updates write.
  const template = { ...parsed.data, id: row.id, creator: row.creatorName }

  return [
    {
      template,
      creatorUserId: row.creatorUserId,
      sourceBotId: row.sourceBotId,
      updatedAt: row.updatedAt.getTime(),
    },
  ]
}

/** Every template published on this instance, newest first. */
export async function listPublishedTemplates(db: D1Database): Promise<PublishedTemplate[]> {
  const rows = await drizzle(db).select().from(botTemplates).orderBy(desc(botTemplates.updatedAt))

  return rows.flatMap(toPublished)
}

/** One published template, or null. */
export async function publishedTemplate(
  db: D1Database,
  id: string,
): Promise<PublishedTemplate | null> {
  const [row] = await drizzle(db).select().from(botTemplates).where(eq(botTemplates.id, id))

  return row ? (toPublished(row)[0] ?? null) : null
}

/** The template a user published from one of their bots, or null. */
export async function templateOfBot(
  db: D1Database,
  creatorUserId: string,
  sourceBotId: number,
): Promise<PublishedTemplate | null> {
  const [row] = await drizzle(db)
    .select()
    .from(botTemplates)
    .where(
      and(eq(botTemplates.creatorUserId, creatorUserId), eq(botTemplates.sourceBotId, sourceBotId)),
    )

  return row ? (toPublished(row)[0] ?? null) : null
}

/** The display name a user publishes under: their account name, else the part of their email before @. */
export async function creatorName(db: D1Database, userId: string): Promise<string> {
  const [row] = await drizzle(db)
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))

  const name = row?.name.trim()

  if (name) return name.slice(0, 80)

  return row?.email.split("@")[0]?.slice(0, 80) ?? "Someone"
}

/**
 * Publishes a bot as a template, or updates the creator's earlier publish of the same bot (same
 * id, new content). `build` gets the id to use. Returns what was stored.
 */
export async function savePublishedTemplate(
  db: D1Database,
  input: {
    creatorUserId: string
    sourceBotId: number
    build: (id: string) => BotTemplate
  },
): Promise<PublishedTemplate> {
  const existing = await templateOfBot(db, input.creatorUserId, input.sourceBotId)
  const id = existing?.template.id ?? `${PUBLISHED_PREFIX}${crypto.randomUUID()}`
  const template = BotTemplate.parse(input.build(id))
  const now = new Date()

  // A concurrent first publish may have inserted the row under another id. The row's id stays,
  // and the update rewrites the JSON's id to it in the same statement.
  const [row] = await drizzle(db)
    .insert(botTemplates)
    .values({
      id,
      creatorUserId: input.creatorUserId,
      creatorName: template.creator,
      sourceBotId: input.sourceBotId,
      name: template.name,
      category: template.category,
      template: JSON.stringify(template),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [botTemplates.creatorUserId, botTemplates.sourceBotId],
      set: {
        creatorName: template.creator,
        name: template.name,
        category: template.category,
        template: sql`json_set(excluded.template, '$.id', ${botTemplates.id})`,
        updatedAt: now,
      },
    })
    .returning({ id: botTemplates.id })

  return {
    template: { ...template, id: row?.id ?? id },
    creatorUserId: input.creatorUserId,
    sourceBotId: input.sourceBotId,
    updatedAt: now.getTime(),
  }
}

/** Removes a published template. Only its creator can; returns false when nothing of theirs matched. */
export async function unpublishTemplate(
  db: D1Database,
  id: string,
  creatorUserId: string,
): Promise<boolean> {
  const removed = await drizzle(db)
    .delete(botTemplates)
    .where(and(eq(botTemplates.id, id), eq(botTemplates.creatorUserId, creatorUserId)))
    .returning({ id: botTemplates.id })

  return removed.length > 0
}
