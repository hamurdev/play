import { describe, expect, test } from "bun:test"
import { applySavedSizes, Layout, LAYOUT_KEY } from "./layout.ts"

class Memory {
  readonly items = new Map<string, string>()
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.items.set(key, value)
  }
}

describe("the layout", () => {
  test("keeps each root's sizes under one key and reads them back in the next window", () => {
    const storage = new Memory()
    const first = new Layout(storage)
    expect(first.sizes("page")).toBeUndefined()
    first.save("page", { code: 60, preview: 40 })
    first.save("preview", { frame: 75, output: 25 })
    first.save("page", { code: 50, preview: 50 })
    expect(JSON.parse(storage.getItem(LAYOUT_KEY)!)).toEqual({
      page: { code: 50, preview: 50 },
      preview: { frame: 75, output: 25 },
    })
    const next = new Layout(storage)
    expect(next.sizes("page")).toEqual({ code: 50, preview: 50 })
    expect(next.sizes("preview")).toEqual({ frame: 75, output: 25 })
  })

  test("drops a record that is not sizes, and a root whose sizes are not numbers", () => {
    const storage = new Memory()
    storage.setItem(LAYOUT_KEY, "{not json")
    expect(new Layout(storage).sizes("page")).toBeUndefined()
    storage.setItem(LAYOUT_KEY, JSON.stringify({ page: { code: "60" }, code: { files: 20, editor: 80 }, list: [1] }))
    const layout = new Layout(storage)
    expect(layout.sizes("page")).toBeUndefined()
    expect(layout.sizes("list")).toBeUndefined()
    expect(layout.sizes("code")).toEqual({ files: 20, editor: 80 })
  })

  test("works without storage, and when a write is refused", () => {
    const none = new Layout(undefined)
    none.save("page", { code: 55, preview: 45 })
    expect(none.sizes("page")).toEqual({ code: 55, preview: 45 })
    const full = new Layout({
      getItem: () => null,
      setItem: () => {
        throw new DOMException("over the quota", "QuotaExceededError")
      },
    })
    full.save("page", { code: 55, preview: 45 })
    expect(full.sizes("page")).toEqual({ code: 55, preview: 45 })
  })
})

/** Runs the head script with `storage` as the window's `localStorage`; returns the properties it set on `<html>`. */
function headScript(storage: Pick<Storage, "getItem">): Record<string, string> {
  const set: Record<string, string> = {}
  const document = {
    documentElement: { style: { setProperty: (name: string, value: string) => void (set[name] = value) } },
  }
  const before = {
    localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  }
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true })
  Object.defineProperty(globalThis, "document", { value: document, configurable: true })
  try {
    applySavedSizes()
  } finally {
    for (const [name, descriptor] of Object.entries(before))
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
  }
  return set
}

describe("the head script", () => {
  test("gives each size the layout saved to the first paint, as the custom property its panel's class reads", () => {
    const storage = new Memory()
    const layout = new Layout(storage)
    layout.save("page", { code: 62, preview: 38 })
    layout.save("code", { files: 18.5, editor: 81.5 })
    expect(headScript(storage)).toEqual({
      "--size-page-code": "62 1 0px",
      "--size-page-preview": "38 1 0px",
      "--size-code-files": "18.5 1 0px",
      "--size-code-editor": "81.5 1 0px",
    })
  })

  test("sets nothing for a missing or broken record, a size that is not a number, or storage that throws", () => {
    const storage = new Memory()
    expect(headScript(storage)).toEqual({})
    storage.setItem(LAYOUT_KEY, "{not json")
    expect(headScript(storage)).toEqual({})
    storage.setItem(LAYOUT_KEY, JSON.stringify({ page: { code: "60", preview: -1 }, preview: null }))
    expect(headScript(storage)).toEqual({})
    expect(
      headScript({
        getItem: () => {
          throw new DOMException("storage is off", "SecurityError")
        },
      }),
    ).toEqual({})
  })
})
