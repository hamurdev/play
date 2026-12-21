import { devCommand, type DevCommand } from "./apps.ts"
import { DevLife } from "./boot.ts"
import type { CommandProcess, Runtime, Write } from "./session.ts"

const encoder = new TextEncoder()

/** The runtime's file system in memory, with every call it gets. */
export class StandIn implements Runtime {
  readonly files = new Map<string, Uint8Array>()
  readonly dirs = new Set<string>()
  readonly calls: string[] = []
  /** The last `hamur dev`, moved on by the test. */
  dev: DevLife | undefined
  /** How the last `hamur dev` was started. */
  command: DevCommand | undefined

  /** What a command line does; it resolves with its exit code. */
  script: (line: string) => Promise<number> = async () => 0

  constructor(files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) this.put(path, text)
  }

  /** A write of a process in the runtime, which the page did not ask for. */
  put(path: string, text: string): void {
    this.files.set(path, encoder.encode(text))
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) this.dirs.add(path.slice(0, at))
  }

  /** A delete of a process in the runtime. */
  drop(path: string): void {
    for (const key of [...this.files.keys()]) if (key === path || key.startsWith(`${path}/`)) this.files.delete(key)
    for (const key of [...this.dirs]) if (key === path || key.startsWith(`${path}/`)) this.dirs.delete(key)
  }

  async mount(files: Record<string, string>) {
    this.calls.push("mount")
    for (const [path, text] of Object.entries(files)) this.put(path, text)
  }
  async deps() {}
  async install() {}
  async startDev(write: Write, app: string) {
    this.calls.push(app ? `startDev ${app}` : "startDev")
    this.command = await devCommand(app, async (path) => this.files.has(path))
    write(this.command.line)
    return (this.dev = new DevLife())
  }
  async stopDev() {
    this.calls.push("stopDev")
    this.dev?.set({ kind: "stopped" })
  }
  async exec(_write: Write, line: string): Promise<CommandProcess> {
    this.calls.push(`exec ${line}`)
    let kill = () => {}
    const killed = new Promise<number>((resolve) => {
      kill = () => {
        this.calls.push("kill")
        resolve(143)
      }
    })
    return { exit: Promise.race([this.script(line), killed]), kill }
  }
  async read(path: string) {
    this.calls.push(`read ${path}`)
    const bytes = this.files.get(path)
    if (!bytes) throw Object.assign(new Error(`no file ${path}`), { code: "ENOENT" })
    return bytes
  }
  async write(path: string, text: string) {
    this.calls.push(`write ${path}`)
    this.put(path, text)
  }
  async mkdir(path: string) {
    this.calls.push(`mkdir ${path}`)
    this.dirs.add(path)
  }
  async rename(from: string, to: string) {
    this.calls.push(`rename ${from} ${to}`)
    const move = (path: string) => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path)
    for (const [path, bytes] of [...this.files]) {
      this.files.delete(path)
      this.files.set(move(path), bytes)
    }
    for (const dir of [...this.dirs]) {
      this.dirs.delete(dir)
      this.dirs.add(move(dir))
    }
  }
  async remove(path: string) {
    this.calls.push(`remove ${path}`)
    this.drop(path)
  }
  async list(dir = "") {
    this.calls.push(`list ${dir}`)
    if (dir && !this.dirs.has(dir)) throw Object.assign(new Error(`no folder ${dir}`), { code: "ENOENT" })
    const under = (path: string) => !dir || path.startsWith(`${dir}/`)
    return [...[...this.dirs].filter(under).map((path) => `${path}/`), ...[...this.files.keys()].filter(under)].sort()
  }
  watch() {
    return () => {}
  }
  teardown() {
    this.calls.push("teardown")
  }
}
