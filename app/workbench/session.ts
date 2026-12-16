import { Vivari, VivariError, type FileSystemTree, type VivariProcess } from "@vivari/core"
import { bootError, DEV_PORT, READY_TIMEOUT_MS } from "../../shared/boot.ts"
import { isShown } from "../../shared/project.ts"
import { describeError } from "./act.ts"

export const APP_DIR = "/home/user/app"
const TRANSFORM_CACHE_STATS = "/tmp/vivari-transform-cache"

/** A failure the status line shows in place of the step it stopped. */
export class BootError extends Error {
  override name = "BootError"
}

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
}

export interface TransformCacheReport {
  entries: number
  processes: TransformCacheProcess[]
}

/** What the workbench asks of the runtime; paths are relative to the project. */
export interface Runtime {
  mount(files: Record<string, string>): Promise<void>
  deps(write: Write): Promise<void>
  install(write: Write): Promise<void>
  startDev(write: Write): Promise<{ ready: Promise<string> }>
  stopDev(): Promise<void>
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
  #dev: VivariProcess | undefined

  private constructor(readonly vivari: Vivari) {}

  static async boot(domain: string): Promise<Session> {
    try {
      return new Session(
        await Vivari.boot({
          previewWildcardDomain: domain,
          previewWildcardTag: "play",
          depCacheManifest: "/deps/index.json",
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
    pipe("bun install", install, write)
    const code = await install.exit
    if (code !== 0) throw new BootError(bootError.install(code))
  }

  /** Starts `hamur dev`; `ready` resolves when port 3000 answers, and rejects when it exits first or does not answer in time. */
  async startDev(write: Write): Promise<{ ready: Promise<string> }> {
    let settle: { resolve(url: string): void; reject(error: BootError): void } | undefined
    const ready = new Promise<string>((resolve, reject) => {
      settle = { resolve, reject }
    })
    const stop = this.vivari.on("server-ready", (port, url) => {
      if (port === DEV_PORT) settle?.resolve(url)
    })
    const timer = setTimeout(() => settle?.reject(new BootError(bootError.devTimeout())), READY_TIMEOUT_MS)
    ready.then(
      () => clearTimeout(timer),
      () => clearTimeout(timer),
    )
    ready.finally(stop).catch(() => {})
    write("$ hamur dev\n")
    try {
      this.#dev = await this.vivari.spawn("bun", ["node_modules/hamur/bin/hamur.ts", "dev"], { cwd: APP_DIR })
    } catch {
      settle?.reject(new BootError(bootError.devExited(127)))
      return { ready }
    }
    pipe("hamur dev", this.#dev, write)
    const dev = this.#dev
    dev.exit.then(
      (code) => {
        if (this.#dev === dev) settle?.reject(new BootError(bootError.devExited(code)))
      },
      (error: unknown) => {
        if (this.#dev === dev) settle?.reject(new BootError(`hamur dev: ${describeError(error)}`))
      },
    )
    return { ready }
  }

  async stopDev(): Promise<void> {
    const dev = this.#dev
    this.#dev = undefined
    if (!dev) return
    dev.kill()
    await dev.exit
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

  /** Calls `changed` with the paths that changed outside the generated folders, once they have settled. */
  watch(changed: (paths: string[]) => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined
    const paths = new Set<string>()
    const stop = this.vivari.on("fs-change", ({ path }) => {
      if (!path.startsWith(`${APP_DIR}/`) || !isShown(path.slice(APP_DIR.length + 1))) return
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

function pipe(command: string, process: VivariProcess, write: Write): void {
  ;(async () => {
    for await (const chunk of process.output) write(chunk)
  })().catch((error: unknown) => {
    const line = `[play] The output of ${command} stopped: ${describeError(error)}`
    write(`${line}\n`)
    console.error(line, error)
  })
}

function toTree(files: Record<string, string>): FileSystemTree {
  const tree: FileSystemTree = {}
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/")
    let dir = tree
    for (const part of parts.slice(0, -1)) {
      const node = (dir[part] ??= { directory: {} })
      if (!("directory" in node)) throw new Error(`${path}: ${part} is a file`)
      dir = node.directory
    }
    dir[parts.at(-1)!] = { file: { contents: text } }
  }
  return tree
}
