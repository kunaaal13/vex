import { z } from "zod"

const Settings = z.object({
  appId: z.string().regex(/^\d+$/),
  appSlug: z.string().regex(/^[a-z0-9-]+$/),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  privateKey: z.string().min(1),
  webhookSecret: z.string().min(1),
})

/** The app is available only when its complete server-side configuration is present. */
export function githubApp(env: Env) {
  const settings = Settings.safeParse({
    appId: env.GITHUB_APP_ID,
    appSlug: env.GITHUB_APP_SLUG,
    clientId: env.GITHUB_APP_CLIENT_ID,
    clientSecret: env.GITHUB_APP_CLIENT_SECRET,
    privateKey: env.GITHUB_APP_PRIVATE_KEY,
    webhookSecret: env.GITHUB_APP_WEBHOOK_SECRET,
  })

  return settings.success ? settings.data : null
}
