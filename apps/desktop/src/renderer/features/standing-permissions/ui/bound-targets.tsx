import type { StandingPermission } from "@vex/core/protocol/permissions"
import { useState } from "react"

import { Badge } from "@/shared/ui/badge"

/** Targets shown on one rule row before the rest are counted, so a long list stays one line. */
const MAX_SHOWN_TARGETS = 3

/** What a saved rule is bound to, so the row shows the wall the gate actually holds. */
export function BoundTargets({ rule }: { rule: StandingPermission }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? rule.targetGlobs : rule.targetGlobs.slice(0, MAX_SHOWN_TARGETS)
  const rest = rule.targetGlobs.slice(shown.length)

  if (rule.targetGlobs.length === 0) return null

  return (
    <>
      {shown.map((glob) => (
        <Badge key={glob} variant="outline" size="sm" className="max-w-full">
          <span className="min-w-0 break-all whitespace-normal" title={glob}>
            {glob}
          </span>
        </Badge>
      ))}
      {rest.length > 0 ? (
        <Badge
          variant="outline"
          size="sm"
          render={
            <button
              type="button"
              className="focus-visible:focus-ring pointer-coarse:min-h-11"
              title={rest.join(", ")}
              aria-label={`Show the ${rest.length} more targets: ${rest.join(", ")}`}
              onClick={() => setExpanded(true)}
            />
          }
        >
          +{rest.length}
        </Badge>
      ) : null}
    </>
  )
}
