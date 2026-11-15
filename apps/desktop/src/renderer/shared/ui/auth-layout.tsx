import type { ReactNode } from "react"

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
  description: string
  children: ReactNode
  footer: ReactNode
}) {
  return (
    <main className="relative grid min-h-svh place-items-center overflow-hidden px-6 pt-16 pb-24">
      {/* No title bar on this page: the top strip drags the window. */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-11 [-webkit-app-region:drag]" />
      <div className="grid w-full max-w-sm gap-9">
        <div className="grid justify-items-center gap-9">
          <div className="auth-enter [--auth-step:0]">
            <span className="sr-only">Vex</span>
            <VexLockup className="h-7 w-auto" />
          </div>
          <header className="auth-enter grid justify-items-center gap-2 text-center [--auth-step:1]">
            <h1 className="font-display text-[2rem] leading-[1.1] font-medium tracking-[-0.025em] text-balance">
              {title}
            </h1>
            <p className="max-w-[40ch] text-sm leading-normal text-balance text-muted-foreground">
              {description}
            </p>
          </header>
        </div>
        <div className="grid gap-6">
          <div className="auth-enter [--auth-step:2]">{children}</div>
          <p className="auth-enter text-center text-md text-muted-foreground [--auth-step:3]">
            {footer}
          </p>
        </div>
      </div>
      <footer className="auth-enter absolute inset-x-0 bottom-8 grid justify-items-center gap-1 px-6 text-center [--auth-step:4]">
        <p className="text-xs leading-normal text-muted-foreground/70">Your team, ready to act.</p>
      </footer>
    </main>
  )
}
