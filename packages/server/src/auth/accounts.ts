import type { Role } from "@vex/core/auth/roles"
import { and, eq, isNull, notInArray, or } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { user } from "../database/d1/auth"
import { userRoles } from "../database/d1/membership"

/** Whether this account id names a user the instance provisioned. */
export async function accountExists(db: D1Database, userId: string): Promise<boolean> {
  const [row] = await drizzle(db)
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)

  return Boolean(row)
}

/** The user's display name, or null when they are gone. */
export async function nameOf(db: D1Database, userId: string): Promise<string | null> {
  const [row] = await drizzle(db)
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)

  return row?.name ?? null
}

/** Set a local account's display name; false when no account has this id. */
export async function setAccountName(
  db: D1Database,
  userId: string,
  name: string,
): Promise<boolean> {
  const updated = await drizzle(db)
    .update(user)
    .set({ name })
    .where(eq(user.id, userId))
    .returning({ id: user.id })
    .get()

  return Boolean(updated)
}

/** Resume or close setup without allowing an older tab to reopen it. */
export async function saveOnboarding(
  db: D1Database,
  userId: string,
  onboarding: Exclude<typeof user.$inferSelect.onboarding, "pending" | null>,
  name?: string,
): Promise<void> {
  await drizzle(db)
    .update(user)
    .set({ onboarding, name })
    .where(
      and(
        eq(user.id, userId),
        or(isNull(user.onboarding), notInArray(user.onboarding, ["complete", "skipped"])),
      ),
    )
    .run()
}

export async function roleOf(db: D1Database, userId: string): Promise<Role | null> {
  const [row] = await drizzle(db)
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, userId))
    .limit(1)

  return row?.role ?? null
}
