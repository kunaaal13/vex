/** Announces `message` to screen readers when it changes, without showing anything. */
export function LiveRegion({ message }: { message: string }) {
  return (
    <span aria-live="polite" className="sr-only">
      {message}
    </span>
  )
}
