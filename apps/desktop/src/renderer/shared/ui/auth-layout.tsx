import { cn } from "cn"
import type { ReactNode } from "react"

import { AmbientBackground } from "./effects/ambient-background"
import { DISPLAY_TITLE } from "./page-header"
import { VexLockup } from "./vex-lockup"

/**
 * The frame for sign-in and sign-up: identity, title, form and switch link in one column.
 */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string
  description?: string
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden px-6 pt-16 pb-16">
      <AmbientBackground />
      {/* No title bar on this page: the top strip drags the window. */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-11 [-webkit-app-region:drag]" />
      <div className="relative grid w-full max-w-sm gap-9">
        <div className="grid justify-items-center gap-9">
          <div className="auth-enter [--auth-step:0]">
            <span className="sr-only">Vex</span>
            <VexLockup />
          </div>
          <header className="auth-enter grid justify-items-center gap-2 text-center [--auth-step:1]">
            <h1 className={cn(DISPLAY_TITLE, "text-4xl")}>{title}</h1>
            {description ? (
              <p className="max-w-[40ch] text-sm leading-normal text-balance text-muted-foreground">
                {description}
              </p>
            ) : null}
          </header>
        </div>
        <div className="grid gap-2">
          <div className="auth-enter [--auth-step:2]">{children}</div>
          <p className="auth-enter text-center text-sm text-muted-foreground [--auth-step:3]">
            {footer}
          </p>
        </div>
      </div>
    </main>
  )
}
