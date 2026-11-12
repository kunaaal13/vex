import { defineConfig } from "drizzle-kit"

// Generates D1 migrations only; `wrangler d1 migrations apply` runs them (apps/api/wrangler.jsonc points here).
export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/d1/auth.ts", "./src/d1/membership.ts", "./src/d1/templates.ts"],
  out: "./migrations",
})
