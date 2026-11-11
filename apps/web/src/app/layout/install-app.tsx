import { Download, Share, SquarePlus } from "lucide-react"
import { useEffect } from "react"

import { useInstallApp } from "@/shared/hooks/use-install-app"
import { promptInstall, registerServiceWorker } from "@/shared/lib/install-app"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu"

/** Registers the service worker once the signed-in app loads, so browsers can offer the install. */
export function useServiceWorker(): void {
  useEffect(() => {
    registerServiceWorker()
  }, [])
}

/**
 * "Install app" in the account menu: the browser's prompt where it has one, or (through
 * `onShowSteps`, since the menu closes) the Share → Add to Home Screen steps on iPhone and iPad.
 * Hidden once installed, or where neither works.
 */
export function InstallAppItem({ onShowSteps }: { onShowSteps: () => void }) {
  const install = useInstallApp()

  if (install.kind === "installed" || install.kind === "unavailable") return null

  return (
    <DropdownMenuItem
      className="h-8 gap-2.5"
      onSelect={() => {
        if (install.kind === "prompt") void promptInstall()
        else onShowSteps()
      }}
    >
      <Download aria-hidden="true" className="text-muted-foreground" />
      Install app
    </DropdownMenuItem>
  )
}

/** Safari has no install button: the two taps that add Kriya to the Home Screen. */
export function IosInstallSteps({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Install Kriya</DialogTitle>
          <DialogDescription>
            Add it to your Home Screen to open it like an app and get approvals as notifications.
          </DialogDescription>
        </DialogHeader>
        <ol className="grid gap-3 text-sm">
          <li className="flex items-center gap-3">
            <Share className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Tap Share in Safari&rsquo;s toolbar.
          </li>
          <li className="flex items-center gap-3">
            <SquarePlus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Choose Add to Home Screen, then Add.
          </li>
        </ol>
      </DialogContent>
    </Dialog>
  )
}
