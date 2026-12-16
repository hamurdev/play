import { isProjectPath } from "../../shared/link.ts"
import { isShown, linkFiles } from "../../shared/project.ts"
import type { RuntimeQueue } from "./queue.ts"
import type { Runtime } from "./session.ts"
import type { Store, Tab } from "./store.ts"

export interface ProjectEvents {
  /** The runtime changed the file of an open tab that had no unsaved text; its editor takes `text`. */
  reload(path: string, text: string): void
  /** An open tab's file moved; its editor keeps its state under the new path. */
  moved(from: string, to: string): void
}

const decoder = new TextDecoder("utf-8", { fatal: true })

const within = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`)

/**
 * The path a name typed in the tree's field gives in the folder `dir` (`""` for the top): undefined for no name or for
 * `current` (a rename to the same name), else the path or the refusal to show under the field.
 */
export function fieldPath(
  dir: string,
  name: string,
  exists: (path: string) => boolean,
  current?: string,
): { path: string } | { error: string } | undefined {
  const typed = name.trim().replace(/^\/+/, "")
  if (!typed) return undefined
  const path = dir ? `${dir}/${typed}` : typed
  if (path === current) return undefined
  if (!isProjectPath(path)) return { error: `"${path}" is not a path inside the project.` }
  if (exists(path)) return { error: `${path} already exists.` }
  return { path }
}

/**
 * The project model: the text of every file in memory, its diff from the base project, the runtime's changes read by
 * path, the file commands and the tabs open on them. Every runtime call goes through the queue, and a command changes the
 * model only after the runtime did it.
 */
export class Project {
  readonly files = new Map<string, string>()
  readonly binary = new Set<string>()
  readonly folders = new Set<string>()
  readonly #listeners = new Set<() => void>()

  constructor(
    private readonly runtime: Runtime,
    private readonly queue: RuntimeQueue,
    private readonly store: Store,
    readonly base: Record<string, string>,
    files: Record<string, string>,
    private readonly events: ProjectEvents,
    private readonly pinned: readonly string[] = [],
  ) {
    for (const [path, text] of Object.entries(files)) this.#setFile(path, text)
  }

  /** Calls `listener` after every change of the files or folders. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** The files and folders in path order, folders ending in `/`. */
  paths(): string[] {
    return [...this.files.keys(), ...this.binary, ...[...this.folders].map((folder) => `${folder}/`)].sort()
  }

  exists(path: string): boolean {
    return this.files.has(path) || this.binary.has(path) || this.folders.has(path)
  }

  /** What a share link carries. */
  diff(): { files: Record<string, string | null>; leftOut: string[] } {
    return linkFiles(this.base, this.files, this.binary)
  }

  /** What a draft keeps: the diff, and the file at each path the share link set, so the draft applies over the link's files. */
  draftFiles(): Record<string, string | null> {
    const { files } = this.diff()
    for (const path of this.pinned) if (!this.binary.has(path)) files[path] = this.files.get(path) ?? null
    return files
  }

  /** Opens a tab on a text file and makes it active; false for a path that is not a text file of the project. */
  open(path: string): boolean {
    if (!this.files.has(path)) return false
    const { tabs } = this.store.get()
    this.store.set({
      tabs: tabs.some((tab) => tab.path === path) ? tabs : [...tabs, { path, unsaved: false, changedInProject: false }],
      active: path,
    })
    return true
  }

  /** The tabs a draft or a link opens; `unsaved` lists the ones whose text in the editor is not the file's. */
  restore(open: readonly string[], active: string | undefined, unsaved: readonly string[]): void {
    const tabs = [...new Set(open)]
      .filter((path) => this.files.has(path))
      .map((path) => ({ path, unsaved: unsaved.includes(path), changedInProject: false }))
    this.store.set({ tabs, active: tabs.some((tab) => tab.path === active) ? active : tabs[0]?.path })
  }

  activate(path: string): void {
    if (this.#tab(path)) this.store.set({ active: path })
  }

  close(path: string): void {
    const { tabs, active } = this.store.get()
    const rest = tabs.filter((tab) => tab.path !== path)
    this.store.set({ tabs: rest, active: active === path ? rest.at(-1)?.path : active })
  }

  /** The editor changed the tab's text. */
  edited(path: string): void {
    const tab = this.#tab(path)
    if (tab && !tab.unsaved) this.#patchTab(path, { unsaved: true })
  }

  /**
   * Writes one file to the runtime, then to the model, and reads nothing. When the runtime changed the file under the
   * tab's unsaved text, `confirm` is asked first; undefined when it said no, else the text the file had before.
   */
  async save(path: string, text: string, confirm: () => Promise<boolean>): Promise<{ before?: string } | undefined> {
    if (this.#tab(path)?.changedInProject && !(await confirm())) return undefined
    await this.queue.run(() => this.runtime.write(path, text))
    const before = this.files.get(path)
    this.#setFile(path, text)
    this.#patchTab(path, { unsaved: false, changedInProject: false })
    this.#changed()
    return { before }
  }

  async create(path: string): Promise<void> {
    await this.queue.run(() => this.runtime.write(path, ""))
    this.#setFile(path, "")
    this.#changed()
    this.open(path)
  }

  async createFolder(path: string): Promise<void> {
    await this.queue.run(() => this.runtime.mkdir(path))
    this.#addFolder(path)
    this.#changed()
  }

  /** Renames a file or a folder; an open tab under it keeps its editor and its place. */
  async rename(from: string, to: string): Promise<void> {
    await this.queue.run(() => this.runtime.rename(from, to))
    const move = (path: string) => (within(path, from) ? to + path.slice(from.length) : path)
    for (const [path, text] of [...this.files])
      if (within(path, from)) {
        this.files.delete(path)
        this.files.set(move(path), text)
      }
    for (const set of [this.binary, this.folders])
      for (const path of [...set])
        if (within(path, from)) {
          set.delete(path)
          set.add(move(path))
        }
    this.#addParents(to)
    const { tabs, active } = this.store.get()
    for (const tab of tabs) if (within(tab.path, from)) this.events.moved(tab.path, move(tab.path))
    this.store.set({
      tabs: tabs.map((tab) => ({ ...tab, path: move(tab.path) })),
      active: active === undefined ? undefined : move(active),
    })
    this.#changed()
  }

  /** Deletes a file or a folder and closes the tabs under it. */
  async remove(path: string): Promise<void> {
    await this.queue.run(() => this.runtime.remove(path))
    this.#drop(path)
    const { tabs, active } = this.store.get()
    const rest = tabs.filter((tab) => !within(tab.path, path))
    this.store.set({ tabs: rest, active: active !== undefined && within(active, path) ? rest.at(-1)?.path : active })
    this.#changed()
  }

  /**
   * Reads the paths the runtime reports changed, and nothing else. An open tab with no unsaved text takes the new text,
   * or closes when its file is gone; one with unsaved text keeps it and is marked changed in the project.
   */
  applyChanges(paths: readonly string[]): Promise<void> {
    return this.queue.run(() => this.#apply(paths))
  }

  async #apply(paths: readonly string[]): Promise<void> {
    const changed = new Map<string, string | null>()
    let touched = false
    const queue = [...new Set(paths)].sort()
    const seen = new Set(queue)
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const path = next
      if (!isProjectPath(path) || !isShown(path)) continue
      const bytes = await this.runtime.read(path).catch(() => undefined)
      if (bytes) {
        let text: string | undefined
        try {
          text = decoder.decode(bytes)
        } catch {
          text = undefined
        }
        if (text === undefined) {
          if (this.binary.has(path)) continue
          this.files.delete(path)
          this.binary.add(path)
          this.#addParents(path)
          changed.set(path, null)
        } else if (this.files.get(path) !== text) {
          this.#setFile(path, text)
          changed.set(path, text)
        }
        continue
      }
      const listed = await this.runtime.list(path).catch(() => undefined)
      if (listed) {
        if (!this.folders.has(path)) touched = true
        this.#addFolder(path)
        for (const entry of listed) {
          if (entry.endsWith("/")) {
            if (!this.folders.has(entry.slice(0, -1))) touched = true
            this.#addFolder(entry.slice(0, -1))
          } else if (!this.exists(entry) && !seen.has(entry)) {
            seen.add(entry)
            queue.push(entry)
          }
        }
        continue
      }
      if (!this.exists(path)) continue
      for (const file of this.files.keys()) if (within(file, path)) changed.set(file, null)
      this.#drop(path)
      touched = true
    }
    if (!changed.size && !touched) return
    const { tabs, active } = this.store.get()
    const next: Tab[] = []
    for (const tab of tabs) {
      if (!changed.has(tab.path)) next.push(tab)
      else if (tab.unsaved) next.push({ ...tab, changedInProject: true })
      else {
        const text = changed.get(tab.path)
        if (typeof text === "string") {
          this.events.reload(tab.path, text)
          next.push(tab)
        }
      }
    }
    if (next.length !== tabs.length || next.some((tab, at) => tab !== tabs[at]))
      this.store.set({
        tabs: next,
        active: next.some((tab) => tab.path === active) ? active : next.at(-1)?.path,
      })
    this.#changed()
  }

  #tab(path: string): Tab | undefined {
    return this.store.get().tabs.find((tab) => tab.path === path)
  }

  #patchTab(path: string, patch: Partial<Tab>): void {
    if (!this.#tab(path)) return
    this.store.set({ tabs: this.store.get().tabs.map((tab) => (tab.path === path ? { ...tab, ...patch } : tab)) })
  }

  #setFile(path: string, text: string): void {
    this.files.set(path, text)
    this.binary.delete(path)
    this.#addParents(path)
  }

  #addFolder(path: string): void {
    this.folders.add(path)
    this.#addParents(path)
  }

  #addParents(path: string): void {
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) this.folders.add(path.slice(0, at))
  }

  #drop(path: string): void {
    for (const set of [this.files, this.binary, this.folders])
      for (const key of [...set.keys()]) if (within(key, path)) set.delete(key)
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener()
  }
}
