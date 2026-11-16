import { VexMark } from "./vex-lockup"

/** The Vex orb without its icon tile. */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  return <VexMark size={size} className={className ?? ""} />
}
