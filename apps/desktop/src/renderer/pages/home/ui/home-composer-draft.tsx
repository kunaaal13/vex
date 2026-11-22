export const VECTOR_PROMPT = "Ask Vector anything…"
export const VECTOR_PENDING_DRAFT = "home:vector:pending"

export interface HomeDraft {
  text: string | null
  write: (text: string | null) => void
  setFocused: (focused: boolean) => void
  takeFocus: () => boolean
  setReady: (ready: boolean) => void
}

/** A text field users can edit while the editor, roster, or thread connection loads. */
export function HomeComposerDraft({ draft }: { draft: HomeDraft }) {
  return (
    <textarea
      aria-label={VECTOR_PROMPT}
      placeholder={VECTOR_PROMPT}
      rows={3}
      value={draft.text ?? ""}
      onChange={(event) => draft.write(event.currentTarget.value || null)}
      onFocus={() => draft.setFocused(true)}
      onBlur={() => draft.setFocused(false)}
      className="min-h-12 w-full resize-y rounded-lg border border-border bg-background px-4 py-3 text-md text-foreground outline-none placeholder:text-muted-foreground focus-visible:focus-ring-field"
    />
  )
}
