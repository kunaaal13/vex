import { REVIEW_LAST_ANSWER } from "@vex/core/chat/second-opinion"
import type { Bot } from "@vex/core/protocol/hub-socket"
import { useId, useState } from "react"

import { type ModelChoice, ModelPicker, PICKER_ENGINES } from "@/features/model-picker"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { Textarea } from "@/shared/ui/textarea"

import type { SecondOpinionRequest } from "../model/second-opinion"

/** The guest the dialog opens on: the first other bot, else this one (on another model). */
function firstGuest(host: Bot, bots: readonly Bot[]): Bot {
  return bots.find((bot) => bot.id !== host.id) ?? host
}

/** The line under the model picker: what the pick means, or what to change. */
function modelNote(host: Bot, guest: Bot, own: boolean): string {
  if (!own) return "Only for this second opinion."

  if (guest.id === host.id) return `Pick another engine or model to ask ${host.name} itself.`

  return `${guest.name}'s own model.`
}

/**
 * Picks the guest for a second opinion: one of the user's bots, on its own engine and model or
 * another one. This bot can be its own guest on another model. The question comes from the
 * composer; without one the guest reviews the last answer.
 */
export function SecondOpinionDialog({
  open,
  host,
  bots,
  question,
  onStart,
  onCancel,
}: {
  open: boolean
  host: Bot
  /** The user's bots that can be a guest (Vector is not one). */
  bots: readonly Bot[]
  /** What the composer held when the dialog opened. */
  question: string
  onStart: (request: SecondOpinionRequest) => void
  onCancel: () => void
}) {
  const [guestId, setGuestId] = useState(() => firstGuest(host, bots).id)
  // Null: the guest's own engine and model.
  const [choice, setChoice] = useState<ModelChoice | null>(null)
  const modelId = useId()
  const questionId = useId()
  // The composer's text, without the `/…` that opened this dialog; the user can change it here.
  const [draft, setDraft] = useState(() => question.replace(/^\/\S*\s*/, ""))

  const guest = bots.find((bot) => bot.id === guestId) ?? host
  const engineId = choice?.engineId ?? guest.engineId
  const model = choice?.model ?? guest.model
  const own = engineId === guest.engineId && model === guest.model
  const blocked = guest.id === host.id && own
  const asked = draft.trim()

  const options = bots.map((bot) => ({
    value: String(bot.id),
    label: bot.id === host.id ? `${bot.name} (this bot)` : bot.name,
  }))

  function start() {
    onStart({
      guestBotId: guest.id,
      engineId: own ? null : engineId,
      model: own ? null : model,
      question: asked,
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Second opinion</DialogTitle>
          <DialogDescription>
            A guest reads this chat and answers once, then {host.name} responds. The guest can read
            but not change anything. Continue for another round, or close to keep the conclusions.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Guest</Label>
            <Select
              value={String(guest.id)}
              items={options}
              onValueChange={(value) => {
                if (value === null) return

                setGuestId(Number(value))
                setChoice(null)
              }}
            >
              <SelectTrigger aria-label="Guest">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={modelId}>Engine and model</Label>
            <ModelPicker
              id={modelId}
              engines={PICKER_ENGINES}
              engineId={engineId}
              model={model}
              onChange={setChoice}
            />
            <p className="text-2xs text-muted-foreground">{modelNote(host, guest, own)}</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={questionId}>Question</Label>
            <Textarea
              id={questionId}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={REVIEW_LAST_ANSWER}
              maxLength={4000}
              className="max-h-40 min-h-16 text-sm"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={blocked} onClick={start}>
            Ask {guest.name}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
