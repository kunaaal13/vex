import { isString } from "@vex/core/shared/guards"
import { createContext, type FormEvent, type ReactNode, use, useState } from "react"

import { formText } from "@/shared/lib/form-data"

import { Button } from "./button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog"
import { Input } from "./input"
import { Label } from "./label"

/** A yes/no question, e.g. before deleting something. */
export interface ConfirmOptions {
  title: string
  description?: ReactNode
  /** The action as verb and object ("Delete bot"); a dialog never answers "OK". */
  confirmLabel: string
  cancelLabel?: string
  /** A destructive action: the confirm button is red. */
  destructive?: boolean
}

/** A question with a one-line text answer, e.g. a new name. */
export interface PromptOptions {
  title: string
  description?: ReactNode
  label?: string
  defaultValue?: string
  placeholder?: string
  /** The action as a verb ("Rename"); "Save" when omitted. */
  confirmLabel?: string
  /** The longest answer accepted; the field stops there instead of failing after submit. */
  maxLength?: number
}

type Request =
  | { kind: "confirm"; options: ConfirmOptions; resolve: (answer: boolean) => void }
  | { kind: "prompt"; options: PromptOptions; resolve: (answer: string | null) => void }

interface Alert {
  /** Resolves true when the user confirms, false when they cancel or close. */
  confirm: (options: ConfirmOptions) => Promise<boolean>
  /** Resolves the trimmed text, or null when they cancel, close or leave it empty. */
  prompt: (options: PromptOptions) => Promise<string | null>
}

const AlertContext = createContext<Alert | null>(null)

/** In-app confirm and prompt dialogs, in place of `window.confirm` and `window.prompt`. */
export function useAlert(): Alert {
  const alert = use(AlertContext)

  if (!alert) throw new Error("useAlert needs an <AlertProvider> above it")

  return alert
}

/** Hosts the one dialog `useAlert` opens. Mount once, near the app root. */
export function AlertProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null)

  const [alert] = useState<Alert>(() => ({
    confirm: (options) =>
      new Promise<boolean>((resolve) => setRequest({ kind: "confirm", options, resolve })),
    prompt: (options) =>
      new Promise<string | null>((resolve) => setRequest({ kind: "prompt", options, resolve })),
  }))

  /** Answers the open request and closes it. Cancel answers false or null. */
  function settle(answer: boolean | string | null) {
    if (request?.kind === "confirm") request.resolve(answer === true)

    if (request?.kind === "prompt") request.resolve(isString(answer) ? answer : null)

    setRequest(null)
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (request?.kind === "confirm") {
      settle(true)

      return
    }

    const value = formText(new FormData(event.currentTarget), "answer")

    settle(value || null)
  }

  const options = request?.options

  return (
    <AlertContext value={alert}>
      {children}
      <Dialog open={request !== null} onOpenChange={(open) => !open && settle(null)}>
        <DialogContent>
          <form className="grid gap-4" onSubmit={onSubmit}>
            <DialogHeader>
              <DialogTitle>{options?.title}</DialogTitle>
              {options?.description ? (
                <DialogDescription>{options.description}</DialogDescription>
              ) : null}
            </DialogHeader>
            {request?.kind === "prompt" ? (
              <div className="grid gap-2">
                {request.options.label ? (
                  <Label htmlFor="alert-answer">{request.options.label}</Label>
                ) : null}
                <Input
                  id="alert-answer"
                  name="answer"
                  defaultValue={request.options.defaultValue}
                  placeholder={request.options.placeholder}
                  maxLength={request.options.maxLength}
                  aria-label={request.options.label ?? request.options.title}
                />
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => settle(null)}>
                {request?.kind === "confirm" ? (request.options.cancelLabel ?? "Cancel") : "Cancel"}
              </Button>
              <Button
                type="submit"
                variant={
                  request?.kind === "confirm" && request.options.destructive
                    ? "destructive"
                    : "default"
                }
              >
                {options?.confirmLabel ?? "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AlertContext>
  )
}
