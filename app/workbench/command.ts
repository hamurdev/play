import { dependenciesChanged } from "../../shared/project.ts"
import { WORKSPACE_FILE } from "./apps.ts"
import type { RuntimeQueue } from "./queue.ts"
import type { CommandProcess, Runtime, Write } from "./session.ts"

export interface CommandsOptions {
  queue: RuntimeQueue
  runtime(): Runtime
  write: Write
  signal: AbortSignal
  busy(running: boolean): void
  /** After a command that changed a `package.json` or a `hamur.config` file; `install` when its dependencies changed. */
  restart(install: boolean): void
}

interface Command {
  stopped: boolean
  process?: CommandProcess
  done?: Promise<void>
}

type Change = "install" | "restart" | undefined

const decoder = new TextDecoder()

export function changeOf(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Change {
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
    (path) => before.get(path) !== after.get(path),
  )
  if (!changed.length) return undefined
  const install = changed.some(
    (path) => path.endsWith("package.json") && dependenciesChanged(before.get(path) ?? "{}", after.get(path) ?? "{}"),
  )
  return install ? "install" : "restart"
}

/** The command line under Output: one command at a time, outside the runtime queue so that saves go on while it runs. */
export class Commands {
  #current: Command | undefined

  constructor(private readonly options: CommandsOptions) {}

  get busy(): boolean {
    return this.#current !== undefined
  }

  /** Resolves when no command runs. */
  idle(): Promise<void> {
    return this.#current?.done ?? Promise.resolve()
  }

  async run(line: string): Promise<void> {
    if (this.#current) return
    const command: Command = { stopped: false }
    this.#current = command
    this.options.busy(true)
    const running = this.#run(line, command).finally(() => {
      this.#current = undefined
      this.options.busy(false)
    })
    command.done = running.then(
      () => {},
      () => {},
    )
    const change = await running
    if (change) this.options.restart(change === "install")
  }

  /** Ctrl+C. */
  stop(): void {
    const command = this.#current
    if (!command || command.stopped) return
    command.stopped = true
    this.options.write("^C\n")
    command.process?.kill()
  }

  async #run(line: string, command: Command): Promise<Change> {
    const { queue, write, signal } = this.options
    write(`$ ${line}\n`)
    // Read through the queue, so the command starts after an install that was queued before it.
    const before = await queue.run(() => this.#manifests())
    if (command.stopped || signal.aborted) return undefined
    command.process = await this.options.runtime().exec(write, line)
    if (command.stopped) command.process.kill()
    await command.process.exit
    if (signal.aborted) return undefined
    return changeOf(before, await queue.run(() => this.#manifests()))
  }

  async #manifests(): Promise<Map<string, string>> {
    const runtime = this.options.runtime()
    const paths = (await runtime.list()).filter((path) => WORKSPACE_FILE.test(path))
    return new Map(
      await Promise.all(paths.map(async (path) => [path, decoder.decode(await runtime.read(path))] as const)),
    )
  }
}
