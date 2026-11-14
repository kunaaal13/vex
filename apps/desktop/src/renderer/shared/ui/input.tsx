// Text field as a single <input>. Focus darkens the border to 30% ink instead of drawing a ring;
// dark mode adds a faint fill.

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
        "h-9 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-1.5 font-sans text-md text-foreground transition-colors outline-none placeholder:text-muted-foreground/72 focus-visible:border-foreground/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-64 aria-invalid:border-destructive/36 focus-visible:aria-invalid:border-destructive/64 sm:h-8 dark:bg-control/32 file:me-3 file:border-0 file:bg-transparent file:text-xs file:font-medium file:text-foreground [&::-webkit-search-cancel-button]:appearance-none",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
