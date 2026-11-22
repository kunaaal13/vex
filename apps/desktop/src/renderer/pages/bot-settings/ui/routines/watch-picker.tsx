import { cn } from "cn"

import { Button } from "@/shared/ui/button"
import { ChevronDown, Eye } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { PILL } from "@/shared/ui/setting-pill"

import { fromWatchDraft, type WatchDraft, watchLabel } from "../../model/routine-draft"

const WATCH_KINDS: { value: WatchDraft["kind"]; label: string }[] = [
  { value: "none", label: "Nothing (run every time)" },
  { value: "url", label: "A web page" },
  { value: "command", label: "A command's output" },
]

/** The watch pill: with a page or a command, a run happens only when it changed since the last check. */
export function WatchPicker({
  value,
  onChange,
}: {
  value: WatchDraft
  onChange: (draft: WatchDraft) => void
}) {
  const watch = fromWatchDraft(value)

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button type="button" variant="ghost" className={cn(PILL, watch && "text-foreground")} />
        }
      >
        <Eye aria-hidden="true" />
        {watch ? `Watching ${watchLabel(watch)}` : "Watch something"}
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-96 max-w-[calc(100vw-2rem)] gap-3">
        <div className="grid gap-2">
          <Label htmlFor="routine-watch-kind">Run only when this changes</Label>
          <Select
            value={value.kind}
            items={WATCH_KINDS}
            onValueChange={(next) => {
              const picked = WATCH_KINDS.find((option) => option.value === next)

              if (picked) onChange({ ...value, kind: picked.value })
            }}
          >
            <SelectTrigger id="routine-watch-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WATCH_KINDS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {value.kind === "url" ? (
          <Input
            aria-label="Page URL"
            type="url"
            value={value.url}
            onChange={(event) => onChange({ ...value, url: event.target.value })}
            placeholder="https://example.com/changelog"
          />
        ) : null}
        {value.kind === "command" ? (
          <Input
            aria-label="Command"
            value={value.command}
            onChange={(event) => onChange({ ...value, command: event.target.value })}
            placeholder="git -C repo log -1 --oneline"
            className="font-mono"
          />
        ) : null}
        <p className="text-xs text-muted-foreground">
          {value.kind === "command"
            ? "Runs in your sandbox, in this bot's folder, before each scheduled run (60 s limit). The bot runs only when the output changed, and gets what changed."
            : "Each scheduled run checks first and skips the bot if nothing changed. The bot gets what changed with your prompt."}
        </p>
      </PopoverContent>
    </Popover>
  )
}
