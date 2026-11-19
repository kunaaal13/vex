// The empty box Home paints while Vector's composer is still loading. It lives apart from
// vector-composer.tsx so the first paint does not pull the Lexical editor in behind it.

import { Skeleton } from "@/shared/ui/skeleton"

/** The box's height while it loads, so the page does not jump when the composer arrives. */
export function ComposerSkeleton() {
  return <Skeleton className="h-12 w-full rounded-lg" />
}
