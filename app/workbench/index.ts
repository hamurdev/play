import "@hamur/ui-web/alert-dialog"
import "@hamur/ui-web/button"
import "@hamur/ui-web/input"
import "@hamur/ui-web/select"
import "@hamur/ui-web/splitter"
import "@hamur/ui-web/tabs"
import "@hamur/ui-web/toast"
import "@hamur/ui-web/tooltip"
import "@hamur/ui-web/tree"
import {
  BOOT_STEPS,
  bootError,
  KEEP_CHANGES,
  otherVersion,
  unknownFramework,
  type BootStep,
} from "../../shared/boot.ts"
import { decodeLink, encodeLink, isProjectPath, LinkError, type LinkInput } from "../../shared/link.ts"
import { hasPreviewOrigin, previewDomain } from "../../shared/preview.ts"
import { dependenciesChanged, leftOutLine, LONG_LINK, longLinkLine } from "../../shared/project.ts"
import { createAsk } from "../utils/ask.ts"
import { createEditor, editorState } from "../utils/editor.ts"
import { icons } from "../utils/icons.ts"
import { Output } from "../utils/output.ts"
import { ICON_BUTTON } from "../utils/ui.ts"
import { createAct, describeError } from "./act.ts"
import {
  DRAFTS_OFF,
  draftKey,
  draftRecord,
  DraftWriter,
  moveLegacyDraft,
  openDrafts,
  startProject,
  type DraftRecord,
} from "./drafts.ts"
import { Project, type ProjectEvents } from "./project.ts"
import { RuntimeQueue } from "./queue.ts"
import { BootError, Session } from "./session.ts"
import { createStore, type PlayState, type StepState } from "./store.ts"
import { EditorStates } from "./views/editor.ts"

export interface WorkbenchOptions {
  version: string
  frameworks: string[]
}

class Stopped extends Error {}

type Valued = HTMLElement & { value: unknown }
type Tree = Valued & { expanded: unknown[] }
type TabPart = { box: HTMLElement; tab: Valued; label: HTMLButtonElement }
type TreeItem = Valued & { selectable?: boolean; expandable?: boolean }
type Splitter = HTMLElement & { orientation: "horizontal" | "vertical" }
type Toaster = HTMLElement & { manager: { add(toast: { title: string; description?: string }): unknown } }
type Toggled = HTMLElement & { disabled: boolean }
type Positioner = HTMLElement & { sideOffset: number }

interface Entry {
  path: string
  folder: boolean
  children: Entry[]
}

const valueOf = (event: Event) => (event as CustomEvent<{ value: unknown }>).detail.value

const element = (tag: string, className = ""): HTMLElement => {
  const created = document.createElement(tag)
  if (className) created.className = className
  return created
}

/** A press inside a tree row that the row must not also take as its own (a selection, a toggle). */
const keepFromTree = (event: Event) => (event as Event & { preventBaseUIHandler?(): void }).preventBaseUIHandler?.()

function iconButton(label: string, name: string, icon: string, run: () => void): HTMLElement {
  const tooltip = element("hamur-tooltip", "contents")
  const trigger = element("hamur-tooltip-trigger")
  const button = document.createElement("button")
  button.type = "button"
  button.className = ICON_BUTTON
  button.setAttribute("aria-label", name)
  button.innerHTML = icon
  button.addEventListener("click", (event) => {
    keepFromTree(event)
    run()
  })
  button.addEventListener("keydown", keepFromTree)
  trigger.append(button)
  const portal = element("hamur-tooltip-portal")
  const positioner = element("hamur-tooltip-positioner", "z-50") as Positioner
  positioner.sideOffset = 6
  const popup = element(
    "hamur-tooltip-popup",
    "block rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0",
  )
  popup.textContent = label
  positioner.append(popup)
  portal.append(positioner)
  tooltip.append(trigger, portal)
  return tooltip
}

/** The playground in `root`: boots the runtime, mounts the project, runs hamur dev and wires the editor, preview and Share. */
export function startWorkbench(root: Element, { version, frameworks }: WorkbenchOptions): () => void {
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const select = find<Valued & { items: { label: string; value: string }[] }>("[data-framework]")
  const tree = find<Tree>("[data-files]")
  const tabStrip = find<Valued>("[data-tabs]")
  const tabList = tabStrip.querySelector("hamur-tabs-list")!
  const editor = find("[data-editor]")
  const toaster = find<Toaster>("[data-toasts]")
  const ask = createAsk(find<HTMLElement & { handle?: unknown }>("[data-ask]"))
  const frame = find<HTMLIFrameElement>("iframe[data-preview]")
  const pathInput = find<HTMLInputElement>("[data-preview-path]")
  const openLink = find<HTMLAnchorElement>("[data-open]")
  const shareButton = find<HTMLButtonElement>("[data-share]")
  const errorLine = find("[data-status-error]")
  const notes = find("[data-status-notes]")
  const output = new Output(find("[data-output]"))
  const view = createEditor(editor)
  const write = (text: string) => output.write(text)
  const act = createAct({ toast: (toast) => toaster.manager.add(toast), write })
  const report = (error: unknown) => {
    const line = `[play] ${describeError(error)}`
    write(`${line}\n`)
    console.error(line, error)
  }

  const store = createStore()
  let session: Session | undefined
  let project: Project | undefined
  let writer: DraftWriter | undefined
  let detach: (() => void) | undefined
  let unwatch: (() => void) | undefined
  let framework = frameworks[0] ?? "html"
  let shown: string | undefined
  let quiet = false
  const tabParts = new Map<string, TabPart>()
  let tabIds = 0
  const folders = new Set<string>()
  let listed: string | undefined

  const note = (text: string) => {
    const item = document.createElement("li")
    item.textContent = text
    notes.append(item)
    notes.hidden = false
  }

  const renderSteps = ({ boot, error }: PlayState) => {
    for (const { step: name, state, ms } of boot) {
      const item = find(`[data-step="${name}"]`)
      if (state === "waiting") item.removeAttribute("data-state")
      else item.dataset.state = state
      if (ms === undefined) {
        item.removeAttribute("data-ms")
        item.removeAttribute("title")
      } else {
        item.dataset.ms = String(ms)
        item.title = `${ms} ms`
      }
    }
    errorLine.textContent = error ?? ""
    errorLine.hidden = error === undefined
  }

  type StepItem = PlayState["boot"][number]

  const setStep = (name: BootStep, state: StepState, ms?: number) =>
    store.set({
      boot: store.get().boot.map((item): StepItem => (item.step === name ? { step: name, state, ms } : item)),
    })

  const step = async (name: BootStep, work: () => Promise<void>) => {
    const later = BOOT_STEPS.slice(BOOT_STEPS.indexOf(name))
    store.set({
      boot: store
        .get()
        .boot.map((item): StepItem =>
          later.includes(item.step) ? { step: item.step, state: item.step === name ? "running" : "waiting" } : item,
        ),
      error: undefined,
    })
    const started = performance.now()
    try {
      await work()
    } catch (error) {
      setStep(name, "failed")
      store.set({
        error:
          error instanceof BootError
            ? error.message
            : `${name}: ${error instanceof Error ? error.message : String(error)}`,
      })
      throw new Stopped()
    }
    setStep(name, "done", Math.round(performance.now() - started))
  }

  const editorEvents = {
    save: () => {
      if (shown !== undefined) save(shown)
    },
    change: () => {
      if (quiet || shown === undefined) return
      project?.edited(shown)
      writer?.schedule()
    },
  }

  const editors = new EditorStates((path, text) => editorState(path, text, editorEvents))

  const textOf = (path: string): string | undefined => (path === shown ? view.state.doc.toString() : editors.text(path))

  const projectEvents: ProjectEvents = {
    reload(path, text) {
      if (path === shown) {
        quiet = true
        try {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
        } finally {
          quiet = false
        }
        return
      }
      editors.reload(path, text)
    },
    moved(from, to) {
      editors.moved(from, to)
      const part = tabParts.get(from)
      if (part) {
        tabParts.delete(from)
        tabParts.set(to, part)
        part.tab.value = to
      }
      if (shown === from) shown = to
    },
  }

  const showEditor = ({ tabs, active }: PlayState) => {
    const open = new Set(tabs.map((tab) => tab.path))
    editors.only(open)
    if (shown !== undefined && !open.has(shown)) shown = undefined
    if (active === shown) return
    if (shown !== undefined) editors.set(shown, view.state)
    shown = active
    view.setState(
      active === undefined
        ? editorState("", "", { save() {}, change() {} })
        : editors.get(active, () => project?.files.get(active) ?? ""),
    )
  }

  const renderTabs = ({ tabs, active }: PlayState) => {
    const open = new Set(tabs.map((tab) => tab.path))
    for (const [path, part] of tabParts) {
      if (open.has(path)) continue
      part.box.remove()
      tabParts.delete(path)
    }
    for (const { path, unsaved, changedInProject } of tabs) {
      let part = tabParts.get(path)
      if (!part) {
        const box = element(
          "div",
          "flex h-full shrink-0 items-center gap-0.5 border-r pr-1.5 text-muted-foreground has-aria-selected:bg-background has-aria-selected:text-foreground has-aria-selected:shadow-[inset_0_-2px_0_var(--primary)]",
        )
        const tab = element("hamur-tabs-tab") as Valued
        tab.value = path
        const label = document.createElement("button")
        label.type = "button"
        label.id = `play-tab-${++tabIds}`
        label.className =
          "h-full cursor-pointer pl-3 font-mono text-xs whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        tab.append(label)
        const created: TabPart = { box, tab, label }
        box.append(
          tab,
          iconButton("Close", `Close ${path}`, icons.close(), () => {
            const current = [...tabParts].find(([, value]) => value === created)?.[0]
            if (current !== undefined) project?.close(current)
          }),
        )
        tabList.append(box)
        tabParts.set(path, (part = created))
      }
      const name = path.slice(path.lastIndexOf("/") + 1)
      part.label.textContent = `${name}${changedInProject ? " !" : unsaved ? " •" : ""}`
      part.label.title = changedInProject ? `${path} changed in the project` : path
    }
    tabStrip.value = active ?? null
    const label = active ? tabParts.get(active)?.label.id : undefined
    if (label) editor.setAttribute("aria-labelledby", label)
    else editor.removeAttribute("aria-labelledby")
  }

  const showPreview = (path: string) => {
    if (!session) return
    const target = path.startsWith("/") ? path : `/${path}`
    pathInput.value = target
    store.set({ preview: { ...store.get().preview, path: target } })
    frame.src = session.previewUrl(target)
    openLink.href = frame.src
    openLink.hidden = false
  }

  const openFile = (path: string) =>
    act("open", path, async () => {
      if (!project || project.open(path)) return
      if (project.binary.has(path)) note(`${path} is not UTF-8 text, so the editor does not open it.`)
      tree.value = store.get().active ?? null
    })

  const save = (path: string) =>
    act("save", path, async () => {
      const text = textOf(path)
      if (!project || text === undefined) return
      const saved = await project.save(path, text, () =>
        ask({
          title: `${path} changed in the project`,
          description: "Saving replaces it with your text.",
          action: "Save",
        }),
      )
      if (!saved) return
      if (textOf(path) !== text) project.edited(path)
      if (path === "package.json" && saved.before !== undefined && dependenciesChanged(saved.before, text))
        await reinstall()
    })

  const startDev = () =>
    step("dev", async () => {
      const { ready } = await session!.startDev(write)
      await ready
    })

  const queue = new RuntimeQueue(async () => {
    await session!.stopDev()
    await step("deps", () => session!.install(write))
    await startDev()
  })

  let loading: Promise<void> | undefined
  const loadPreview = () =>
    (loading ??= step("ready", async () => {
      const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }))
      showPreview(pathInput.value || "/")
      await loaded
    }).finally(() => {
      loading = undefined
    }))

  const reinstall = async () => {
    try {
      await queue.reinstall()
      await loadPreview()
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
    }
  }

  const treeItem = (entry: Entry, depth: number): HTMLElement => {
    const item = element("hamur-tree-item", "block") as TreeItem
    item.value = entry.path
    item.dataset.path = entry.path
    if (entry.folder) {
      item.dataset.folder = ""
      item.selectable = false
      item.expandable = true
    }
    const content = element(
      "hamur-tree-item-content",
      "group/row flex h-7 cursor-pointer items-center gap-1.5 rounded-md pr-1 outline-none select-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [:focus-visible>&]:ring-2 [:focus-visible>&]:ring-ring/50 [[aria-selected=true]>&]:bg-sidebar-accent [[aria-selected=true]>&]:font-medium [[aria-selected=true]>&]:text-sidebar-accent-foreground",
    )
    content.style.paddingInlineStart = `${depth * 12 + 6}px`
    if (entry.folder) {
      const toggle = element(
        "hamur-tree-item-toggle",
        "flex size-4 items-center justify-center text-muted-foreground transition-transform duration-150 data-expanded:rotate-90",
      )
      toggle.innerHTML = icons.chevron("size-3.5")
      content.append(toggle)
    } else content.append(element("span", "size-4 shrink-0"))
    const kind = element("span", "text-muted-foreground")
    kind.innerHTML = entry.folder ? icons.folder("size-4") : icons.file("size-4")
    const name = element("hamur-tree-item-text", "min-w-0 flex-1 truncate")
    name.textContent = entry.path.slice(entry.path.lastIndexOf("/") + 1)
    const actions = element(
      "span",
      "flex items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 [:focus-visible>*>&]:opacity-100",
    )
    actions.append(
      iconButton("Rename", `Rename ${entry.path}`, icons.rename(), () => renameEntry(entry.path)),
      iconButton("Delete", `Delete ${entry.path}`, icons.remove(), () => removeEntry(entry.path, entry.folder)),
    )
    content.append(kind, name, actions)
    item.append(content)
    if (entry.folder) {
      const group = element("hamur-tree-group", "block")
      group.append(...entry.children.map((child) => treeItem(child, depth + 1)))
      item.append(group)
    }
    return item
  }

  const renderTree = () => {
    if (!project) return
    const paths = project.paths()
    const key = paths.join("\n")
    if (key === listed) return
    listed = key
    const expanded = new Set(store.get().expanded)
    const top: Entry[] = []
    const byPath = new Map<string, Entry>()
    for (const path of paths) {
      const folder = path.endsWith("/")
      const entry: Entry = { path: folder ? path.slice(0, -1) : path, folder, children: [] }
      if (folder) {
        byPath.set(entry.path, entry)
        if (!folders.has(entry.path)) expanded.add(entry.path)
      }
      const slash = entry.path.lastIndexOf("/")
      ;(byPath.get(entry.path.slice(0, Math.max(slash, 0)))?.children ?? top).push(entry)
    }
    folders.clear()
    for (const path of byPath.keys()) folders.add(path)
    for (const path of expanded) if (!folders.has(path)) expanded.delete(path)
    const order = (entries: Entry[]): Entry[] => {
      entries.sort((a, b) => (a.folder === b.folder ? a.path.localeCompare(b.path) : a.folder ? -1 : 1))
      for (const entry of entries) order(entry.children)
      return entries
    }
    store.set({ expanded })
    tree.expanded = [...expanded]
    tree.replaceChildren(...order(top).map((entry) => treeItem(entry, 0)))
    tree.value = store.get().active ?? null
  }

  const askPath = (question: string, value: string): string | undefined => {
    const answer = prompt(question, value)?.trim().replace(/^\/+/, "")
    if (!answer) return undefined
    if (!isProjectPath(answer)) {
      note(`"${answer}" is not a path inside the project.`)
      return undefined
    }
    if (project?.exists(answer)) {
      note(`${answer} already exists.`)
      return undefined
    }
    return answer
  }

  const newFile = async () => {
    const active = store.get().active
    const dir = active?.includes("/") ? active.slice(0, active.lastIndexOf("/") + 1) : ""
    const path = askPath("Path of the new file", dir)
    if (path) await act("create", path, async () => project?.create(path))
  }

  const newFolder = async () => {
    const path = askPath("Path of the new folder", "")
    if (path) await act("createFolder", path, async () => project?.createFolder(path))
  }

  const renameEntry = async (path: string) => {
    const next = askPath(`Rename ${path} to`, path)
    if (next && next !== path) await act("rename", path, async () => project?.rename(path, next))
  }

  const removeEntry = (path: string, folder: boolean) =>
    act("delete", path, async () => {
      if (!project) return
      const sure = await ask({
        title: `Delete ${path}?`,
        description: folder
          ? "The folder and everything in it are deleted from the project."
          : "The file is deleted from the project.",
        action: "Delete",
        destructive: true,
      })
      if (sure) await project.remove(path)
    })

  const share = async () => {
    if (!project) return
    const { files, leftOut } = project.diff()
    const { tabs, preview } = store.get()
    const result = find("[data-share-result]")
    const lines = find("[data-share-notes]")
    lines.replaceChildren()
    const line = (text: string) => {
      const item = document.createElement("li")
      item.textContent = text
      lines.append(item)
    }
    let href: string
    try {
      href = await encodeLink(
        { framework, version, files, open: tabs.map((tab) => tab.path), preview: preview.path || "/" },
        location.origin,
      )
    } catch (error) {
      if (!(error instanceof LinkError)) throw error
      line(error.message)
      result.hidden = false
      return
    }
    find<HTMLInputElement>("[data-share-link]").value = href
    if (leftOut.length) line(leftOutLine(leftOut))
    if (href.length > LONG_LINK) line(longLinkLine(href.length))
    result.hidden = false
    const copied = navigator.clipboard
      ? await navigator.clipboard.writeText(href).then(
          () => true,
          () => false,
        )
      : false
    toaster.manager.add(
      copied ? { title: "Link copied" } : { title: "Link ready", description: "Copy it from the link field." },
    )
  }

  const switchFramework = async (next: string) => {
    if (next === framework) return
    const changed =
      project !== undefined &&
      (Object.keys(project.diff().files).length > 0 || store.get().tabs.some((tab) => tab.unsaved))
    if (changed) {
      if (!(await ask({ title: `Open ${next}?`, description: KEEP_CHANGES, action: `Open ${next}` }))) {
        select.value = framework
        return
      }
      await writer?.flush()
    }
    location.assign(next === "html" ? "/" : `/?framework=${encodeURIComponent(next)}`)
  }

  const reset = async () => {
    const sure = await ask({
      title: "Reset the project?",
      description: "Your changes on this page are deleted, and it loads again as it was opened.",
      action: "Reset",
      destructive: true,
    })
    if (!sure) return
    await writer?.reset()
    location.reload()
  }

  const run = async () => {
    const asked = new URLSearchParams(location.search).get("framework")
    if (asked !== null) {
      if (frameworks.includes(asked)) framework = asked
      else {
        note(unknownFramework(asked, frameworks))
        framework = "html"
      }
    }
    select.items = frameworks.map((name) => ({ label: name, value: name }))
    select.value = framework

    let link: LinkInput | undefined
    if (location.hash.length > 1) {
      try {
        link = await decodeLink(location.href)
      } catch (error) {
        if (!(error instanceof LinkError)) throw error
        note(error.message)
      }
    }
    if (link?.version && link.version !== version) note(otherVersion(link.version, version))

    const drafts = await openDrafts()
    if (!drafts) note(DRAFTS_OFF)
    const key = await draftKey(framework, link ? location.hash.slice(1) : undefined)
    writer = new DraftWriter(
      drafts,
      key,
      () => draftRecord(project!, store.get(), textOf, version),
      () => note(DRAFTS_OFF),
    )

    await step("boot", async () => {
      const domain = previewDomain(location.hostname, location.port)
      session = await Session.boot(domain)
      if (!hasPreviewOrigin(session.previewUrl())) throw new BootError(bootError.noPreviewOrigin(domain))
    })

    await step("files", async () => {
      const response = await fetch(`/base/${framework}.json`)
      if (!response.ok) throw new BootError(bootError.download(framework, response.status))
      const base = (await response.json()) as Record<string, string>
      let draft: DraftRecord | undefined
      if (drafts)
        try {
          await moveLegacyDraft(localStorage, framework, drafts, version)
          draft = await drafts.get(key)
        } catch {
          note(DRAFTS_OFF)
        }
      if (draft && draft.version !== version) note(otherVersion(draft.version, version))
      const start = startProject(base, link, draft)
      if (start.skipped.length)
        note(`Not in the ${framework} base project, so not deleted: ${start.skipped.join(", ")}`)
      await queue.run(() => session!.mount(start.files))
      editors.keep(start.unsaved)
      project = new Project(session!, queue, store, base, start.files, projectEvents, start.pinned)
      pathInput.value = start.preview ?? "/"
      store.set({ preview: { ...store.get().preview, path: pathInput.value } })
      project.restore(start.open, start.active, Object.keys(start.unsaved))
    })
    renderTree()
    project!.subscribe(() => {
      renderTree()
      writer?.schedule()
    })
    unwatch = session!.watch((paths) => project!.applyChanges(paths).catch(report))
    for (const part of [tree, tabStrip]) part.inert = false
    enable("[data-new-file], [data-new-folder]")

    await step("deps", async () => {
      const manifest = await fetch("/deps/index.json")
      if (!manifest.ok) throw new BootError(bootError.download(framework, manifest.status))
      const entries = Object.values((await manifest.json()) as Record<string, { asset: string }>)
      const asset = entries.find((entry) => entry.asset === `${framework}.bin`)?.asset ?? `${framework}.bin`
      const snapshot = await fetch(new URL(asset, manifest.url), { method: "HEAD" })
      if (!snapshot.ok) throw new BootError(bootError.download(framework, snapshot.status))
      await queue.run(() => session!.deps(write))
    })
    const depsStep = find('[data-step="deps"]')
    depsStep.dataset.transformCache = String((await session!.transformCache()).entries)
    Object.assign(depsStep, { transformCache: () => session?.transformCache() })

    detach = session!.vivari.attachPreview(frame)
    enable("[data-share]")
    await queue.run(startDev)
    await loadPreview()
  }

  const enable = (selector: string) => {
    for (const button of root.querySelectorAll<HTMLButtonElement>(selector)) {
      ;(button.parentElement as Toggled).disabled = false
      button.disabled = false
    }
  }

  let last = store.get()
  const stopStore = store.subscribe((state) => {
    if (state.boot !== last.boot || state.error !== last.error) renderSteps(state)
    if (state.tabs !== last.tabs || state.active !== last.active) {
      renderTabs(state)
      showEditor(state)
      if (state.active !== last.active) tree.value = state.active ?? null
    }
    if (project && (state.tabs !== last.tabs || state.active !== last.active || state.preview !== last.preview))
      writer?.schedule()
    last = state
  })

  const narrow = matchMedia("(max-width: 900px)")
  const turn = () => {
    for (const splitter of root.querySelectorAll<Splitter>("hamur-splitter[data-turns]"))
      splitter.orientation = narrow.matches ? "vertical" : "horizontal"
  }
  turn()

  const listeners: [EventTarget, string, EventListener][] = [
    [
      select,
      "valuechange",
      (event) => {
        const next = valueOf(event)
        if (typeof next === "string") switchFramework(next).catch(report)
      },
    ],
    [
      tree,
      "valuechange",
      (event) => {
        const path = valueOf(event)
        if (typeof path === "string" && path !== store.get().active) openFile(path)
      },
    ],
    [
      tree,
      "expandedchange",
      (event) => {
        store.set({
          expanded: new Set((valueOf(event) as unknown[]).filter((path): path is string => typeof path === "string")),
        })
      },
    ],
    [
      tabStrip,
      "valuechange",
      (event) => {
        const path = valueOf(event)
        if (typeof path === "string" && path !== store.get().active) project?.activate(path)
      },
    ],
    [narrow, "change", turn],
    [shareButton, "click", () => act("share", undefined, share)],
    [find("[data-reset]"), "click", () => act("reset", undefined, reset)],
    [find("[data-new-file]"), "click", () => newFile()],
    [find("[data-new-folder]"), "click", () => newFolder()],
    [
      find("[data-address]"),
      "submit",
      (event) => {
        event.preventDefault()
        showPreview(pathInput.value || "/")
      },
    ],
    [window, "pagehide", () => writer?.flush()],
  ]
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener)

  run().catch((error: unknown) => {
    if (error instanceof Stopped) return
    store.set({ error: error instanceof Error ? error.message : String(error) })
  })

  return () => {
    writer?.flush()
    for (const [target, type, listener] of listeners) target.removeEventListener(type, listener)
    stopStore()
    unwatch?.()
    detach?.()
    view.destroy()
    session?.teardown()
  }
}
