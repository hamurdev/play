import "@hamur/ui-web/alert-dialog"
import "@hamur/ui-web/button"
import "@hamur/ui-web/input"
import "@hamur/ui-web/menu"
import "@hamur/ui-web/popover"
import "@hamur/ui-web/segment-group"
import "@hamur/ui-web/select"
import "@hamur/ui-web/splitter"
import "@hamur/ui-web/tabs"
import "@hamur/ui-web/toast"
import "@hamur/ui-web/toggle"
import "@hamur/ui-web/toggle-group"
import "@hamur/ui-web/tree"
import type { Extension } from "@codemirror/state"
import { BootError, bootError, KEEP_CHANGES, otherVersion } from "../../shared/boot.ts"
import { importKey, importNotice, importPathOf, importRepository, type GitHubSource } from "../../shared/github.ts"
import { decodeLink, encodeLink, LinkError, type LinkInput } from "../../shared/link.ts"
import { hasPreviewOrigin, previewDomain } from "../../shared/preview.ts"
import { dependenciesChanged, leftOutLine, LONG_LINK, longLinkLine } from "../../shared/project.ts"
import { appFramework, workspaceMembers } from "../../shared/workspace.ts"
import { createAct, describeError } from "./act.ts"
import { Apps } from "./apps.ts"
import { Boot, Stopped } from "./boot.ts"
import { Commands } from "./command.ts"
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
import { Layout, type Sizes } from "./layout.ts"
import { Project, type ProjectEvents } from "./project.ts"
import { RuntimeQueue } from "./queue.ts"
import { Session } from "./session.ts"
import { createStore, type PlayState } from "./store.ts"
import type { Types } from "./types/client.ts"
import { AppPicker } from "./views/apps.ts"
import { createAsk } from "./views/dialog.ts"
import { createEditor, editorState, EditorStates, typesSlot } from "./views/editor.ts"
import { Output } from "./views/output.ts"
import { PreviewView } from "./views/preview.ts"
import { createSteps, stepDetail } from "./views/steps.ts"
import { TabsView } from "./views/tabs.ts"
import { TreeView } from "./views/tree.ts"

export interface WorkbenchOptions {
  version: string
  framework: string
  /** Messages of the server's render, such as an unknown framework, raised as toasts. */
  notes?: string[]
  /** The folder of a GitHub repository the page opens in place of a base project. */
  github?: GitHubSource
}

type Valued = HTMLElement & { value: unknown }
type Toaster = HTMLElement & { manager: { add(toast: { title: string; description?: string }): unknown } }
type Toggled = HTMLElement & { disabled: boolean }
type Splitter = HTMLElement & {
  value: Sizes
  actionsRef: { current: { collapse(panel: string): void; expand(panel: string): void } | null }
}
type Positioner = HTMLElement & { align: string; sideOffset: number }

const valueOf = (event: Event) => (event as CustomEvent<{ value: unknown }>).detail.value

/**
 * The playground in `root`: boots the runtime, mounts the project, runs hamur dev and wires the editor, preview and Share.
 * The cleanup it returns aborts every listener, timer and boot step, stops hamur dev, then tears the runtime down.
 */
export function startWorkbench(
  root: Element,
  { version, framework: asked, notes = [], github }: WorkbenchOptions,
): () => Promise<void> {
  let framework = asked
  const controller = new AbortController()
  const { signal } = controller
  const island = root as HTMLElement
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const select = find<Valued>("[data-framework]")
  const editor = find("[data-editor]")
  const toaster = find<Toaster>("[data-toasts]")
  const ask = createAsk(root)
  const shareButton = find<HTMLButtonElement>("[data-share]")
  const store = createStore()
  const output = new Output(find("[data-output]"), { lastLine: (line) => stepDetail(island, store.get(), line) })
  const view = createEditor(editor)
  const write = (text: string) => output.write(text)
  const act = createAct({ toast: (toast) => toaster.manager.add(toast), write })
  const report = (error: unknown) => {
    const line = `[play] ${describeError(error)}`
    write(`${line}\n`)
    console.error(line, error)
  }

  const boot = new Boot({ store, signal, write })
  const unlessStopped = (error: unknown) => {
    if (!(error instanceof Stopped)) throw error
  }
  let session: Session | undefined
  let project: Project | undefined
  let writer: DraftWriter | undefined
  let detach: (() => void) | undefined
  let unwatch: (() => void) | undefined
  let shown: string | undefined
  let quiet = false
  let types: Types | undefined
  let typed: Extension = []
  let typesStarted = false

  const renderSteps = createSteps(island)
  const preview = new PreviewView(island, store, (path) => session?.previewUrl(path), signal)
  const tree = new TreeView(
    island,
    find("[data-files]"),
    store,
    {
      open: (path) => void openFile(path),
      create: (path, folder) =>
        void (folder
          ? act("createFolder", path, async () => project?.createFolder(path))
          : act("create", path, async () => project?.create(path))),
      rename: (from, to) => void act("rename", from, async () => project?.rename(from, to)),
      remove: (path, folder) => void removeEntry(path, folder),
      exists: (path) => project?.exists(path) ?? false,
    },
    signal,
  )
  const tabs = new TabsView(
    island,
    find<Valued>("[data-tabs]"),
    editor,
    {
      activate: (path) => {
        if (path !== store.get().active) project?.activate(path)
      },
      close: (path) => project?.close(path),
    },
    signal,
  )

  const note = (text: string) => void toaster.manager.add({ title: text })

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
      tabs.moved(from, to)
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
    showTypes()
  }

  const showTypes = () => view.dispatch({ effects: typesSlot.reconfigure(typed) })

  const startTypes = async () => {
    const asked = new URLSearchParams(location.search).get("types")
    if (asked === "0" || (asked !== "1" && matchMedia("(pointer: coarse)").matches)) return
    const [{ Types }, { recheck, typesExtension }] = await Promise.all([
      import("./types/client.ts"),
      import("./views/types.ts"),
    ])
    if (signal.aborted) return
    types = new Types(session!, {
      texts: () => {
        const paths = store.get().tabs.flatMap((tab) => (tab.unsaved || tab.path === shown ? [tab.path] : []))
        return Object.fromEntries(paths.map((path) => [path, textOf(path) ?? ""]))
      },
      changed: () => view.dispatch({ effects: recheck.of(null) }),
      failed: () => {
        typed = []
        showTypes()
      },
    })
    typed = typesExtension(types, () => shown)
    showTypes()
  }

  const openFile = (path: string) =>
    act("open", path, async () => {
      if (!project || project.open(path)) return
      if (project.binary.has(path)) note(`${path} is not UTF-8 text, so the editor does not open it.`)
      tree.select(store.get().active)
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

  const queue = new RuntimeQueue(async () => {
    await session!.stopDev()
    await boot.step("deps", () => session!.install(write))
    await boot.startDev(store.get().app)
  })

  const loadPreview = () => boot.load(preview.frame, () => preview.show(preview.path))

  const apps = new Apps({
    store,
    queue,
    runtime: () => session!,
    start: (app) => boot.startDev(app),
    note,
  })

  const loadRoot = () => boot.load(preview.frame, () => preview.show("/"))

  const switchApp = (app: string) => apps.switch(app).then(loadRoot).catch(unlessStopped)

  const picker = new AppPicker(island, apps, (app) => void act("restart", undefined, () => switchApp(app)), signal)

  const reinstall = () =>
    commands
      .idle()
      .then(() => queue.reinstall())
      .then(loadPreview)
      .catch(unlessStopped)

  const restart = () =>
    queue
      .run(async () => {
        await session!.stopDev()
        await boot.startDev(store.get().app)
      })
      .then(loadPreview)
      .catch(unlessStopped)

  const commandLine = find<HTMLInputElement>("[data-command-line]")

  const commands = new Commands({
    queue,
    runtime: () => session!,
    write,
    signal,
    busy: (running) => (commandLine.readOnly = running),
    restart: (install) => void act("restart", undefined, install ? reinstall : restart),
  })

  const submitCommand = (event: Event) => {
    event.preventDefault()
    const line = commandLine.value.trim()
    if (commandLine.readOnly || !line) return
    commandLine.value = ""
    void act("run", undefined, () => commands.run(line))
  }

  const interruptCommand = (event: Event) => {
    const { key, ctrlKey, metaKey, altKey } = event as KeyboardEvent
    if (!ctrlKey || metaKey || altKey || key.toLowerCase() !== "c" || !commands.busy) return
    if (commandLine.selectionStart !== commandLine.selectionEnd) return
    event.preventDefault()
    commands.stop()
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

  const shareLink = find<HTMLInputElement>("[data-share-link]")

  const copy = async (href: string) => {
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

  const share = async () => {
    if (!project) return
    const { files, leftOut } = project.diff()
    const state = store.get()
    const lines = find("[data-share-notes]")
    lines.replaceChildren()
    shareLink.value = ""
    const line = (text: string) => {
      const item = document.createElement("li")
      item.textContent = text
      lines.append(item)
    }
    let href: string
    try {
      href = await encodeLink(
        {
          framework,
          version,
          files,
          open: state.tabs.map((tab) => tab.path),
          preview: state.preview.path || "/",
          app: workspaceMembers(Object.fromEntries(project.files)) ? state.app : undefined,
        },
        github ? `${location.origin}${location.pathname}` : location.origin,
      )
    } catch (error) {
      if (!(error instanceof LinkError)) throw error
      line(error.message)
      return
    }
    shareLink.value = href
    if (leftOut.length) line(leftOutLine(leftOut))
    if (href.length > LONG_LINK) line(longLinkLine(href.length))
    await copy(href)
  }

  const saveAll = () => {
    for (const tab of store.get().tabs) if (tab.unsaved && !tab.changedInProject) void save(tab.path)
  }

  const layout = new Layout(safeStorage())
  const splitters = [...root.querySelectorAll<Splitter>("hamur-splitter[data-layout]")]
  for (const splitter of splitters) {
    const sizes = layout.sizes(splitter.dataset.layout!)
    if (sizes) splitter.value = sizes
    splitter.actionsRef = { current: null }
  }
  const outputPanel = find('hamur-splitter-panel[value="output"]')
  const collapse = find<HTMLButtonElement>("[data-output-collapse]")
  const toggleOutput = () => {
    const actions = find<Splitter>('hamur-splitter[data-layout="preview"]').actionsRef.current
    if (outputPanel.hasAttribute("data-collapsed")) actions?.expand("output")
    else actions?.collapse("output")
  }
  const labelCollapse = () => {
    const label = outputPanel.hasAttribute("data-collapsed") ? "Expand Output" : "Collapse Output"
    collapse.setAttribute("aria-label", label)
    collapse.title = label
  }

  const viewSwitches = [...root.querySelectorAll<Valued>("[data-view-switch]")]
  const page = find("[data-play]")
  const showPanel = (panel: string) => {
    page.dataset.view = panel
    for (const group of viewSwitches) group.value = panel
    if (panel === "preview") saveAll()
  }

  for (const positioner of root.querySelectorAll<Positioner>(
    "[data-share-positioner], [data-row-positioner], [data-examples-positioner]",
  )) {
    positioner.align = positioner.matches("[data-share-positioner]") ? "end" : "start"
    positioner.sideOffset = 4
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
    select.value = framework
    const importing = github ? importRepository(github, { version, signal }) : undefined
    importing?.catch(() => {})
    const baseResponse = github ? undefined : fetch(`/base/${framework}.json`, { signal })
    baseResponse?.catch(() => {})

    let link: LinkInput | undefined
    if (location.hash.length > 1) {
      try {
        link = await decodeLink(location.href)
      } catch (error) {
        if (!(error instanceof LinkError)) throw error
        note(error.message)
      }
      signal.throwIfAborted()
    }
    if (link?.version && link.version !== version) note(otherVersion(link.version, version))

    const drafts = await openDrafts()
    signal.throwIfAborted()
    if (!drafts) note(DRAFTS_OFF)

    await boot.step("boot", async () => {
      const domain = previewDomain(location.hostname, location.port)
      session = await boot.own(Session.boot(domain))
      signal.throwIfAborted()
      if (!hasPreviewOrigin(session.previewUrl())) throw new BootError(bootError.noPreviewOrigin(domain))
    })

    await boot.step("files", async () => {
      let base: Record<string, string>
      let imported: string | undefined
      if (github && importing) {
        const result = await importing
        signal.throwIfAborted()
        base = result.files
        framework = result.framework
        select.value = framework
        imported = importKey(github, result.sha)
        history.replaceState(history.state, "", `${importPathOf(github, result.sha)}${location.search}${location.hash}`)
        const notice = importNotice(result)
        if (notice) {
          toaster.manager.add({ title: notice.title, description: notice.lines.join("\n") })
          for (const line of notice.lines) write(`${line}\n`)
        }
      } else {
        const response = await baseResponse!
        if (!response.ok) throw new BootError(bootError.download(framework, response.status))
        base = (await response.json()) as Record<string, string>
      }
      const key = await draftKey(framework, link ? location.hash.slice(1) : undefined, imported)
      signal.throwIfAborted()
      writer = new DraftWriter(
        drafts,
        key,
        () => draftRecord(project!, store.get(), textOf, version),
        () => note(DRAFTS_OFF),
      )
      let draft: DraftRecord | undefined
      if (drafts)
        try {
          if (!github) await moveLegacyDraft(localStorage, framework, drafts, version)
          draft = await drafts.get(key)
        } catch {
          note(DRAFTS_OFF)
        }
      signal.throwIfAborted()
      if (draft && draft.version !== version) note(otherVersion(draft.version, version))
      const start = startProject(base, link, draft)
      if (start.skipped.length)
        note(`Not in the ${framework} base project, so not deleted: ${start.skipped.join(", ")}`)
      await queue.run(() => session!.mount(start.files))
      signal.throwIfAborted()
      editors.keep(start.unsaved)
      project = new Project(session!, queue, store, base, start.files, projectEvents, start.pinned)
      apps.read(start.files)
      apps.choose(start.app)
      preview.path = start.preview ?? "/"
      project.restore(start.open, start.active, Object.keys(start.unsaved))
    })
    tree.update(project!.paths())
    project!.subscribe(() => {
      tree.update(project!.paths())
      writer?.schedule()
      apps
        .changed(project!.files)
        ?.then(loadRoot)
        .catch((error: unknown) => {
          if (!(error instanceof Stopped)) report(error)
        })
    })
    unwatch = session!.watch((paths) => project!.applyChanges(paths).catch(report))
    for (const part of root.querySelectorAll<HTMLElement>("[data-files], [data-tabs]")) part.inert = false
    find("[data-files-skeleton]").hidden = true
    showEmpty(store.get())
    enable("[data-new-file], [data-new-folder]")

    await boot.step("deps", async () => {
      if (!github) {
        const manifest = await fetch("/deps/index.json", { signal })
        if (!manifest.ok) throw new BootError(bootError.download(framework, manifest.status))
        const entries = Object.values((await manifest.json()) as Record<string, { asset: string }>)
        const asset = entries.find((entry) => entry.asset === `${framework}.bin`)?.asset ?? `${framework}.bin`
        const snapshot = await fetch(new URL(asset, manifest.url), { method: "HEAD", signal })
        if (!snapshot.ok) throw new BootError(bootError.download(framework, snapshot.status))
      }
      await queue.run(() => session!.deps(write))
    })
    const depsStep = find('[data-step="deps"]')
    depsStep.dataset.transformCache = String((await session!.transformCache()).entries)
    signal.throwIfAborted()
    Object.assign(depsStep, { transformCache: () => session?.transformCache() })

    detach = session!.vivari.attachPreview(preview.frame)
    enable("[data-share]")
    commandLine.readOnly = false
    await apps.start()
    await loadPreview()
  }

  const setEnabled = (selector: string, on: boolean) => {
    for (const button of root.querySelectorAll<HTMLButtonElement>(selector)) {
      ;(button.parentElement as Toggled).disabled = !on
      button.disabled = !on
    }
  }
  const enable = (selector: string) => setEnabled(selector, true)

  const emptyEditor = find("[data-editor-empty]")
  const showEmpty = ({ active }: PlayState) => {
    emptyEditor.hidden = active !== undefined
    emptyEditor.textContent = project ? "Open a file from the tree" : "Loading files…"
  }

  let last = store.get()
  const stopStore = store.subscribe((state) => {
    if (
      state.boot !== last.boot ||
      state.error !== last.error ||
      state.dev !== last.dev ||
      state.preview !== last.preview
    )
      renderSteps(state)
    if (state.preview.live && !typesStarted) {
      typesStarted = true
      startTypes().catch((error: unknown) => console.error("[play] The editor goes on without types", error))
    }
    if (state.dev !== last.dev) setEnabled("[data-reload], [data-open]", state.dev.kind === "ready")
    if (state.tabs !== last.tabs || state.active !== last.active) {
      tabs.render(state)
      showEditor(state)
      showEmpty(state)
      if (state.active !== last.active) tree.select(state.active)
    }
    if (state.apps !== last.apps || state.layers !== last.layers || state.app !== last.app) {
      tree.kinds(state.apps, state.layers, state.app)
      picker.render(state)
      if (github && project && state.app !== undefined && state.app !== last.app)
        select.value = appFramework(Object.fromEntries(project.files), state.app)
    }
    if (
      project &&
      (state.tabs !== last.tabs ||
        state.active !== last.active ||
        state.preview !== last.preview ||
        state.app !== last.app)
    )
      writer?.schedule()
    last = state
  })
  renderSteps(store.get())

  const listeners: [EventTarget, string, EventListener][] = [
    [
      select,
      "valuechange",
      (event) => {
        const next = valueOf(event)
        if (typeof next === "string") switchFramework(next).catch(report)
      },
    ],
    ...splitters.map((splitter): [EventTarget, string, EventListener] => [
      splitter,
      "valuechange",
      (event) => {
        layout.save(splitter.dataset.layout!, valueOf(event) as Sizes)
        if (splitter.dataset.layout === "preview") requestAnimationFrame(labelCollapse)
      },
    ]),
    ...viewSwitches.map((group): [EventTarget, string, EventListener] => [
      group,
      "valuechange",
      (event) => {
        const panel = valueOf(event)
        if (typeof panel === "string") showPanel(panel)
      },
    ]),
    [
      find("[data-retry]"),
      "click",
      () =>
        void loadPreview().catch((error: unknown) => {
          if (!(error instanceof Stopped)) report(error)
        }),
    ],
    [find("[data-restart]"), "click", () => act("restart", undefined, restart)],
    [shareButton, "click", () => act("share", undefined, share)],
    [find("[data-share-copy]"), "click", () => void (shareLink.value && copy(shareLink.value))],
    [find("[data-reset]"), "click", () => act("reset", undefined, reset)],
    [find("[data-new-file]"), "click", () => tree.create(false)],
    [find("[data-new-folder]"), "click", () => tree.create(true)],
    [find("[data-output-clear]"), "click", () => output.clear()],
    [collapse, "click", toggleOutput],
    [find("[data-command]"), "submit", submitCommand],
    [commandLine, "keydown", interruptCommand],
    [window, "pagehide", () => writer?.flush()],
  ]
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener, { signal })
  for (const text of notes) note(text)
  requestAnimationFrame(labelCollapse)

  run().catch((error: unknown) => {
    if (error instanceof Stopped || signal.aborted) return
    store.set({ error: error instanceof Error ? error.message : String(error) })
  })

  return async () => {
    void writer?.close()
    controller.abort()
    stopStore()
    unwatch?.()
    detach?.()
    types?.stop()
    view.destroy()
    await boot.stop().catch((error: unknown) => console.error("[play] The teardown failed", error))
  }
}

/** `localStorage`, or none where the window refuses it (a sandbox, a privacy setting). */
function safeStorage(): Storage | undefined {
  try {
    return localStorage
  } catch {
    return undefined
  }
}
