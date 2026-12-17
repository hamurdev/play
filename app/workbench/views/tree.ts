import { createMenuHandle, type MenuHandle } from "@hamur/ui-web/menu"
import { fileKind, treeChanges, treeChildren, treeEntry } from "../../../shared/tree.ts"
import { fieldPath } from "../project.ts"
import type { Store } from "../store.ts"
import { cloneTemplate, keepFromPart } from "./templates.ts"

type Valued = HTMLElement & { value: unknown }
type TreeRoot = Valued & { expanded: unknown[] }
type Row = Valued & { selectable?: boolean; expandable?: boolean }
type MenuRoot = HTMLElement & { handle?: MenuHandle; onOpenChangeComplete?: (open: boolean) => void }

const valueOf = (event: Event) => (event as CustomEvent<{ value: unknown }>).detail.value

export interface TreeCommands {
  open(path: string): void
  create(path: string, folder: boolean): void
  rename(from: string, to: string): void
  remove(path: string, folder: boolean): void
  exists(path: string): boolean
}

/**
 * The Files tree, updated by path: a row is inserted for a path the project gains and removed for one it loses, and every
 * other row stays with its focus and its open state. New file, New folder and Rename are a field in the tree. Each row's `…`
 * opens the island's one row menu (Rename, New file here, New folder here, Delete), whose choice runs once the menu has closed
 * and given the focus back, so that a field it opens keeps it.
 */
export class TreeView {
  readonly #rows = new Map<string, Row>()
  readonly #folders = new Set<string>()
  #keys: readonly string[] = []
  #closeField: (() => void) | undefined
  #ids = 0
  #kinds: { apps: readonly string[]; layers: readonly string[]; running?: string } = { apps: [], layers: [] }
  #target: { path: string; folder: boolean } | undefined
  #chosen: string | undefined
  readonly #menu: MenuHandle
  private readonly tree: TreeRoot

  constructor(
    private readonly island: HTMLElement,
    tree: HTMLElement,
    private readonly store: Store,
    private readonly commands: TreeCommands,
    private readonly signal: AbortSignal,
  ) {
    this.tree = tree as TreeRoot
    const on = (type: string, listener: (event: Event) => void) => tree.addEventListener(type, listener, { signal })
    on("valuechange", (event) => {
      const path = valueOf(event)
      if (typeof path === "string" && path !== store.get().active) commands.open(path)
    })
    on("expandedchange", (event) => {
      const paths = (valueOf(event) as unknown[]).filter((path): path is string => typeof path === "string")
      store.set({ expanded: new Set(paths) })
    })
    const menu = island.querySelector<MenuRoot>("[data-row-actions]")!
    this.#menu = menu.handle = createMenuHandle()
    menu.onOpenChangeComplete = (open) => {
      if (!open) requestAnimationFrame(() => this.#run())
    }
    for (const item of island.querySelectorAll<HTMLElement>("[data-row-action]"))
      item.addEventListener("click", () => (this.#chosen = item.dataset.rowAction), { signal })
  }

  #run(): void {
    const target = this.#target
    const action = this.#chosen
    this.#chosen = undefined
    if (!target || !action) return
    const dir = target.folder ? target.path : treeEntry(target.path).parent
    if (action === "rename") this.rename(target.path, target.folder)
    else if (action === "delete") this.commands.remove(target.path, target.folder)
    else if (action === "new-file") this.create(false, dir)
    else if (action === "new-folder") this.create(true, dir)
  }

  /** Shows the project's paths, folders ending in `/`. */
  update(keys: readonly string[]): void {
    const { added, removed } = treeChanges(this.#keys, keys)
    if (!added.length && !removed.length) return
    this.#keys = [...keys]
    for (const key of removed) {
      this.#rows.get(key)?.remove()
      this.#rows.delete(key)
    }
    const children = treeChildren(keys)
    const expanded = new Set(this.store.get().expanded)
    for (const key of added) {
      const entry = treeEntry(key)
      const row = this.#row(entry.path, entry.name, entry.folder)
      const siblings = children.get(entry.parent) ?? []
      const next = siblings
        .slice(siblings.indexOf(key) + 1)
        .map((sibling) => this.#rows.get(sibling))
        .find((sibling) => sibling?.parentNode)
      if (next) next.parentNode!.insertBefore(row, next)
      else this.#container(entry.parent).append(row)
      this.#rows.set(key, row)
      if (entry.folder && !this.#folders.has(entry.path)) expanded.add(entry.path)
    }
    this.#folders.clear()
    for (const key of keys) if (key.endsWith("/")) this.#folders.add(key.slice(0, -1))
    for (const path of expanded) if (!this.#folders.has(path)) expanded.delete(path)
    this.#expand(expanded)
    this.select(this.store.get().active)
  }

  /** Marks the folders that are workspace apps (`data-kind="app"`) or layer packages (`"layer"`), and the app that runs. */
  kinds(apps: readonly string[], layers: readonly string[], running: string | undefined): void {
    this.#kinds = { apps, layers, running }
    for (const [key, row] of this.#rows) if (key.endsWith("/")) this.#mark(row, key.slice(0, -1))
  }

  #mark(row: Row, path: string): void {
    const kind = this.#kinds.apps.includes(path) ? "app" : this.#kinds.layers.includes(path) ? "layer" : undefined
    if (kind) row.dataset.kind = kind
    else delete row.dataset.kind
    if (path === this.#kinds.running) row.dataset.running = ""
    else delete row.dataset.running
  }

  /** Selects the row of the active file, or none. */
  select(active: string | undefined): void {
    this.tree.value = active ?? null
  }

  /** A field for the name of a new file or folder, at the top of `dir`: the folder of the active file unless given. */
  create(folder: boolean, dir = this.#activeDir()): void {
    this.#closeField?.()
    if (dir) this.#expand(new Set([...this.store.get().expanded, dir]))
    const field = cloneTemplate(this.island, "tree-field")
    this.#container(dir).prepend(field)
    this.#field(field, {
      dir,
      value: "",
      label: folder ? "Name of the new folder" : "Name of the new file",
      commit: (path) => this.commands.create(path, folder),
    })
  }

  /** A field in place of the row's name. */
  rename(path: string, folder: boolean): void {
    const row = this.#rows.get(folder ? `${path}/` : path)
    if (!row) return
    this.#closeField?.()
    const entry = treeEntry(path)
    const field = cloneTemplate(this.island, "tree-field")
    row.dataset.editing = ""
    row.querySelector(":scope > hamur-tree-item-content")!.after(field)
    this.#field(field, {
      dir: entry.parent,
      value: entry.name,
      current: path,
      label: `New name of ${path}`,
      commit: (to) => this.commands.rename(path, to),
      closed: () => delete row.dataset.editing,
    })
  }

  #field(
    field: HTMLElement,
    options: {
      dir: string
      value: string
      current?: string
      label: string
      commit(path: string): void
      closed?(): void
    },
  ): void {
    const input = field.querySelector<HTMLInputElement>("[data-field-input]")!
    const error = field.querySelector("[data-field-error]")!
    const own = new AbortController()
    const signal = AbortSignal.any([this.signal, own.signal])
    input.value = options.value
    input.setAttribute("aria-label", options.label)
    let open = true
    const close = () => {
      if (!open) return
      open = false
      own.abort()
      field.remove()
      options.closed?.()
      if (this.#closeField === close) this.#closeField = undefined
    }
    const submit = () => {
      const result = fieldPath(options.dir, input.value, (path) => this.commands.exists(path), options.current)
      if (result === undefined) return close()
      if ("error" in result) {
        error.textContent = result.error
        return
      }
      close()
      options.commit(result.path)
    }
    input.addEventListener(
      "keydown",
      (event) => {
        keepFromPart(event)
        if (event.key === "Enter") {
          event.preventDefault()
          submit()
        } else if (event.key === "Escape") {
          event.preventDefault()
          close()
        }
      },
      { signal },
    )
    input.addEventListener("input", () => (error.textContent = ""), { signal })
    input.addEventListener("blur", submit, { signal })
    for (const type of ["pointerdown", "click"]) field.addEventListener(type, keepFromPart, { signal })
    this.signal.addEventListener("abort", close, { once: true, signal: own.signal })
    this.#closeField = close
    input.focus()
    const dot = options.value.lastIndexOf(".")
    input.setSelectionRange(0, dot > 0 ? dot : options.value.length)
  }

  #row(path: string, name: string, folder: boolean): Row {
    const row = folder
      ? cloneTemplate<Row>(this.island, "tree-folder")
      : cloneTemplate<Row>(this.island, "tree-file", fileKind(path))
    row.value = path
    row.dataset.path = path
    if (folder) {
      row.selectable = false
      row.expandable = true
      this.#mark(row, path)
    }
    row.querySelector("[data-name]")!.textContent = name
    const trigger = row.querySelector<HTMLButtonElement>(":scope > hamur-tree-item-content [data-row-menu]")!
    trigger.id = `play-row-${++this.#ids}`
    trigger.setAttribute("aria-label", `Actions for ${path}`)
    const listen = (type: string, listener: (event: Event) => void) =>
      trigger.addEventListener(type, listener, { signal: this.signal })
    listen("pointerdown", keepFromPart)
    listen("keydown", keepFromPart)
    listen("click", (event) => {
      keepFromPart(event)
      this.#target = { path: row.dataset.path!, folder }
      this.#menu.open(trigger.id)
    })
    return row
  }

  #container(folder: string): Element {
    if (!folder) return this.tree
    return this.#rows.get(`${folder}/`)?.querySelector(":scope > hamur-tree-group") ?? this.tree
  }

  #activeDir(): string {
    const active = this.store.get().active
    return active?.includes("/") ? active.slice(0, active.lastIndexOf("/")) : ""
  }

  #expand(expanded: Set<string>): void {
    this.store.set({ expanded })
    this.tree.expanded = [...expanded]
  }
}
