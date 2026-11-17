import type { Role } from "@vex/core/protocol/roles"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"

import { user } from "../database/d1/auth"
import { invites, userRoles } from "../database/d1/membership"

const INVITERS: ReadonlySet<Role> = new Set(["owner", "admin"])

/** 20 random bytes, base64url: unguessable and safe to paste in a URL. */
function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20))

  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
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

export async function roleOf(db: D1Database, userId: string): Promise<Role | null> {
  const [row] = await drizzle(db)
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, userId))
    .limit(1)

  return row?.role ?? null
}

/** Owners and admins mint invites; `email` locks the invite to one address. Returns the code, or null when not allowed. */
export async function createInvite(
  db: D1Database,
  input: { createdBy: string; email?: string },
): Promise<string | null> {
  const role = await roleOf(db, input.createdBy)

  if (!role || !INVITERS.has(role)) return null

  const code = newInviteCode()

  await drizzle(db)
    .insert(invites)
    .values({ code, createdBy: input.createdBy, email: input.email?.trim().toLowerCase() ?? null })

  return code
}
