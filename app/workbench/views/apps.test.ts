import { expect, test } from "bun:test"
import { Apps } from "../apps.ts"
import { RuntimeQueue } from "../queue.ts"
import { StandIn } from "../stand-in.ts"
import { createStore } from "../store.ts"
import { AppPicker } from "./apps.ts"

function picker(parts: Record<string, unknown>) {
  const store = createStore()
  const runtime = new StandIn({})
  const apps = new Apps({
    store,
    queue: new RuntimeQueue(async () => {}),
    runtime: () => runtime,
    start: async () => {},
    note: () => {},
  })
  const island = { querySelector: (selector: string) => parts[selector] ?? null } as unknown as HTMLElement
  const view = new AppPicker(island, apps, () => {}, new AbortController().signal)
  return { store, view }
}

test("a one-app project keeps the picker hidden", () => {
  const select = { hidden: false, value: undefined as unknown, addEventListener() {} }
  const { store, view } = picker({ "[data-app]": select })
  expect(select.hidden).toBe(true)
  store.set({ apps: [""], app: "" })
  view.render(store.get())
  expect(select.hidden).toBe(true)
  expect(select.value).toBe("")
})

test("an island without the picker's parts renders the apps without throwing", () => {
  const { store, view } = picker({})
  store.set({ apps: ["apps/admin", "apps/web"], app: "apps/admin" })
  expect(() => view.render(store.get())).not.toThrow()
})
