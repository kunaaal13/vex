import { app } from "electron"

/**
 * The name people see: Vex, and "Vex Dev" in development. `app.getName()` matches it, and the data
 * folder moves with it (see `adoptPreviousDataFolder` in main.ts).
 */
export const APP_DISPLAY_NAME = app.isPackaged ? "Vex" : "Vex Dev"
