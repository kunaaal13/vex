/** The bindings engines may use; the Worker's `Env` provides them. */
export interface EngineDeps {
  ai: Ai
  gatewayId?: string
}
