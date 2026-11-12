import { useBlocker } from "@tanstack/react-router"

import { useAlert } from "@/shared/ui/alert"

/** Protects an editor's local draft during navigation and browser reload/close. */
export function useUnsavedChanges(dirty: boolean) {
  const alert = useAlert()

  useBlocker({
    enableBeforeUnload: dirty,
    shouldBlockFn: async () => {
      if (!dirty) return false

      const discard = await alert.confirm({
        title: "Discard unsaved changes?",
        description: "Your draft has not been saved.",
        confirmLabel: "Discard changes",
        destructive: true,
      })

      return !discard
    },
  })
}
