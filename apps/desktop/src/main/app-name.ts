import { app } from "electron"

/**
 * The name people see: Vex, and "Vex Dev" in development. The internal app name stays Kriyabot
 * for safeStorage; the data folder moves separately (see `adoptPreviousDataFolder` in main.ts).
 */
export const APP_DISPLAY_NAME = app.isPackaged ? "Vex" : "Vex Dev"
