import { isTyping, matchesHotkey, parseHotkey } from "@/shared/lib/hotkeys"

import { useEventListener } from "./use-event-listener"

/**
 * Calls `handler` when `combo` is pressed (`"mod+j"`, `"escape"`, `"shift+mod+k"`), preventing the
 * browser's default. Plain keys are ignored while typing in a field unless `whileTyping`; combos
 * with `mod` always fire. `enabled: false` turns it off.
 */
export function useHotkey(
  combo: string,
  handler: (event: KeyboardEvent) => void,
  { enabled = true, whileTyping = false }: { enabled?: boolean; whileTyping?: boolean } = {},
): void {
  const needsMod = parseHotkey(combo).mod

  useEventListener(
    "keydown",
    (event) => {
      if (!matchesHotkey(event, combo) || event.isComposing) return

      if (!needsMod && !whileTyping && isTyping(event.target)) return

      event.preventDefault()
      handler(event)
    },
    { enabled },
  )
}
