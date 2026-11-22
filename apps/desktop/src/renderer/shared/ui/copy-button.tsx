import { isNull } from "@vex/core/shared/guards"
import { useEffect, useRef, useState } from "react"

import { CheckIcon, CopyIcon } from "@/shared/ui/icons"

import { Button } from "./button"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

/** Copies `text` with brief feedback; `presentation="label"` also renders the accessible name. */
export function CopyButton({
  text,
  label,
  presentation = "icon",
  className,
}: {
  text: string
  label: string
  presentation?: "icon" | "label"
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (!isNull(timerRef.current)) {
        window.clearTimeout(timerRef.current)
      }
    },
    [],
  )

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Clipboard access denied: the button simply stays in its resting state.
      return
    }

    setCopied(true)

    if (!isNull(timerRef.current)) {
      window.clearTimeout(timerRef.current)
    }

    timerRef.current = window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size={presentation === "label" ? "xs" : "icon-xs"}
            className={className}
            onClick={() => void copy()}
            aria-label={copied ? "Copied" : label}
          />
        }
      >
        {copied ? (
          <CheckIcon aria-hidden="true" className="size-3" />
        ) : (
          <CopyIcon aria-hidden="true" className="size-3" />
        )}
        {presentation === "label" ? <span>{copied ? "Copied" : label}</span> : null}
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : label}</TooltipContent>
    </Tooltip>
  )
}
