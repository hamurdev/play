import { describe, expect, test } from "bun:test"
import { BootError, bootError } from "../../shared/boot.ts"
import { MONOREPO } from "../../shared/fixtures/monorepo.ts"
import { Apps, devCommand, HAMUR_BIN } from "./apps.ts"
import { RuntimeQueue } from "./queue.ts"
import { StandIn } from "./stand-in.ts"
import { createStore } from "./store.ts"

const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: unknown) => error,
  )

function workbench(files: Record<string, string>) {
  const runtime = new StandIn({ ...files, [HAMUR_BIN]: "" })
  const store = createStore()
  const notes: string[] = []
  const lines: string[] = []
  const apps = new Apps({
    store,
    queue: new RuntimeQueue(async () => {}),
    runtime: () => runtime,
    start: async (app) => {
      if (app === undefined) throw new BootError(bootError.noApp())
      await runtime.startDev((text) => lines.push(text), app)
    },
    note: (text) => notes.push(text),
  })
  return { runtime, store, apps, notes, lines }
}

describe("hamur dev in a workspace app", () => {
  test("runs in the app's folder with its own node_modules/hamur when it has one", async () => {
    const runtime = new StandIn({ [`apps/web/${HAMUR_BIN}`]: "", [HAMUR_BIN]: "" })
    const lines: string[] = []
    await runtime.startDev((text) => lines.push(text), "apps/web")
    expect(runtime.command).toEqual({
      cwd: "apps/web",
      argv: [HAMUR_BIN, "dev", "--port", "3000"],
      line: "$ cd apps/web && hamur dev --port 3000\n",
    })
    expect(lines).toEqual(["$ cd apps/web && hamur dev --port 3000\n"])
  })

  test("runs with the root's node_modules/hamur, where npm hoists it", async () => {
    const runtime = new StandIn({ [HAMUR_BIN]: "" })
    await runtime.startDev(() => {}, "apps/admin")
    expect(runtime.command?.argv).toEqual([`../../${HAMUR_BIN}`, "dev", "--port", "3000"])
    expect(runtime.command?.cwd).toBe("apps/admin")
  })

  test("a project that is one app runs at its root", async () => {
    const command = await devCommand("", async (path) => path === HAMUR_BIN)
    expect(command).toEqual({ cwd: "", argv: [HAMUR_BIN, "dev", "--port", "3000"], line: "$ hamur dev --port 3000\n" })
  })

  test("with no node_modules/hamur up to the root, the dev step says so", async () => {
    const runtime = new StandIn({ "apps/web/package.json": "{}" })
    const error = await outcome(runtime.startDev(() => {}, "apps/web"))
    expect(error).toBeInstanceOf(BootError)
    expect((error as BootError).message).toBe(
      "hamur is not installed for apps/web: no node_modules/hamur from apps/web up to the project's root.",
    )
    expect(((await outcome(devCommand("", async () => false))) as BootError).message).toBe(
      "hamur is not installed for the project: no node_modules/hamur from the project up to the project's root.",
    )
  })
})

describe("the workspace apps", () => {
  test("the monorepo runs apps/admin first, and the picker is shown", async () => {
    const { store, apps, runtime } = workbench(MONOREPO)
    apps.read(MONOREPO)
    expect(store.get().apps).toEqual(["apps/admin", "apps/web"])
    expect(store.get().layers).toEqual(["packages/base"])
    expect(apps.choose(undefined)).toBe("apps/admin")
    expect(apps.picker).toBe(true)
    expect(apps.name("apps/web")).toBe("@acme/web")
    await apps.start()
    expect(runtime.calls).toEqual(["startDev apps/admin"])
  })

  test("a switch stops hamur dev before it starts it in the other app", async () => {
    const { store, apps, runtime } = workbench(MONOREPO)
    apps.read(MONOREPO)
    apps.choose(undefined)
    await apps.start()
    await apps.switch("apps/web")
    expect(runtime.calls).toEqual(["startDev apps/admin", "stopDev", "startDev apps/web"])
    expect(store.get().app).toBe("apps/web")
  })

  test("the picker is absent with one app", () => {
    const { apps, store } = workbench({ "package.json": "{}", "hamur.config.ts": "" })
    apps.read({ "package.json": "{}", "hamur.config.ts": "" })
    expect(store.get().apps).toEqual([""])
    expect(apps.choose(undefined)).toBe("")
    expect(apps.picker).toBe(false)
  })

  test("an app the link or draft asks for runs when it is one, and a note says when it is not", () => {
    const { apps, notes } = workbench(MONOREPO)
    apps.read(MONOREPO)
    expect(apps.choose("apps/web")).toBe("apps/web")
    expect(notes).toEqual([])
    expect(apps.choose("packages/base")).toBe("apps/admin")
    expect(notes).toEqual(["packages/base is not an app of this workspace; running apps/admin."])
  })

  test("a workspace with no app stops the dev step with its message", async () => {
    const files = { "package.json": JSON.stringify({ workspaces: ["packages/*"] }), "packages/a/package.json": "{}" }
    const { apps } = workbench(files)
    apps.read(files)
    expect(apps.choose(undefined)).toBeUndefined()
    const error = await outcome(apps.start())
    expect((error as BootError).message).toBe(
      'This workspace has no app: no member has a hamur.config file and a "dev" script that runs hamur dev.',
    )
  })

  test("is read again when a package.json changes, and the first app starts when the running one is no longer an app", async () => {
    const { store, apps, runtime } = workbench(MONOREPO)
    const files = new Map(Object.entries(MONOREPO))
    apps.read(files)
    apps.choose(undefined)
    await apps.start()
    files.set("apps/web/app/pages/index.ts", "edited")
    expect(apps.changed(files)).toBeUndefined()
    files.set("apps/admin/package.json", JSON.stringify({ name: "@acme/admin", scripts: { build: "hamur build" } }))
    await apps.changed(files)
    expect(store.get().apps).toEqual(["apps/web"])
    expect(store.get().app).toBe("apps/web")
    expect(runtime.calls).toEqual(["startDev apps/admin", "stopDev", "startDev apps/web"])
  })
})
