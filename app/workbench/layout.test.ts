import { describe, expect, test } from "bun:test"
import { Layout, LAYOUT_KEY } from "./layout.ts"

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
