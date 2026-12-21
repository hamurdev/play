import { BootError, bootError, DEV_PORT } from "../../shared/boot.ts"
import { notAnApp, packageOf, readWorkspace } from "../../shared/workspace.ts"
import type { RuntimeQueue } from "./queue.ts"
import type { Runtime } from "./session.ts"
import type { Store } from "./store.ts"

export const HAMUR_BIN = "node_modules/hamur/bin/hamur.ts"

/** How `hamur dev` runs for one workspace app: in `cwd`, relative to the project, as `bun <argv>`. */
export interface DevCommand {
  cwd: string
  argv: string[]
  /** The line Output shows for it. */
  line: string
}

/** `hamur dev` in `app`, with the first `node_modules/hamur` from that folder up to the project's root. */
export async function devCommand(app: string, exists: (path: string) => Promise<boolean>): Promise<DevCommand> {
  const parts = app ? app.split("/") : []
  const args = ["dev", "--port", String(DEV_PORT)]
  for (let up = 0; up <= parts.length; up++) {
    const dir = parts.slice(0, parts.length - up).join("/")
    if (await exists(dir ? `${dir}/${HAMUR_BIN}` : HAMUR_BIN))
      return {
        cwd: app,
        argv: [[...Array<string>(up).fill(".."), HAMUR_BIN].join("/"), ...args],
        line: `$ ${app ? `cd ${app} && ` : ""}hamur ${args.join(" ")}\n`,
      }
  }
  throw new BootError(bootError.noHamur(app))
}

export const WORKSPACE_FILE = /(?:^|\/)(?:package\.json|hamur\.config\.(?:ts|mts|js|mjs))$/

export interface AppsOptions {
  store: Store
  queue: RuntimeQueue
  runtime(): Runtime
  /** The `dev` step in `app`; undefined when the workspace has no app. */
  start(app: string | undefined): Promise<void>
  note(text: string): void
}

/**
 * The workspace apps of the project and the one `hamur dev` runs in: read again when a `package.json` or a `hamur.config`
 * file changes, switched through the runtime queue.
 */
export class Apps {
  #files: Record<string, string> = {}
  #read: string | undefined
  #started = false
  readonly #noted = new Set<string>()

  constructor(private readonly options: AppsOptions) {}

  /** Reads the workspace of `files` when its `package.json` and `hamur.config` files are not the ones read last; true when it read. */
  read(files: ReadonlyMap<string, string> | Record<string, string>): boolean {
    const entries = (files instanceof Map ? [...files] : Object.entries(files)) as [string, string][]
    const own = Object.fromEntries(
      entries.filter(([path]) => WORKSPACE_FILE.test(path)).sort(([a], [b]) => (a < b ? -1 : 1)),
    )
    const signature = JSON.stringify(own)
    if (signature === this.#read) return false
    this.#read = signature
    this.#files = own
    const { apps, layers, notes } = readWorkspace(own)
    for (const note of notes)
      if (!this.#noted.has(note)) {
        this.#noted.add(note)
        this.options.note(note)
      }
    this.options.store.set({ apps, layers })
    return true
  }

  /** The `name` of the app's `package.json`, or "". */
  name(app: string): string {
    const name = packageOf(this.#files, app)?.name
    return typeof name === "string" ? name : ""
  }

  /** Whether the preview's bar shows the app picker. */
  get picker(): boolean {
    return this.options.store.get().apps.length >= 2
  }

  /** The app that runs first: `asked` when it is a workspace app, else the first of the apps. */
  choose(asked: string | undefined): string | undefined {
    const { apps } = this.options.store.get()
    const app = asked !== undefined && apps.includes(asked) ? asked : apps[0]
    if (asked !== undefined && app !== asked && app !== undefined) this.options.note(notAnApp(asked, app))
    this.options.store.set({ app })
    return app
  }

  /** The first `hamur dev`, in the chosen app. */
  start(): Promise<void> {
    this.#started = true
    return this.options.queue.run(() => this.options.start(this.options.store.get().app))
  }

  /** Stops `hamur dev` and starts it in `app`. */
  switch(app: string | undefined): Promise<void> {
    return this.options.queue.run(async () => {
      await this.options.runtime().stopDev()
      this.options.store.set({ app })
      await this.options.start(app)
    })
  }

  /** After a change of the project: when the running app is no longer an app, the first app starts; undefined when nothing starts. */
  changed(files: ReadonlyMap<string, string>): Promise<void> | undefined {
    if (!this.read(files) || !this.#started) return undefined
    const { apps, app } = this.options.store.get()
    if (app !== undefined && apps.includes(app)) return undefined
    return this.switch(apps[0])
  }
}
