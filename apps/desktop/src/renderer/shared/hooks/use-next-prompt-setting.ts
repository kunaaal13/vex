import { z } from "zod"

import { useStoredState } from "./use-stored-state"

/** Whether the composer suggests a next prompt after a reply, remembered on this device. */
export function useNextPromptSetting(): [boolean, (on: boolean) => void] {
  return useStoredState("kriyabot-next-prompt", z.boolean(), true)
}
