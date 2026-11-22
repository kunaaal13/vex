import { z } from "zod"

import { type InstaBoxFetch, InstaBoxPilot, MANAGED_SPEC, type PilotMachine } from "./instabox"

const ORIGIN = "https://api.instabox.sh"
const OWNER_LABEL = "vex-owner"
const API_TIMEOUT_MS = 10_000
const INSTALL_SECONDS = 120
const OwnerKey = z.string().regex(/^[a-f0-9]{64}$/)
const MachineId = z.string().regex(/^m_[A-Za-z0-9_-]+$/)
const OperationId = z.string().regex(/^[A-Za-z0-9_-]+$/)
const State = z.enum([
  "creating",
  "starting",
  "running",
  "stopping",
  "stopped",
  "suspending",
  "suspended",
  "resuming",
  "deleting",
  "deleted",
  "error",
])

const Machine = z.object({
  id: MachineId,
  state: State,
  operationId: OperationId.nullable(),
})

const OwnedMachines = z.object({
  machines: z.array(Machine.extend({ metadata: z.object({ [OWNER_LABEL]: OwnerKey }) })),
  nextCursor: z.string().nullable(),
})

const Operation = z.object({
  id: OperationId,
  machineId: MachineId,
  state: z.enum(["queued", "running", "succeeded", "failed"]),
  error: z.object({ code: z.string(), retryable: z.boolean().optional() }).nullable(),
})

const ExecResult = z.object({ exitCode: z.literal(0), timedOut: z.literal(false) })
const Lease = z.object({
  id: z.string(),
  machineId: MachineId,
  expiresAt: z.iso.datetime({ offset: true }),
})
const AppOrigin = z.string().regex(/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]+)?$/)

/** Public trust and installer digest from a verified managed runner release. */
export const ManagedRunnerRelease = z.object({
  installerSha256: z.string().regex(/^[a-f0-9]{64}$/),
  publicKey: z
    .string()
    .max(256)
    .regex(/^-----BEGIN PUBLIC KEY-----\r?\n[\s\S]+\r?\n-----END PUBLIC KEY-----\r?\n?$/),
  minimumSequence: z.int().positive(),
})

/** The validated release configuration used when pairing a managed machine. */
export type ManagedRunnerRelease = z.infer<typeof ManagedRunnerRelease>

const BOOTSTRAP = `set +x
set -eu
umask 077
installer=$(mktemp)
trust=''
trap 'rm -f -- "$installer" "$trust"' EXIT
curl --disable --proto '=https' -fsS --connect-timeout 10 --max-time 20 --max-filesize 100000 "$1/runner/install.sh" -o "$installer"
printf '%s  %s\\n' "$2" "$installer" | sha256sum --check --status

runner_home="$HOME/.vex/runner"
install -d -m 700 -- "$runner_home"
trust=$(mktemp "$runner_home/.release-trust.XXXXXXXX")
printf '%s\\n' "$3" > "$trust"
mv -fT -- "$trust" "$runner_home/release-trust.json"

export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
if ! loginctl enable-linger "$(id -un)" >/dev/null 2>&1; then
  sudo -n loginctl enable-linger "$(id -un)"
fi
for attempt in 1 2 3 4 5; do
  if systemctl --user show-environment >/dev/null 2>&1; then break; fi
  sleep 1
done
bash "$installer" "$1" --require-signed --pair-stdin
`

/** The Vex-facing state of a machine in the platform workspace. */
export type ManagedMachine = z.infer<typeof Machine>

/** A provider mutation, durable on InstaBox and safe to poll by id. */
export type ManagedMachineOperation = z.infer<typeof Operation>

/** Uses the Vex workspace key to manage private subscriber computers. */
export class ManagedInstaBox {
  constructor(
    private readonly apiKey: string,
    private readonly send: InstaBoxFetch = (input, init) => fetch(input, init),
  ) {}

  /** Recovers a previous create request by its opaque account label. */
  async find(ownerKey: string): Promise<ManagedMachine | null> {
    const owner = OwnerKey.parse(ownerKey)
    const query = new URLSearchParams({ metadata: `${OWNER_LABEL}:${owner}`, limit: "2" })
    const response = await this.request(`/v1/machines?${query}`)
    const result = OwnedMachines.safeParse(await response.json())

    if (!result.success) throw new Error("InstaBox returned an invalid computer list.")

    const { machines, nextCursor } = result.data

    if (
      nextCursor ||
      machines.length > 1 ||
      machines.some((row) => row.metadata[OWNER_LABEL] !== owner)
    ) {
      throw new Error("InstaBox returned an ambiguous cloud computer assignment.")
    }

    const machine = machines[0]

    return machine ? Machine.parse(machine) : null
  }

  /** Starts one idempotent create request with the smallest paid instance. */
  async create(ownerKey: string, requestId: string): Promise<string> {
    const owner = OwnerKey.parse(ownerKey)
    const response = await this.request("/v1/machines", {
      method: "POST",
      headers: { "Idempotency-Key": requestId },
      body: JSON.stringify({
        name: `vex-${owner.slice(0, 59)}`,
        templateId: "agent-browser",
        ...MANAGED_SPEC,
        metadata: { [OWNER_LABEL]: owner },
        vault: false,
        secrets: [],
        envSecrets: [],
      }),
    })
    const result = Operation.safeParse(await response.json())

    if (!result.success) throw new Error("InstaBox did not confirm computer creation.")

    return result.data.id
  }

  /** Reads the result of a create or delete request without starting another. */
  async operation(operationId: string): Promise<ManagedMachineOperation> {
    const id = OperationId.parse(operationId)
    const response = await this.request(`/v1/operations/${id}`)
    const result = Operation.safeParse(await response.json())

    if (!result.success || result.data.id !== id) {
      throw new Error("InstaBox returned an invalid computer operation.")
    }

    return result.data
  }

  /** Installs a verified runner under a temporary lease and passes its pairing token on stdin. */
  async bootstrap(
    machineId: string,
    origin: string,
    release: ManagedRunnerRelease,
    pairToken: string,
  ): Promise<void> {
    const id = MachineId.parse(machineId)
    const appOrigin = AppOrigin.parse(origin)
    const { installerSha256, ...trust } = release
    const leaseId = crypto.randomUUID()
    const leasePath = `/v1/machines/${id}/activity-leases/${leaseId}`

    try {
      const leaseResponse = await this.request(leasePath, {
        method: "PUT",
        body: JSON.stringify({ ttlSeconds: INSTALL_SECONDS + 60 }),
      })
      const lease = Lease.safeParse(await leaseResponse.json())

      if (!lease.success || lease.data.id !== leaseId || lease.data.machineId !== id) {
        throw new Error("InstaBox did not confirm the runner installation lease.")
      }

      const response = await this.request(`/v1/machines/${id}/exec`, {
        method: "POST",
        signal: AbortSignal.timeout((INSTALL_SECONDS + 15) * 1000),
        body: JSON.stringify({
          argv: ["bash", "-c", BOOTSTRAP, "--", appOrigin, installerSha256, JSON.stringify(trust)],
          stdin: `${pairToken}\n`,
          timeoutSeconds: INSTALL_SECONDS,
        }),
      })
      const result = ExecResult.safeParse(await response.json())

      if (!result.success) throw new Error("InstaBox could not install the Vex Runner.")
    } finally {
      // A request can reach InstaBox even when its response is lost. Always release the lease.
      await this.request(leasePath, { method: "DELETE" }, true).catch(() => undefined)
    }
  }

  /** Starts an idempotent deletion only for a machine selected by the account's hub. */
  async remove(machineId: string, requestId: string): Promise<string | null> {
    const id = MachineId.parse(machineId)
    const response = await this.request(
      `/v1/machines/${id}`,
      {
        method: "DELETE",
        headers: { "Idempotency-Key": requestId, "X-Confirm-Delete": id },
      },
      true,
    )

    if (response.status === 404) return null

    const result = Operation.safeParse(await response.json())

    if (!result.success || result.data.machineId !== id) {
      throw new Error("InstaBox did not confirm removal of the cloud computer.")
    }

    return result.data.id
  }

  /** Uses the existing turn relay to wake this account's provisioned computer as needed. */
  machine(machineId: string, runnerId: string): PilotMachine {
    return InstaBoxPilot.forManaged(this.apiKey, MachineId.parse(machineId), runnerId, this.send)
  }

  private async request(
    path: string,
    init: RequestInit = {},
    allowMissing = false,
  ): Promise<Response> {
    const headers = new Headers(init.headers)

    headers.set("X-API-Key", this.apiKey)

    if (init.body) headers.set("Content-Type", "application/json")

    let response: Response

    try {
      response = await this.send(`${ORIGIN}${path}`, {
        ...init,
        headers,
        redirect: "manual",
        signal: init.signal ?? AbortSignal.timeout(API_TIMEOUT_MS),
      })
    } catch {
      throw new Error("InstaBox did not respond. Try again.")
    }

    if (response.ok || (allowMissing && response.status === 404)) return response

    throw new Error("InstaBox could not complete the cloud computer request. Try again.")
  }
}
