import { describe, expect, test } from "bun:test"
import { createAct, type Action } from "./act.ts"
import { Project } from "./project.ts"
import { RuntimeQueue } from "./queue.ts"
import { StandIn } from "./stand-in.ts"
import { createStore } from "./store.ts"

const PAGE = "app/pages/index.ts"
const ABOUT = "app/pages/about.ts"
const base = { [PAGE]: "home", [ABOUT]: "about", "package.json": "{}" }

const VERBS: [Action, string][] = [
  ["create", "create"],
  ["createFolder", "create the folder"],
  ["rename", "rename"],
  ["delete", "delete"],
  ["open", "open"],
  ["save", "save"],
  ["share", "make a link of the project"],
  ["reset", "reset the project"],
  ["restart", "restart hamur dev"],
  ["run", "run the command"],
]

const exists = () => Object.assign(new Error("file already exists"), { code: "EEXIST" })

function page() {
  const toasts: { title: string; description: string }[] = []
  const lines: string[] = []
  const act = createAct({ toast: (toast) => toasts.push(toast), write: (text) => lines.push(text) })
  return { act, toasts, lines }
}

describe("act", () => {
  test("an error of each action gives its toast and its Output line, and act resolves", async () => {
    for (const [action, verb] of VERBS) {
      const { act, toasts, lines } = page()
      await act(action, PAGE, async () => {
        throw exists()
      })
      expect(toasts).toEqual([{ title: `Could not ${verb} ${PAGE}`, description: "EEXIST: file already exists" }])
      expect(lines).toEqual([`[play] Could not ${verb} ${PAGE}: EEXIST: file already exists\n`])
    }
  })

  test("without a path the title is the verb alone, and an error with no code is named by its name", async () => {
    const { act, toasts, lines } = page()
    await act("share", undefined, async () => {
      throw new TypeError("crypto.subtle is undefined")
    })
    expect(toasts).toEqual([
      { title: "Could not make a link of the project", description: "TypeError: crypto.subtle is undefined" },
    ])
    expect(lines).toEqual(["[play] Could not make a link of the project: TypeError: crypto.subtle is undefined\n"])
  })

  test("a command that resolves shows nothing", async () => {
    const { act, toasts, lines } = page()
    await act("save", PAGE, async () => {})
    expect(toasts).toEqual([])
    expect(lines).toEqual([])
  })

  test("a failed runtime call of each file command leaves the model and the tabs as they were", async () => {
    const commands: [Action, keyof StandIn, (project: Project) => Promise<unknown>][] = [
      ["create", "write", (project) => project.create("app/pages/new.ts")],
      ["createFolder", "mkdir", (project) => project.createFolder("app/components")],
      ["rename", "rename", (project) => project.rename(ABOUT, "app/pages/team.ts")],
      ["delete", "remove", (project) => project.remove(ABOUT)],
      ["save", "write", (project) => project.save(ABOUT, "edited", async () => true)],
    ]
    for (const [action, method, command] of commands) {
      const runtime = new StandIn(base)
      Object.assign(runtime, {
        [method]: async () => {
          throw exists()
        },
      })
      const store = createStore()
      const project = new Project(runtime, new RuntimeQueue(async () => {}), store, base, base, {
        reload() {},
        moved() {},
      })
      project.open(PAGE)
      project.open(ABOUT)
      project.edited(ABOUT)
      const paths = project.paths()
      const files = new Map(project.files)
      const state = store.get()
      const { act, toasts } = page()
      await act(action, ABOUT, async () => {
        await command(project)
      })
      expect(toasts.map((toast) => toast.description)).toEqual(["EEXIST: file already exists"])
      expect(project.paths()).toEqual(paths)
      expect(project.files).toEqual(files)
      expect(store.get()).toBe(state)
    }
  })
})
