import { Vivari, VivariError, type FileSystemTree, type VivariProcess } from "@vivari/core"
import { bootError, DEV_PORT, READY_TIMEOUT_MS } from "../../shared/boot.ts"
import { isShown } from "../../shared/project.ts"

export const APP_DIR = "/home/user/app"

/** A failure the status line shows in place of the step it stopped. */
export class BootError extends Error {
  override name = "BootError"
}

type Write = (text: string) => void

/** `?timing`: Hamur's start-up prints `[timing] <label> <epoch ms>` lines, and each output line keeps its time since the spawn. */
export const TIMING = typeof location !== "undefined" && new URLSearchParams(location.search).has("timing")
/** `?timing=debug`: also Hamur's debug lines, which name why an edit built the whole server. */
const DEBUG = TIMING && new URLSearchParams(location.search).get("timing") === "debug"

export interface Timing {
  probes: Record<string, number>
  steps: { label: string; ms: number }[]
  lines: { ms: number; text: string }[]
}

const timing: Timing = { probes: {}, steps: [], lines: [] }
;(globalThis as { playTiming?: Timing }).playTiming = timing

const HAMUR = "node_modules/hamur"
/** Where a mark goes in the installed `hamur`: before the anchor line, or after it. */
const MARKS: [file: string, anchor: string, label: string, where: "before" | "after"][] = [
  ["bin/hamur.ts", 'import { bunRefusal } from "../src/shared/runtimes.ts"\n', "bin-start", "after"],
  ["bin/hamur.ts", '  const { run } = await import("../src/cli/index.ts")\n', "cli-loaded", "after"],
  ["src/dev/index.ts", "    const taken = await takeDevLock(initial.buildDir)\n", "supervisor-config-loaded", "before"],
  [
    "src/dev/index.ts",
    "          child = Bun.spawn([process.execPath, ...cpuProfArgs(options.cpuProf), `--config=${bunfig}`, RUNNER], {\n",
    "runner-spawn",
    "before",
  ],
  ["src/dev/runner.ts", "  const startedAt = Date.now()\n", "runner-imports-loaded", "after"],
  ["src/dev/runner.ts", "  let stale = false\n", "runner-context-created", "before"],
  ["src/dev/runner.ts", "  await pageStyles.refresh()\n", "runner-page-styles-start", "before"],
  ["src/dev/runner.ts", "  await pageStyles.refresh()\n", "runner-page-styles-done", "after"],
  ["src/dev/runner.ts", "  const shell = (await import(shellFile)).default\n", "runner-shell-imported", "after"],
  ["src/dev/runner.ts", "  let builtAt = Date.now()\n", "runner-server-build-start", "before"],
  [
    "src/dev/ssr.ts",
    '        const output = await runBuild(ssrBuildConfig(hamur, outdir, first, assetUrl), "server", hamur)\n',
    "ssr-bundle-start",
    "before",
  ],
  [
    "src/dev/ssr.ts",
    '        const output = await runBuild(ssrBuildConfig(hamur, outdir, first, assetUrl), "server", hamur)\n',
    "ssr-bundle-done",
    "after",
  ],
  ["src/dev/ssr-process.ts", "const entry = process.argv[2]!\n", "ssr-process-start", "before"],
  ["src/dev/ssr-process.ts", "  await import(entry)\n", "ssr-entry-imported", "after"],
]
const markLine = (label: string) => `process.stderr.write("[timing] ${label} " + Date.now() + "\\n")\n`

/** The runtime in this tab and the project it runs at `APP_DIR`. */
export class Session {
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

  /** `?timing`: puts the marks into the installed `hamur`, then times two bare processes: the runtime's own start, and one that loads Hamur's CLI. */
  async probe(write: Write): Promise<void> {
    const decoder = new TextDecoder()
    const byFile = new Map<string, typeof MARKS>()
    for (const mark of MARKS) byFile.set(mark[0], [...(byFile.get(mark[0]) ?? []), mark])
    for (const [path, marks] of byFile) {
      let text = decoder.decode(await this.read(`${HAMUR}/${path}`))
      if (text.includes("[timing]")) continue
      for (const [, anchor, label, where] of marks) {
        if (text.split(anchor).length !== 2)
          throw new BootError(`timing: ${HAMUR}/${path} does not hold the line ${JSON.stringify(anchor)} once`)
        text = text.replace(anchor, () => (where === "before" ? markLine(label) + anchor : anchor + markLine(label)))
      }
      await this.write(`${HAMUR}/${path}`, text)
    }
    const time = async (name: string, command: string, args: string[]) => {
      const started = performance.now()
      const child = await this.vivari.spawn(command, args, { cwd: APP_DIR })
      pipe(child, write)
      const code = await child.exit
      timing.probes[name] = Math.round(performance.now() - started)
      write(`[timing] probe ${name}: ${timing.probes[name]} ms (exit ${code})\n`)
    }
    await time("bun -e 0", "bun", ["-e", "0"])
    await time("bun hamur.ts --version", "bun", [`${HAMUR}/bin/hamur.ts`, "--version"])
    await time("sh -c hamur --version", "sh", ["-c", "node_modules/.bin/hamur --version"])
  }

  async install(write: Write): Promise<void> {
    const install = await this.vivari.spawn("bun", ["install"], { cwd: APP_DIR })
    pipe(install, write)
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
    const spawnedAt = Date.now()
    if (TIMING) {
      performance.mark("play:dev-spawn")
      void ready.then(
        () => timing.steps.push({ label: "server-ready", ms: Date.now() - spawnedAt }),
        () => {},
      )
    }
    try {
      this.#dev = await this.vivari.spawn("bun", [`${HAMUR}/bin/hamur.ts`, "dev"], {
        cwd: APP_DIR,
        ...(DEBUG ? { env: { HAMUR_LOG_LEVEL: "debug" } } : {}),
      })
    } catch {
      settle?.reject(new BootError(bootError.devExited(127)))
      return { ready }
    }
    pipe(this.#dev, TIMING ? timed(write, spawnedAt) : write)
    const dev = this.#dev
    void dev.exit.then((code) => {
      if (this.#dev === dev) settle?.reject(new BootError(bootError.devExited(code)))
    })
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

  async readProject(): Promise<Record<string, Uint8Array>> {
    const files: Record<string, Uint8Array> = {}
    for (const path of await this.list()) if (!path.endsWith("/")) files[path] = await this.read(path)
    return files
  }

  /** Calls `changed` once the project's files have settled after a change outside the generated folders. */
  watch(changed: () => void): void {
    let timer: ReturnType<typeof setTimeout> | undefined
    this.vivari.on("fs-change", ({ path }) => {
      if (!path.startsWith(`${APP_DIR}/`) || !isShown(path.slice(APP_DIR.length + 1))) return
      clearTimeout(timer)
      timer = setTimeout(changed, 300)
    })
  }
}

function pipe(process: VivariProcess, write: Write): void {
  void (async () => {
    for await (const chunk of process.output) write(chunk)
  })().catch(() => {})
}

function timed(write: Write, spawnedAt: number): Write {
  let partial = ""
  return (chunk) => {
    write(chunk)
    const lines = (partial + chunk).split("\n")
    partial = lines.pop() ?? ""
    const now = Date.now() - spawnedAt
    for (const text of lines) {
      const mark = /\[timing\] (\S+) (\d+)$/.exec(text.trim())
      if (mark) {
        timing.steps.push({ label: mark[1]!, ms: Number(mark[2]) - spawnedAt })
        performance.mark(`play:${mark[1]}`)
      } else timing.lines.push({ ms: now, text })
    }
  }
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
