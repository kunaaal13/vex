import { GATEWAY_HOST } from "@vex/core/engines/acp-profiles"
import { isUndefined } from "@vex/core/utils/guards"

const IDLE_TIMEOUT_MS = 10 * 60_000
const COMMAND_TIMEOUT_MS = 60_000
const COMMAND_OUTPUT_MAX = 50_000
const decoder = new TextDecoder()
const encoder = new TextEncoder()

/** Container startup, private files and bounded watch commands for one sandbox. */
export class SandboxContainer {
  constructor(
    private readonly ctx: Pick<DurableObjectState, "container" | "exports">,
    private readonly blobs: R2Bucket,
  ) {}

  /** The container, started if needed. The CLIs need the internet to reach their vendors. */
  async container(): Promise<Container> {
    const container = this.ctx.container

    if (!container) throw new Error("This Worker has no container binding")

    if (!container.running) {
      const image = container.images.sandbox

      if (!image) {
        throw new Error("The sandbox image is not configured (wrangler containers.images.sandbox)")
      }

      // standard-1: enough for one CLI agent at a time. The DO decides size, not wrangler config.
      container.start({ image, enableInternet: true, instance: "standard-1" })

      // The CLIs reach Vex's tool gateway at http://kriyabot.internal; send it to this Worker.
      await container.interceptOutboundHttp(`${GATEWAY_HOST}:80`, this.ctx.exports.default)
    }

    await container.setInactivityTimeout(IDLE_TIMEOUT_MS)

    return container
  }

  /** Runs a short command (optionally fed `stdin`) and returns its stdout. */
  async run(cmd: string[], stdin?: string): Promise<string> {
    const container = await this.container()

    const options: ContainerExecOptions = { stdout: "pipe", stderr: "combined" }

    if (!isUndefined(stdin)) options.stdin = "pipe"

    const process = await container.exec(cmd, options)

    if (!isUndefined(stdin) && process.stdin) {
      const writer = process.stdin.getWriter()

      await writer.write(encoder.encode(stdin))
      await writer.close()
    }

    const { exitCode, stdout } = await process.output()
    const text = decoder.decode(stdout).trim()

    if (exitCode !== 0) {
      throw new Error(`${cmd[0] ?? "command"} exited ${exitCode}: ${text.slice(0, 300)}`)
    }

    return text
  }

  /** Writes a private file (mode 600), creating its directory. */
  writeFile(path: string, content: string): Promise<string> {
    return this.run(
      ["sh", "-c", 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod 600 "$1"', "sh", path],
      content,
    )
  }

  /** Whether a file is in the container already (an earlier turn wrote it). */
  async exists(path: string): Promise<boolean> {
    return this.run(["test", "-f", path]).then(
      () => true,
      () => false,
    )
  }

  /**
   * Copies an R2 object into the container at `path`, streaming it through `cat`. The path is
   * built by `workspaceFiles` and passed as an argument, never through the shell.
   */
  async copyBlob(key: string, path: string): Promise<void> {
    const object = await this.blobs.get(key)

    if (!object) throw new Error("An attached file is no longer stored")

    const container = await this.container()

    const process = await container.exec(
      ["sh", "-c", 'mkdir -p "$(dirname "$1")" && cat > "$1"', "sh", path],
      { stdin: "pipe", stdout: "pipe", stderr: "combined" },
    )

    if (!process.stdin) throw new Error("Could not write an attached file")

    await object.body.pipeTo(process.stdin)

    const { exitCode } = await process.output()

    if (exitCode !== 0) throw new Error(`Writing an attached file failed (exit ${exitCode})`)
  }

  /** Starts the container if needed and reports the installed engines. */
  async check(): Promise<{ running: boolean; codex: string; claude: string }> {
    const codex = await this.run(["codex", "--version"])
    const claude = await this.run(["claude", "--version"]).catch(() => "not installed")

    return { running: this.ctx.container?.running ?? false, codex, claude }
  }

  /**
   * Runs a shell command for a watch routine, in `cwd`, with no credentials in its environment.
   * Returns its exit code and output (stdout and stderr together), capped.
   */
  async runCommand(command: string, cwd: string): Promise<{ exitCode: number; output: string }> {
    const container = await this.container()

    await this.run(["mkdir", "-p", cwd])

    const process = await container.exec(["sh", "-c", command], {
      cwd,
      env: { HOME: "/home/agent", PATH: "/usr/local/bin:/usr/bin:/bin" },
      stdout: "pipe",
      stderr: "combined",
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
    })

    const { exitCode, stdout } = await process.output()

    return { exitCode, output: decoder.decode(stdout).slice(0, COMMAND_OUTPUT_MAX) }
  }
}
