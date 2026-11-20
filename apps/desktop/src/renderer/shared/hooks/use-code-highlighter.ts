import type { CodeHighlighterPlugin } from "@pierre/words/react"
import { useEffect, useState, useSyncExternalStore } from "react"

import { loadedHighlighter, loadHighlighter } from "@/shared/lib/code-highlighter"
import { currentCodeTheme, subscribeCodeTheme } from "@/shared/lib/code-theme"

/**
 * The chat code highlighter in the chosen code theme. Undefined until the first one loads; on a
 * theme change the previous one stays until the new one is ready, so code never flashes plain.
 */
export function useCodeHighlighter(): CodeHighlighterPlugin | undefined {
  const theme = useSyncExternalStore(subscribeCodeTheme, currentCodeTheme)

  const [arrived, setArrived] = useState<CodeHighlighterPlugin | undefined>(undefined)

  const loaded = loadedHighlighter(theme)

  useEffect(() => {
    if (loaded) return undefined

    let live = true

    async function load() {
      const plugin = await loadHighlighter(theme)

      if (live && plugin) setArrived(plugin)
    }

    void load()

    return () => {
      live = false
    }
  }, [theme, loaded])

  return loaded ?? arrived
}
