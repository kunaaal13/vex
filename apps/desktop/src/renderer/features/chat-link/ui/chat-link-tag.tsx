import type { ChatLink } from "@vex/core/chat/links-schema"
import { cn } from "cn"
import { useState } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { Button } from "@/shared/ui/button"
import { ExternalLink, GitPullRequest, Loader2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { Switch } from "@/shared/ui/switch"
import { IconTooltip } from "@/shared/ui/tooltip"

import { linkLook } from "../model/link-health"

/** How many fix tries Auto-fix CI makes in a row (the server's `MAX_FIX_ATTEMPTS`). */
const FIX_TRIES = 3

/**
 * The chat header's link tag: the pull request or issue this chat follows, its dot coloured by
 * health, opening details, Auto-fix CI and Unlink. With no link, a small button to paste one.
 * Events about the item (a failed check, a review, a maintainer's comment) wake this chat.
 */
export function ChatLinkTag({
  botId,
  threadId,
  link,
}: {
  botId: number
  threadId: number
  link: ChatLink | null
}) {
  const agent = useBotCommands(botId)
  const [open, setOpen] = useState(false)

  const save = useActionMutation({
    mutationFn: (url: string) => agent.call("linkChat", [{ threadId, url }]),
    onSuccess: () => setOpen(false),
    errorMessage: "Could not link that address",
  })
  const unlink = useActionMutation({
    mutationFn: () => agent.call("unlinkChat", [{ threadId }]),
    onSuccess: () => setOpen(false),
    errorMessage: "Could not unlink it",
  })
  const autoFix = useActionMutation({
    mutationFn: (on: boolean) => agent.call("setChatAutoFix", [{ threadId, on }]),
    errorMessage: "Could not change Auto-fix CI",
  })

  const look = link ? linkLook(link) : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {link && look ? (
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="max-w-48 gap-1.5 text-muted-foreground hover:text-foreground"
              aria-label={`${link.ref}: ${look.label}`}
              title={`${link.ref}: ${look.label}`}
            />
          }
        >
          <span className={cn("size-2 shrink-0 rounded-full", look.dot)} aria-hidden="true" />
          <span className="truncate tabular-nums">{link.ref}</span>
        </PopoverTrigger>
      ) : (
        <IconTooltip label="Link a pull request or issue" side="bottom">
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label="Link a pull request or issue"
              />
            }
          >
            <GitPullRequest aria-hidden="true" />
          </PopoverTrigger>
        </IconTooltip>
      )}
      <PopoverContent align="end" className="w-80 gap-3 p-3">
        {link && look ? (
          <LinkDetails
            link={link}
            label={look.label}
            busy={autoFix.isPending || unlink.isPending}
            onAutoFix={(on) => autoFix.mutate(on)}
            onUnlink={() => unlink.mutate()}
          />
        ) : null}
        <LinkForm
          replacing={link !== null}
          busy={save.isPending}
          onSubmit={(url) => save.mutate(url)}
        />
      </PopoverContent>
    </Popover>
  )
}

/** What the tag says about its item, Auto-fix CI for a pull request, and Unlink. */
function LinkDetails({
  link,
  label,
  busy,
  onAutoFix,
  onUnlink,
}: {
  link: ChatLink
  label: string
  busy: boolean
  onAutoFix: (on: boolean) => void
  onUnlink: () => void
}) {
  return (
    <div className="grid gap-2">
      <div className="grid gap-0.5">
        <a
          href={link.url}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-0 items-center gap-1 rounded-sm text-sm font-medium underline underline-offset-3 focus-visible:focus-ring"
        >
          <span className="min-w-0 break-all">{link.ref}</span>
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </a>
        {link.title ? <p className="text-xs leading-relaxed break-words">{link.title}</p> : null}
        <p className="text-xs leading-relaxed text-muted-foreground">{label}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {link.source === "branch" ? "Found from this chat's branch. " : ""}A failed check, a
          review, or a comment from someone with write access wakes this chat.
        </p>
      </div>
      {link.kind === "github_pr" ? (
        <div className="flex items-start justify-between gap-3">
          <div className="grid gap-0.5">
            <Label htmlFor="chat-auto-fix">Auto-fix CI</Label>
            <p className="text-xs leading-relaxed text-muted-foreground">
              When a check fails and the chat is idle, the bot fixes it and pushes, up to{" "}
              {FIX_TRIES} tries in a row. It never merges.
              {link.autoFix && link.fixAttempts > 0 ? ` Tries so far: ${link.fixAttempts}.` : ""}
            </p>
          </div>
          <Switch
            id="chat-auto-fix"
            checked={link.autoFix}
            disabled={busy}
            onCheckedChange={onAutoFix}
          />
        </div>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-start text-muted-foreground hover:text-destructive"
        disabled={busy}
        onClick={onUnlink}
      >
        Unlink
      </Button>
    </div>
  )
}

/** Paste a pull request or issue address to follow it. */
function LinkForm({
  replacing,
  busy,
  onSubmit,
}: {
  replacing: boolean
  busy: boolean
  onSubmit: (url: string) => void
}) {
  const [url, setUrl] = useState("")

  return (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()

        if (url.trim()) onSubmit(url.trim())
      }}
    >
      <Label htmlFor="chat-link-url">
        {replacing ? "Follow something else" : "Follow a pull request or issue"}
      </Label>
      <div className="flex gap-1.5">
        <Input
          id="chat-link-url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://github.com/owner/repo/pull/12"
          inputMode="url"
          readOnly={busy}
        />
        <Button type="submit" size="sm" disabled={busy || !url.trim()}>
          {busy ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : null}
          Link
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        A GitHub pull request or issue, or a Linear issue. Events reach this chat through a webhook
        with the GitHub or Linear preset on any of your bots.
      </p>
    </form>
  )
}
