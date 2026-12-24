export interface Disk {
  read(path: string): string | undefined
  /** The names in a folder, folders ending in `/`. */
  list(dir: string): string[] | undefined
}

const split = (path: string): [dir: string, name: string] => {
  const at = path.lastIndexOf("/")
  return [path.slice(0, at), path.slice(at + 1)]
}

/**
 * The project under `root` as TypeScript reads it: each folder is listed once and each file read once until `changed`
 * names it, and whether a path exists comes from the listings alone.
 */
export class Files {
  /** Grows with every change, so an unchanged number means an unchanged project. */
  generation = 0
  readonly #listings = new Map<string, ReadonlySet<string>>()
  readonly #texts = new Map<string, string | undefined>()
  readonly #versions = new Map<string, { text: string | undefined; version: number }>()
  #open = new Map<string, string>()

  constructor(
    readonly root: string,
    private readonly disk: Disk,
    /** TypeScript's own declaration files by path, which are in no project. */
    private readonly libs: ReadonlyMap<string, string>,
  ) {}

  /** The texts of the editor, which stand in for the files'. */
  open(texts: Record<string, string>): void {
    const next = new Map(Object.entries(texts))
    if (next.size === this.#open.size && [...next].every(([path, text]) => this.#open.get(path) === text)) return
    this.#open = next
    this.generation++
  }

  read(path: string): string | undefined {
    const text = this.libs.get(path) ?? this.#open.get(path)
    if (text !== undefined) return text
    if (!this.#texts.has(path)) this.#texts.set(path, this.fileExists(path) ? this.disk.read(path) : undefined)
    return this.#texts.get(path)
  }

  /** A number that stays while the text does. */
  version(path: string): string {
    const text = this.read(path)
    const last = this.#versions.get(path)
    if (last && last.text === text) return String(last.version)
    const version = (last?.version ?? 0) + 1
    this.#versions.set(path, { text, version })
    return String(version)
  }

  fileExists(path: string): boolean {
    if (this.libs.has(path)) return true
    const [dir, name] = split(path)
    return this.#listing(dir)?.has(name) ?? false
  }

  directoryExists(folder: string): boolean {
    // TypeScript asks with the slash an import such as `./` ends in.
    const path = folder.endsWith("/") ? folder.slice(0, -1) : folder
    if (path === this.root) return true
    if (!path.startsWith(`${this.root}/`)) return false
    const [dir, name] = split(path)
    return this.#listing(dir)?.has(`${name}/`) ?? false
  }

  entries(dir: string): { files: string[]; directories: string[] } {
    const names = [...(this.#listing(dir) ?? [])].sort()
    return {
      files: names.filter((name) => !name.endsWith("/")),
      directories: names.filter((name) => name.endsWith("/")).map((name) => name.slice(0, -1)),
    }
  }

  /** Forgets what is held of `paths`; true when a file or folder came or went. */
  changed(paths: readonly string[]): boolean {
    this.generation++
    const dirs = new Set<string>()
    for (const path of paths) {
      this.#texts.delete(path)
      dirs.add(split(path)[0])
      dirs.add(path)
    }
    let moved = false
    for (const dir of [...dirs].sort()) {
      const before = this.#listings.get(dir)
      if (!before) continue
      this.#listings.delete(dir)
      const after = this.#listing(dir) ?? new Set()
      if (before.size === after.size && [...before].every((name) => after.has(name))) continue
      moved = true
      for (const name of before) if (!after.has(name)) this.#forget(`${dir}/${name}`)
      for (const name of after) if (!before.has(name)) this.#texts.delete(`${dir}/${name}`)
    }
    return moved
  }

  #forget(path: string): void {
    if (!path.endsWith("/")) {
      this.#texts.delete(path)
      return
    }
    for (const map of [this.#listings, this.#texts] as Map<string, unknown>[])
      for (const key of [...map.keys()]) if (`${key}/`.startsWith(path)) map.delete(key)
  }

  #listing(dir: string): ReadonlySet<string> | undefined {
    let names = this.#listings.get(dir)
    if (!names && this.directoryExists(dir)) this.#listings.set(dir, (names = new Set(this.disk.list(dir))))
    return names
  }
}
