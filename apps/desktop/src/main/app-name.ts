import { app } from "electron"

/**
 * The name people see: Kriya, and "Kriya Dev" in development. `app.getName()` stays "Kriyabot" on
 * purpose (data folder, logs and the keychain item are keyed by it; see main.ts).
 */
export const APP_DISPLAY_NAME = app.isPackaged ? "Kriya" : "Kriya Dev"
