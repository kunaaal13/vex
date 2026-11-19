import { lazy } from "react"

export { type ChangesPatchLoader, type ChangesScope } from "./model/use-changes-patch"

export type { ChangesTarget } from "./ui/changes-panel"

export { TurnChanges } from "./ui/turn-changes"

/** Loads the viewer, parser and file tree when the user opens a change set. */
export const ChangesPanel = lazy(() =>
  import("./ui/changes-panel").then(({ ChangesPanel }) => ({ default: ChangesPanel })),
)
