/** Account-scoped identities shared by loaders, mutations, and realtime reconciliation. */
export const hubKeys = {
  account: (userId: string) => ["account", userId] as const,
  resource: (userId: string, resource: string) => ["account", userId, resource] as const,
}
