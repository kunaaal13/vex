import { useEffect } from "react"

import { useHubActions } from "@/shared/api/hub"

import { startGreetingSession } from "../model/greeting-context"

/** Retire contextual greeting work and cached classifications when leaving the account. */
export function GreetingSession() {
  const { userId } = useHubActions()

  useEffect(() => startGreetingSession(userId), [userId])

  return null
}
