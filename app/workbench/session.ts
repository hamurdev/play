import { Vivari, VivariError, type VivariProcess } from "@vivari/core"
import { BootError, bootError, DEV_PORT } from "../../shared/boot.ts"
import { isShown } from "../../shared/project.ts"
import { toTree } from "../../shared/tree.ts"
import { WORKSPACE_RANGE_HINT, WORKSPACE_RANGE_REFUSED } from "../../shared/workspace.ts"
import { describeError } from "./act.ts"
import { devCommand } from "./apps.ts"
import { DevLife, type DevProcess } from "./boot.ts"

export const APP_DIR = "/home/user/app"
const TRANSFORM_CACHE_STATS = "/tmp/vivari-transform-cache"

export type Write = (text: string) => void

/** What one runtime process found in the transform cache, as the runtime patch reports it. */
export interface TransformCacheProcess {
  pid: number
  argv: string
  hits: number
  misses: number
  writes: number
  hashMs: number
  readMs: number
  writeMs: number
  transformMs: number
  resolves: number
  resolveMs: number
  linked: number
  linkMs: number
  live: number
  liveMs: number
  bundleLinked: number
  bundleLinkMs: number
  bundleLive: number
  bundleLiveMs: number
  /** The first client build of each page: read from the cache, built, written, and the time until its answer. */
  clientHits: number
  clientMisses: number
  clientWrites: number
  clientMs: number
}

export interface TransformCacheReport {
  entries: number
  processes: TransformCacheProcess[]
}

/** A command line running in the project; `exit` resolves with its code once its output is written. */
export interface CommandProcess {
  readonly exit: Promise<number>
  kill(): void
}

/** What the workbench asks of the runtime; paths are relative to the project. */
export interface Runtime {
  mount(files: Record<string, string>): Promise<void>
  deps(write: Write): Promise<void>
  install(write: Write): Promise<void>
  /** `hamur dev` in the workspace app `app`, a folder of the project (`""` for its root). */
  startDev(write: Write, app: string): Promise<DevProcess>
  stopDev(): Promise<void>
  /** `line` in the runtime's `sh` at the project's root, with its input at its end. */
  exec(write: Write, line: string): Promise<CommandProcess>
  read(path: string): Promise<Uint8Array>
  write(path: string, text: string): Promise<void>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  list(dir?: string): Promise<string[]>
  watch(changed: (paths: string[]) => void): () => void
  teardown(): void
}

/** The runtime in this tab and the project it runs at `APP_DIR`. */
export class Session implements Runtime {
  #dev: { process: VivariProcess; life: DevLife } | undefined

  private constructor(readonly vivari: Vivari) {}

  static async boot(domain: string): Promise<Session> {
    try {
      return new Session(
        await Vivari.boot({
          previewWildcardDomain: domain,
          previewWildcardTag: "play",
          depCacheManifest: "/deps/index.json",
          // The runtime reports the app's own navigations (`vv-nav`) only from its DevTools bootstrap; server/preview.ts answers its script.
          devtools: true,
        }),
      )
    } catch (error) {
      if (error instanceof VivariError && error.code === "ERR_NOT_ISOLATED")
        throw new BootError(bootError.notIsolated())
      const code = error instanceof VivariError ? error.code : "ERR_UNKNOWN"
      throw new BootError(bootError.runtime(code, error instanceof Error ? error.message : String(error)))
    }
  }

  previewUrl(path = "/"): string {
    return this.vivari.previewUrl(DEV_PORT, path)
  }

  /** Replaces the project with `files`; the runtime keeps the files of an earlier visit, and a project is what it was given. */
  async mount(files: Record<string, string>): Promise<void> {
    await this.vivari.fs.rm(APP_DIR, { recursive: true, force: true })
    await this.vivari.fs.mkdir(APP_DIR, { recursive: true })
    await this.vivari.mount(toTree(files), { mountPoint: APP_DIR })
  }

  async deps(write: Write): Promise<void> {
    const { status } = await this.vivari.ensureDeps(APP_DIR)
    if (status === "missing") await this.install(write)
  }

  /** The entries of the runtime's transform cache in the project's `node_modules`, and each process's counters. */
  async transformCache(): Promise<TransformCacheReport> {
    const fs = this.vivari.fs
    const dir = `${APP_DIR}/node_modules/.cache/vivari`
    const entries = (await fs.exists(dir)) ? (await fs.readdir(dir)).length : 0
    const processes: TransformCacheProcess[] = []
    if (await fs.exists(TRANSFORM_CACHE_STATS))
      for (const name of await fs.readdir(TRANSFORM_CACHE_STATS))
        try {
          processes.push(
            JSON.parse(await fs.readFile(`${TRANSFORM_CACHE_STATS}/${name}`, "utf-8")) as TransformCacheProcess,
          )
        } catch {}
    return { entries, processes: processes.sort((a, b) => a.pid - b.pid) }
  }

  async install(write: Write): Promise<void> {
    write("$ bun install\n")
    const install = await this.vivari.spawn("bun", ["install"], { cwd: APP_DIR })
    let refused = false
    const piped = pipe("bun install", install, (text) => {
      refused ||= text.includes(WORKSPACE_RANGE_REFUSED)
      write(text)
    })
    const code = await install.exit
    if (code === 0) return
    await Promise.race([piped, new Promise((resolve) => setTimeout(resolve, 1000))])
    if (refused) write(`${WORKSPACE_RANGE_HINT}\n`)
    throw new BootError(bootError.install(code))
  }

  /** Starts `hamur dev` in `app`; its state is `ready` once port 3000 answers, and `exited` when it ends without a stop of the page. */
  async startDev(write: Write, app: string): Promise<DevProcess> {
    const command = await devCommand(app, (path) => this.vivari.fs.exists(`${APP_DIR}/${path}`))
    const life = new DevLife()
    const stop = this.vivari.on("server-ready", (port, url) => {
      if (port === DEV_PORT) life.set({ kind: "ready", url })
    })
    write(command.line)
    let spawned: VivariProcess
    try {
      spawned = await this.vivari.spawn("bun", command.argv, {
        cwd: command.cwd ? `${APP_DIR}/${command.cwd}` : APP_DIR,
      })
    } catch {
      stop()
      life.set({ kind: "exited", code: 127 })
      return life
    }
    const dev = (this.#dev = { process: spawned, life })
    pipe("hamur dev", spawned, write)
    spawned.exit
      .catch((error: unknown) => {
        const line = `[play] hamur dev: ${describeError(error)}`
        write(`${line}\n`)
        console.error(line, error)
        return 1
      })
      .then((code) => {
        stop()
        if (this.#dev !== dev) return
        this.#dev = undefined
        life.set({ kind: "exited", code })
      })
    return life
  }

  async stopDev(): Promise<void> {
    const dev = this.#dev
    this.#dev = undefined
    if (!dev) return
    dev.life.set({ kind: "stopped" })
    dev.process.kill()
    await dev.process.exit.catch(() => {})
  }

  async exec(write: Write, line: string): Promise<CommandProcess> {
    const spawned = await this.vivari.spawn("sh", ["-c", line], { cwd: APP_DIR })
    const piped = pipe(line, spawned, write)
    // End of input, so a prompt does not wait for a key nobody can type.
    await spawned.input.close()
    const exit = spawned.exit.then(async (code) => {
      await Promise.race([piped, new Promise((resolve) => setTimeout(resolve, 1000))])
      return code
    })
    return { exit, kill: () => spawned.kill() }
  }

  write(path: string, text: string): Promise<void> {
    return this.vivari.fs.writeFile(`${APP_DIR}/${path}`, text)
  }

  read(path: string): Promise<Uint8Array> {
    return this.vivari.fs.readFile(`${APP_DIR}/${path}`)
  }

  mkdir(path: string): Promise<void> {
    return this.vivari.fs.mkdir(`${APP_DIR}/${path}`, { recursive: true })
  }

  rename(from: string, to: string): Promise<void> {
    return this.vivari.fs.rename(`${APP_DIR}/${from}`, `${APP_DIR}/${to}`)
  }

  remove(path: string): Promise<void> {
    return this.vivari.fs.rm(`${APP_DIR}/${path}`, { recursive: true, force: true })
  }

  /** The project's files and folders, the generated ones left out, folders ending in `/`. */
  async list(dir = ""): Promise<string[]> {
    const entries = await this.vivari.fs.readdir(dir ? `${APP_DIR}/${dir}` : APP_DIR, { withFileTypes: true })
    const paths: string[] = []
    for (const entry of entries) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (!isShown(path)) continue
      if (entry.isDirectory()) paths.push(`${path}/`, ...(await this.list(path)))
      else paths.push(path)
    }
    return paths.sort()
  }

  /** The names in one folder, generated ones too, folders ending in `/`. */
  async entries(dir: string): Promise<string[]> {
    const entries = await this.vivari.fs.readdir(dir ? `${APP_DIR}/${dir}` : APP_DIR, { withFileTypes: true })
    return entries.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
  }

  /** Calls `changed` with the paths that changed and are `watched`, by default those outside the generated folders, once they have settled. */
  watch(changed: (paths: string[]) => void, watched: (path: string) => boolean = isShown): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const paths = new Set<string>()
    const stop = this.vivari.on("fs-change", ({ path }) => {
      if (!path.startsWith(`${APP_DIR}/`) || !watched(path.slice(APP_DIR.length + 1))) return
      paths.add(path.slice(APP_DIR.length + 1))
      clearTimeout(timer)
      timer = setTimeout(() => {
        const settled = [...paths]
        paths.clear()
        changed(settled)
      }, 300)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }

  teardown(): void {
    this.vivari.teardown()
  }
}

function pipe(command: string, process: VivariProcess, write: Write): Promise<void> {
  return (async () => {
    for await (const chunk of process.output) write(chunk)
  })().catch((error: unknown) => {
    const line = `[play] The output of ${command} stopped: ${describeError(error)}`
    write(`${line}\n`)
    console.error(line, error)
  })
}
