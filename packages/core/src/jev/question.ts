/** The three question shapes TypeSafe Jev accepts. */
export type TypeSafeQuestion =
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "noul"; instructions: string; criteria?: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] }
