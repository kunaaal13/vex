import { app } from "electron"

/**
 * The name people see: Vex, and "Vex Dev" in development. The internal name matches it (see
 * `app-identity.ts`); the data folder moves separately (see `adoptPreviousDataFolder` in main.ts).
 */
export const APP_DISPLAY_NAME = app.isPackaged ? "Vex" : "Vex Dev"
