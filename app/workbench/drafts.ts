import { isProjectPath, type LinkInput } from "../../shared/link.ts"
import { applyLink, tabsToOpen } from "../../shared/project.ts"
import type { Project } from "./project.ts"
import type { PlayState } from "./store.ts"

/** A playground draft: what a reload brings back for one base project, share link or import. */
export interface DraftRecord {
  version: string
  files: Record<string, string | null>
  unsaved: Record<string, string>
  open: string[]
  active?: string
  preview?: string
  app?: string
  savedAt: number
}

export interface DraftStore {
  get(key: string): Promise<DraftRecord | undefined>
  put(key: string, record: DraftRecord): Promise<void>
  delete(key: string): Promise<void>
}

export const DRAFTS_OFF = "Drafts are off in this window."

export const DRAFT_DELAY_MS = 400

const DATABASE = "hamur-play"
const STORE = "drafts"

/** The first form of a draft, a diff of one framework's project in `localStorage`, read once into its record. */
export const legacyDraftKey = (framework: string) => `hamur-play:draft:${framework}`

/**
 * `<framework>` for a base project, `<framework>:import:<owner>/<repo>/<sha>/<dir>` for an import, and either followed by
 * `:link:<SHA-256 hex of the hash>` for a share link on it.
 */
export async function draftKey(framework: string, linkHash?: string, imported?: string): Promise<string> {
  const key = imported === undefined ? framework : `${framework}:import:${imported}`
  if (linkHash === undefined) return key
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(linkHash))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  return `${key}:link:${hex}`
}

const isRecordOf = (value: unknown, valid: (text: unknown) => boolean): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.entries(value).every(([path, text]) => isProjectPath(path) && valid(text))

export function isDraftRecord(value: unknown): value is DraftRecord {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.version === "string" &&
    isRecordOf(record.files, (text) => typeof text === "string" || text === null) &&
    isRecordOf(record.unsaved, (text) => typeof text === "string") &&
    Array.isArray(record.open) &&
    record.open.every((path) => typeof path === "string" && isProjectPath(path)) &&
    (record.active === undefined || typeof record.active === "string") &&
    (record.preview === undefined || typeof record.preview === "string") &&
    (record.app === undefined || typeof record.app === "string") &&
    typeof record.savedAt === "number"
  )
}

/** Runs one request in a transaction of its own, committed at once, and resolves when the transaction has committed. */
function request<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  make: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const sent = make(transaction.objectStore(STORE))
    // A page frozen in the back/forward cache cannot commit a transaction it left to auto-commit, and that one blocks every other page's.
    transaction.commit()
    transaction.oncomplete = () => resolve(sent.result)
    transaction.onabort = () => reject(transaction.error ?? sent.error)
  })
}

/** The drafts of this browser in IndexedDB; undefined when the browser refuses it (a private window). */
export async function openDrafts(): Promise<DraftStore | undefined> {
  let db: IDBDatabase
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(DATABASE, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
      opening.onblocked = () => reject(new Error(`${DATABASE} is held open at an older version by another page.`))
    })
  } catch {
    return undefined
  }
  db.onversionchange = () => db.close()
  return {
    async get(key) {
      const value: unknown = await request(db, "readonly", (store) => store.get(key))
      return isDraftRecord(value) ? value : undefined
    },
    async put(key, record) {
      await request(db, "readwrite", (store) => store.put(record, key))
    },
    async delete(key) {
      await request(db, "readwrite", (store) => store.delete(key))
    },
  }
}

/** Moves the `localStorage` draft of `framework` into its record, unless that record exists, and removes the key. */
export async function moveLegacyDraft(
  storage: Pick<Storage, "getItem" | "removeItem">,
  framework: string,
  drafts: DraftStore,
  version: string,
): Promise<void> {
  const key = legacyDraftKey(framework)
  const stored = storage.getItem(key)
  if (stored === null) return
  let files: unknown
  try {
    files = JSON.parse(stored)
  } catch {
    files = undefined
  }
  if (
    isRecordOf(files, (text) => typeof text === "string" || text === null) &&
    Object.keys(files as object).length > 0 &&
    !(await drafts.get(framework))
  )
    await drafts.put(framework, {
      version,
      files: files as Record<string, string | null>,
      unsaved: {},
      open: [],
      savedAt: Date.now(),
    })
  storage.removeItem(key)
}

export interface Start {
  files: Record<string, string>
  /** Deletions of the link that the base project has no file for. */
  skipped: string[]
  open: string[]
  active?: string
  unsaved: Record<string, string>
  preview?: string
  /** The workspace app the draft or the link ran. */
  app?: string
  /** The paths the link sets, which a draft on it keeps. */
  pinned: string[]
}

/** The project a page starts with: the base project, then the share link's files, then the draft. */
export function startProject(
  base: Record<string, string>,
  link: LinkInput | undefined,
  draft: DraftRecord | undefined,
): Start {
  const linked = link?.files ?? {}
  const fromLink = applyLink(base, linked)
  const files = draft ? applyLink(fromLink.files, draft.files).files : fromLink.files
  const open = draft?.open.length
    ? draft.open.filter((path) => path in files)
    : tabsToOpen(link?.open, { ...linked, ...draft?.files }, files)
  const unsaved = Object.fromEntries(Object.entries(draft?.unsaved ?? {}).filter(([path]) => open.includes(path)))
  return {
    files,
    skipped: fromLink.skipped,
    open,
    active: draft?.active !== undefined && open.includes(draft.active) ? draft.active : open[0],
    unsaved,
    preview: draft?.preview ?? link?.preview,
    app: draft?.app ?? link?.app,
    pinned: Object.keys(linked),
  }
}

/** The record of the page as it is: the project's draft files, the text of each unsaved tab, the tabs and the preview path. */
export function draftRecord(
  project: Project,
  state: PlayState,
  textOf: (path: string) => string | undefined,
  version: string,
): DraftRecord {
  const unsaved: Record<string, string> = {}
  for (const tab of state.tabs) {
    const text = tab.unsaved ? textOf(tab.path) : undefined
    if (text !== undefined) unsaved[tab.path] = text
  }
  return {
    version,
    files: project.draftFiles(),
    unsaved,
    open: state.tabs.map((tab) => tab.path),
    active: state.active,
    preview: state.preview.path,
    app: state.app,
    savedAt: Date.now(),
  }
}

/** Writes the record of one draft key `DRAFT_DELAY_MS` after the last change. */
export class DraftWriter {
  #timer: ReturnType<typeof setTimeout> | undefined
  #stopped = false
  #failed = false

  constructor(
    private readonly drafts: DraftStore | undefined,
    readonly key: string,
    private readonly collect: () => DraftRecord,
    private readonly failed: () => void,
  ) {}

  schedule(): void {
    if (this.#stopped || !this.drafts) return
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.flush(), DRAFT_DELAY_MS)
  }

  /** Writes now what a scheduled write would have written. */
  async flush(): Promise<void> {
    if (this.#timer === undefined) return
    clearTimeout(this.#timer)
    this.#timer = undefined
    if (this.#stopped || !this.drafts) return
    try {
      await this.drafts.put(this.key, this.collect())
    } catch {
      if (this.#failed) return
      this.#failed = true
      this.failed()
    }
  }

  /** Writes what is scheduled, and nothing after it. */
  close(): Promise<void> {
    const flushed = this.flush()
    this.#stopped = true
    return flushed
  }

  /** Deletes the record and writes no other. */
  async reset(): Promise<void> {
    this.#stopped = true
    clearTimeout(this.#timer)
    this.#timer = undefined
    await this.drafts?.delete(this.key)
  }
}
