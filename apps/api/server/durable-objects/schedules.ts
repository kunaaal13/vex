import { hasKey, isFn } from "@vex/core/shared/guards"

/** The part of an agent's scheduler that `cancelOrphanSchedules` uses. */
interface Scheduling {
  getSchedules(): { id: string; callback: string }[]
  cancelSchedule(id: string): Promise<boolean>
}

/**
 * Cancels the schedules whose callback is no longer a method of `agent` (renamed or removed in a
 * later version). The agents SDK only logs "callback … not found" for those, and a recurring one
 * keeps firing forever.
 */
export async function cancelOrphanSchedules(agent: Scheduling): Promise<void> {
  for (const task of agent.getSchedules()) {
    if (hasKey(agent, task.callback) && isFn(agent[task.callback])) continue

    await agent.cancelSchedule(task.id)
  }
}
