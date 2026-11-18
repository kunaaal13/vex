/**
 * The app's internal identity: Electron derives the keychain entry (`<name> Safe Storage`), the
 * log folder and the protocol data from it. Vex in a packaged build, so macOS asks for "Vex Safe
 * Storage" and not the "Kriyabot" entry this app used to create.
 */
export function appIdentity(packaged: boolean): string {
  return packaged ? "Vex" : "Vex Dev"
}
