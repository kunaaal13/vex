import type { CallPreview } from "@vex/core/protocol/engine-event"

import { CodeDiff, diffOfTexts } from "@/shared/ui/code-diff"

const CODE =
  "max-h-64 overflow-auto rounded-lg bg-chat-code-surface px-3 py-2 font-mono text-2xs break-all whitespace-pre-wrap"

/** An approval card's call, drawn the way a person reads it: an email, a command, a diff, fields. */
export function CallPreviewView({ preview }: { preview: CallPreview }) {
  if (preview.kind === "command") {
    return (
      <pre className={CODE}>
        <span className="text-muted-foreground select-none">$ </span>
        {preview.command}
      </pre>
    )
  }

  if (preview.kind === "diff") {
    return (
      <div className="grid gap-2">
        {preview.diffs.map((diff) => (
          <div key={diff.path} className="overflow-hidden rounded-lg border border-border-light">
            <CodeDiff fileDiff={diffOfTexts(diff.path, diff.oldText, diff.newText)} />
          </div>
        ))}
      </div>
    )
  }

  if (preview.kind === "email") {
    return (
      <div className="overflow-hidden rounded-lg border border-border-light text-xs">
        <dl className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-1 border-b border-border-light px-3 py-2">
          <dt className="text-muted-foreground">To</dt>
          <dd className="break-words">{preview.to}</dd>
          {preview.cc ? (
            <>
              <dt className="text-muted-foreground">Cc</dt>
              <dd className="break-words">{preview.cc}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Subject</dt>
          <dd className="font-medium break-words">{preview.subject}</dd>
        </dl>
        <p className="max-h-64 overflow-auto px-3 py-2 whitespace-pre-wrap">{preview.body}</p>
      </div>
    )
  }

  return (
    <dl className="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg border border-border-light px-3 py-2 text-xs">
      {preview.fields.map((field) => (
        <div key={field.label} className="contents">
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd className="max-h-32 overflow-auto break-words whitespace-pre-wrap">{field.value}</dd>
        </div>
      ))}
    </dl>
  )
}
