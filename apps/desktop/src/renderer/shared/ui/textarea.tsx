// Textarea as a single <textarea>.

import { cn } from "cn"
import type * as React from "react"

/** Multi-line text field that grows with its content. */
function Textarea({ className, autoComplete = "off", ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      // No autofill, autocorrect or spellcheck: they rewrite names, commands and code.
      autoComplete={autoComplete}
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      data-slot="textarea"
      className={cn(
        "field-sizing-content flex min-h-17.5 w-full resize-none rounded-[8px] border border-border bg-background px-[calc(--spacing(3)-1px)] py-[calc(--spacing(1.5)-1px)] font-sans text-md text-foreground transition-colors placeholder:text-muted-foreground/72 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-64 aria-invalid:border-destructive/36 max-sm:min-h-20.5 dark:bg-control/32",
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
