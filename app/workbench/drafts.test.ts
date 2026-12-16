import { describe, expect, test } from "bun:test"
import {
  draftKey,
  DraftWriter,
  isDraftRecord,
  legacyDraftKey,
  moveLegacyDraft,
  startProject,
  type DraftRecord,
  type DraftStore,
} from "./drafts.ts"

const record = (patch: Partial<DraftRecord> = {}): DraftRecord => ({
  version: "0.2.0",
  files: {},
  unsaved: {},
  open: [],
  savedAt: 1,
  ...patch,
})

function memory(): DraftStore & { records: Map<string, DraftRecord>; puts: number } {
  const records = new Map<string, DraftRecord>()
  return {
    records,
    puts: 0,
    async get(key) {
      return records.get(key)
    },
    async put(key, value) {
      this.puts++
      records.set(key, value)
    },
    async delete(key) {
      records.delete(key)
    },
  }
}

const PAGE = "app/pages/index.ts"
const base = { [PAGE]: "home", "app/pages/about.ts": "about", "package.json": "{}" }

describe("draft keys", () => {
  test("a base project's key is its framework, a share link's the SHA-256 of its hash", async () => {
    expect(await draftKey("html")).toBe("html")
    expect(await draftKey("html", "abc")).toBe(
      "html:link:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    )
  })

  test("an import's key names its folder at its commit, and a link on it adds its hash", async () => {
    const imported = "productdevbook/hamur/0123abc/examples/html-basic"
    expect(await draftKey("html", undefined, imported)).toBe(
      "html:import:productdevbook/hamur/0123abc/examples/html-basic",
    )
    expect(await draftKey("vue", "abc", imported)).toBe(
      "vue:import:productdevbook/hamur/0123abc/examples/html-basic:link:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    )
  })
})

describe("the project a page starts with", () => {
  test("the link's files, then the draft's", () => {
    const link = { framework: "html", version: "0.2.0", files: { [PAGE]: "link", "gone.ts": null }, preview: "/a" }
    const start = startProject(base, link, record({ files: { "app/pages/about.ts": "draft" }, open: [] }))
    expect(start.files).toEqual({ [PAGE]: "link", "app/pages/about.ts": "draft", "package.json": "{}" })
    expect(start.skipped).toEqual(["gone.ts"])
    expect(start.open).toEqual(["app/pages/about.ts", PAGE])
    expect(start.preview).toBe("/a")
    expect(start.pinned).toEqual([PAGE, "gone.ts"])
  })

  test("a draft's tabs that are gone and unsaved text of a tab it does not open are left out", () => {
    const start = startProject(
      base,
      undefined,
      record({ open: [PAGE, "missing.ts"], active: "missing.ts", unsaved: { "package.json": "x", [PAGE]: "typed" } }),
    )
    expect(start.open).toEqual([PAGE])
    expect(start.active).toBe(PAGE)
    expect(start.unsaved).toEqual({ [PAGE]: "typed" })
  })

  test("the draft's workspace app wins over the link's", () => {
    const link = { framework: "html", version: "0.3.0", files: {}, app: "apps/web" }
    expect(startProject(base, link, undefined).app).toBe("apps/web")
    expect(startProject(base, link, record({ app: "apps/admin" })).app).toBe("apps/admin")
    expect(isDraftRecord(record({ app: "apps/admin" }))).toBe(true)
    expect(isDraftRecord({ ...record(), app: 1 })).toBe(false)
  })

  test("a record whose paths leave the project is not a draft", () => {
    expect(isDraftRecord(record({ files: { "../etc/passwd": "x" } }))).toBe(false)
    expect(isDraftRecord(record({ open: ["/abs.ts"] }))).toBe(false)
    expect(isDraftRecord(record())).toBe(true)
  })
})

describe("the first draft in localStorage", () => {
  const storage = (value: string | null) => {
    const items = new Map<string, string>()
    if (value !== null) items.set(legacyDraftKey("html"), value)
    return {
      items,
      getItem: (key: string) => items.get(key) ?? null,
      removeItem: (key: string) => void items.delete(key),
    }
  }

  test("is read once into the record of its framework and its key removed", async () => {
    const drafts = memory()
    const local = storage(JSON.stringify({ [PAGE]: "saved", "package.json": null }))
    await moveLegacyDraft(local, "html", drafts, "0.2.0")
    expect(drafts.records.get("html")).toMatchObject({
      version: "0.2.0",
      files: { [PAGE]: "saved", "package.json": null },
    })
    expect(local.items.size).toBe(0)
  })

  test("does not replace a record that exists", async () => {
    const drafts = memory()
    await drafts.put("html", record({ files: { [PAGE]: "newer" } }))
    const local = storage(JSON.stringify({ [PAGE]: "older" }))
    await moveLegacyDraft(local, "html", drafts, "0.2.0")
    expect(drafts.records.get("html")?.files).toEqual({ [PAGE]: "newer" })
    expect(local.items.size).toBe(0)
  })

  test("that cannot be read is removed", async () => {
    const drafts = memory()
    const local = storage("{not json")
    await moveLegacyDraft(local, "html", drafts, "0.2.0")
    expect(drafts.records.size).toBe(0)
    expect(local.items.size).toBe(0)
  })
})

describe("the draft writer", () => {
  test("writes 400 ms after the last change, once", async () => {
    const drafts = memory()
    let count = 0
    const writer = new DraftWriter(
      drafts,
      "html",
      () => record({ savedAt: ++count }),
      () => {},
    )
    writer.schedule()
    await Bun.sleep(200)
    writer.schedule()
    await Bun.sleep(250)
    expect(drafts.puts).toBe(0)
    await Bun.sleep(300)
    expect(drafts.puts).toBe(1)
    expect(drafts.records.get("html")?.savedAt).toBe(1)
  })

  test("says once that drafts are off when a write fails", async () => {
    let said = 0
    const failing: DraftStore = {
      get: async () => undefined,
      put: async () => {
        throw new DOMException("quota", "QuotaExceededError")
      },
      delete: async () => {},
    }
    const writer = new DraftWriter(
      failing,
      "html",
      () => record(),
      () => said++,
    )
    for (let write = 0; write < 2; write++) {
      writer.schedule()
      await writer.flush()
    }
    expect(said).toBe(1)
  })

  test("Reset deletes the record and writes no other", async () => {
    const drafts = memory()
    await drafts.put("html", record())
    const writer = new DraftWriter(
      drafts,
      "html",
      () => record(),
      () => {},
    )
    writer.schedule()
    await writer.reset()
    writer.schedule()
    await writer.flush()
    expect(drafts.records.has("html")).toBe(false)
  })
})
