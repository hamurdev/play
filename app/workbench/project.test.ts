import { describe, expect, test } from "bun:test"
import { draftKey, draftRecord, DraftWriter, startProject, type DraftRecord, type DraftStore } from "./drafts.ts"
import { Project, type ProjectEvents } from "./project.ts"
import type { Runtime } from "./session.ts"
import { createStore, type Store } from "./store.ts"

const encoder = new TextEncoder()

/** The runtime's file system in memory, with every call it gets. */
class StandIn implements Runtime {
  readonly files = new Map<string, Uint8Array>()
  readonly dirs = new Set<string>()
  readonly calls: string[] = []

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
  async startDev() {
    return { ready: Promise.resolve("") }
  }
  async stopDev() {}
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
  teardown() {}
}

class MemoryDrafts implements DraftStore {
  readonly records = new Map<string, DraftRecord>()
  async get(key: string) {
    return this.records.get(key)
  }
  async put(key: string, record: DraftRecord) {
    this.records.set(key, structuredClone(record))
  }
  async delete(key: string) {
    this.records.delete(key)
  }
}

const PAGE = "app/pages/index.ts"
const ABOUT = "app/pages/about.ts"
const SERVER = "server/routes/hello.ts"
const base = { [PAGE]: "home", [ABOUT]: "about", [SERVER]: "hello", "package.json": "{}" }

function workbench(files: Record<string, string> = base, pinned: string[] = []) {
  const runtime = new StandIn(files)
  const store = createStore()
  const reloaded: [string, string][] = []
  const moved: [string, string][] = []
  const events: ProjectEvents = {
    reload: (path, text) => reloaded.push([path, text]),
    moved: (from, to) => moved.push([from, to]),
  }
  const project = new Project(runtime, store, base, files, events, pinned)
  return { runtime, store, project, reloaded, moved }
}

const tabs = (store: Store) =>
  store.get().tabs.map(({ path, unsaved, changedInProject }) => ({ path, unsaved, changedInProject }))
const yes = async () => true
const no = async () => false

describe("the project model", () => {
  test("a save writes the one file to the runtime and reads nothing", async () => {
    const { runtime, store, project } = workbench()
    project.open(PAGE)
    project.edited(PAGE)
    expect(store.get().tabs[0]?.unsaved).toBe(true)
    expect(await project.save(PAGE, "edited", yes)).toEqual({ before: "home" })
    expect(runtime.calls).toEqual([`write ${PAGE}`])
    expect(project.files.get(PAGE)).toBe("edited")
    expect(project.diff().files).toEqual({ [PAGE]: "edited" })
    expect(tabs(store)).toEqual([{ path: PAGE, unsaved: false, changedInProject: false }])
  })

  test("a change the runtime reports is read for its paths only and reloads a clean tab", async () => {
    const { runtime, store, project, reloaded } = workbench()
    project.open(PAGE)
    runtime.put(PAGE, "written by hamur dev")
    runtime.put("bun.lock", "lock")
    await project.applyChanges([PAGE, "bun.lock"])
    expect(runtime.calls).toEqual([`read ${PAGE}`, "read bun.lock"])
    expect(reloaded).toEqual([[PAGE, "written by hamur dev"]])
    expect(project.files.get("bun.lock")).toBe("lock")
    expect(tabs(store)).toEqual([{ path: PAGE, unsaved: false, changedInProject: false }])
  })

  test("a change the runtime reports to a tab with unsaved text marks it and asks before its save", async () => {
    const { runtime, store, project, reloaded } = workbench()
    project.open(PAGE)
    project.edited(PAGE)
    runtime.put(PAGE, "written by hamur dev")
    await project.applyChanges([PAGE])
    expect(reloaded).toEqual([])
    expect(tabs(store)).toEqual([{ path: PAGE, unsaved: true, changedInProject: true }])

    runtime.calls.length = 0
    expect(await project.save(PAGE, "mine", no)).toBeUndefined()
    expect(runtime.calls).toEqual([])
    expect(tabs(store)).toEqual([{ path: PAGE, unsaved: true, changedInProject: true }])

    expect(await project.save(PAGE, "mine", yes)).toEqual({ before: "written by hamur dev" })
    expect(runtime.calls).toEqual([`write ${PAGE}`])
    expect(tabs(store)).toEqual([{ path: PAGE, unsaved: false, changedInProject: false }])
  })

  test("a file the runtime deletes closes its clean tab and leaves a tab with unsaved text open", async () => {
    const { runtime, store, project } = workbench()
    project.open(PAGE)
    project.open(ABOUT)
    project.edited(ABOUT)
    runtime.drop(PAGE)
    runtime.drop(ABOUT)
    await project.applyChanges([PAGE, ABOUT])
    expect(project.files.has(PAGE)).toBe(false)
    expect(tabs(store)).toEqual([{ path: ABOUT, unsaved: true, changedInProject: true }])
    expect(store.get().active).toBe(ABOUT)
  })

  test("a folder the runtime makes is read with the files in it", async () => {
    const { runtime, project } = workbench()
    runtime.put("app/components/Card.ts", "card")
    await project.applyChanges(["app/components"])
    expect(project.paths()).toContain("app/components/")
    expect(project.files.get("app/components/Card.ts")).toBe("card")
  })

  test("rename of a file keeps its open tab, its place and its editor", async () => {
    const { runtime, store, project, moved } = workbench()
    project.open(PAGE)
    project.open(ABOUT)
    project.open(SERVER)
    project.edited(ABOUT)
    await project.rename(ABOUT, "app/pages/team.ts")
    expect(runtime.calls).toEqual([`rename ${ABOUT} app/pages/team.ts`])
    expect(moved).toEqual([[ABOUT, "app/pages/team.ts"]])
    expect(tabs(store)).toEqual([
      { path: PAGE, unsaved: false, changedInProject: false },
      { path: "app/pages/team.ts", unsaved: true, changedInProject: false },
      { path: SERVER, unsaved: false, changedInProject: false },
    ])
    expect(store.get().active).toBe(SERVER)
    expect(project.files.get("app/pages/team.ts")).toBe("about")
    expect(project.files.has(ABOUT)).toBe(false)
  })

  test("rename of a folder moves the open tabs under it", async () => {
    const { store, project, moved } = workbench()
    project.open(SERVER)
    project.open(PAGE)
    await project.rename("app/pages", "app/routes")
    expect(moved).toEqual([[PAGE, "app/routes/index.ts"]])
    expect(store.get().tabs.map((tab) => tab.path)).toEqual([SERVER, "app/routes/index.ts"])
    expect(store.get().active).toBe("app/routes/index.ts")
    expect(project.paths()).toEqual([
      "app/",
      "app/routes/",
      "app/routes/about.ts",
      "app/routes/index.ts",
      "package.json",
      "server/",
      "server/routes/",
      SERVER,
    ])
  })

  test("delete of a file closes its tab", async () => {
    const { runtime, store, project } = workbench()
    project.open(PAGE)
    project.open(ABOUT)
    await project.remove(ABOUT)
    expect(runtime.calls).toEqual([`remove ${ABOUT}`])
    expect(store.get().tabs.map((tab) => tab.path)).toEqual([PAGE])
    expect(store.get().active).toBe(PAGE)
    expect(project.diff().files).toEqual({ [ABOUT]: null })
  })

  test("delete of a folder closes every tab under it", async () => {
    const { store, project } = workbench()
    project.open(SERVER)
    project.open(PAGE)
    project.open(ABOUT)
    await project.remove("app")
    expect(store.get().tabs.map((tab) => tab.path)).toEqual([SERVER])
    expect(store.get().active).toBe(SERVER)
    expect(project.paths()).toEqual(["package.json", "server/", "server/routes/", SERVER])
  })

  test("a failed runtime call leaves the model and the tabs as they were", async () => {
    const { runtime, store, project } = workbench()
    project.open(PAGE)
    runtime.rename = async () => {
      throw Object.assign(new Error("exists"), { code: "EEXIST" })
    }
    await expect(project.rename(PAGE, ABOUT)).rejects.toThrow("exists")
    expect(project.files.get(PAGE)).toBe("home")
    expect(store.get().tabs.map((tab) => tab.path)).toEqual([PAGE])
  })
})

describe("playground drafts", () => {
  const LINK_HASH = "v=0.2.0&files=abc"

  async function draftOf(
    project: Project,
    store: Store,
    key: string,
    drafts: DraftStore,
    texts = new Map<string, string>(),
  ) {
    const writer = new DraftWriter(
      drafts,
      key,
      () => draftRecord(project, store.get(), (path) => texts.get(path) ?? project.files.get(path), "0.2.0"),
      () => {},
    )
    project.subscribe(() => writer.schedule())
    store.subscribe(() => writer.schedule())
    return writer
  }

  test("a save on a share link writes the link's draft and leaves the base project's alone", async () => {
    const drafts = new MemoryDrafts()
    const own: DraftRecord = { version: "0.2.0", files: { [ABOUT]: "mine" }, unsaved: {}, open: [ABOUT], savedAt: 1 }
    await drafts.put("html", own)
    const link = { framework: "html", version: "0.2.0", files: { [PAGE]: "from the link" } }
    const key = await draftKey("html", LINK_HASH)
    expect(key).toMatch(/^html:link:[0-9a-f]{64}$/)

    const start = startProject(base, link, await drafts.get(key))
    const { store, project } = workbench(start.files, start.pinned)
    project.restore(start.open, start.active, [])
    const writer = await draftOf(project, store, key, drafts)
    await project.save(PAGE, "edited on the link", yes)
    await writer.flush()

    expect(drafts.records.get("html")).toEqual(own)
    expect(drafts.records.get(key)?.files).toEqual({ [PAGE]: "edited on the link" })
  })

  test("a draft on a link applies after the link's files, also where it went back to the base project", async () => {
    const drafts = new MemoryDrafts()
    const link = { framework: "html", version: "0.2.0", files: { [PAGE]: "from the link", [SERVER]: null } }
    const key = await draftKey("html", LINK_HASH)
    const first = startProject(base, link, undefined)
    const { store, project } = workbench(first.files, first.pinned)
    project.restore(first.open, first.active, [])
    const writer = await draftOf(project, store, key, drafts)
    await project.save(PAGE, "home", yes)
    await writer.flush()

    const again = startProject(base, link, await drafts.get(key))
    expect(again.files[PAGE]).toBe("home")
    expect(SERVER in again.files).toBe(false)
  })

  test("unsaved text comes back unsaved after a reload, with the tabs, the active tab and the preview path", async () => {
    const drafts = new MemoryDrafts()
    const { store, project } = workbench()
    project.open(PAGE)
    project.open(ABOUT)
    project.edited(PAGE)
    store.set({ preview: { path: "/about", live: true } })
    const texts = new Map([[PAGE, "typed, not saved"]])
    const writer = await draftOf(project, store, "html", drafts, texts)
    writer.schedule()
    await writer.flush()

    const record = drafts.records.get("html")!
    expect(record.files).toEqual({})
    expect(record.unsaved).toEqual({ [PAGE]: "typed, not saved" })

    const start = startProject(base, undefined, record)
    expect(start).toMatchObject({
      open: [PAGE, ABOUT],
      active: ABOUT,
      unsaved: { [PAGE]: "typed, not saved" },
      preview: "/about",
    })
    const reloaded = workbench(start.files)
    reloaded.project.restore(start.open, start.active, Object.keys(start.unsaved))
    expect(tabs(reloaded.store)).toEqual([
      { path: PAGE, unsaved: true, changedInProject: false },
      { path: ABOUT, unsaved: false, changedInProject: false },
    ])
    expect(reloaded.project.files.get(PAGE)).toBe("home")
  })
})
