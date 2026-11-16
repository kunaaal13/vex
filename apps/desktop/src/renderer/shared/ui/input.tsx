// Text field as a single <input>, with an inset focus outline visible inside clipped containers.

import { cn } from "cn"
import type * as React from "react"

/** Single-line text field. */
function Input({ className, type, autoComplete = "off", ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      // Browser autofill is off unless a field asks for it (sign-in passes "email" etc.); so are
      // autocorrect, capitalising and spellcheck, which rewrite names and commands.
      autoComplete={autoComplete}
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-[8px] border border-border bg-background px-3 py-1.5 font-sans text-md text-foreground transition-colors placeholder:text-muted-foreground/72 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-64 aria-invalid:border-destructive/36 sm:h-7 pointer-coarse:min-h-11 dark:bg-control/32 file:me-3 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-foreground [&::-webkit-search-cancel-button]:appearance-none",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
