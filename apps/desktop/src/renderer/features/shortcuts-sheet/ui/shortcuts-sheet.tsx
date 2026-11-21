import { useHotkey } from "@/shared/hooks/use-hotkey"
import { desktopBridge } from "@/shared/lib/desktop"
import { keyLabels, SHORTCUT_GROUPS } from "@/shared/lib/shortcuts"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Kbd, KbdGroup } from "@/shared/ui/kbd"

/** Whether to show ⌘ (macOS) rather than Ctrl. */
export function isMacKeyboard(): boolean {
  const platform = desktopBridge()?.platform

  if (platform) return platform === "darwin"

  return typeof navigator !== "undefined" && /mac/i.test(navigator.platform)
}

/**
 * The keyboard cheat sheet: ⌘/ (or ? outside a text field) opens it from anywhere. The owner
 * holds `open`, so the command palette can open it too. Keyboard-summoned, so it opens instantly.
 */
export function ShortcutsSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const mac = isMacKeyboard()

  useHotkey("mod+/", () => onOpenChange(!open))
  useHotkey("shift+?", () => onOpenChange(true))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent instant className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Press {mac ? "⌘/" : "Ctrl+/"} or ? to open this list.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="grid content-start gap-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">{group.title}</h3>
              <ul className="grid gap-1">
                {group.shortcuts.map((shortcut) => (
                  <li
                    key={shortcut.label}
                    className="flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="min-w-0">{shortcut.label}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {shortcut.keys.map((combo, index) => (
                        <span key={combo} className="flex items-center gap-1">
                          {index > 0 ? (
                            <span className="text-2xs text-muted-foreground">or</span>
                          ) : null}
                          <KbdGroup>
                            {keyLabels(combo, mac).map((key) => (
                              <Kbd key={key}>{key}</Kbd>
                            ))}
                          </KbdGroup>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
