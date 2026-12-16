import "@hamur/ui-web/alert-dialog"
import "@hamur/ui-web/button"
import "@hamur/ui-web/input"
import "@hamur/ui-web/select"
import "@hamur/ui-web/splitter"
import "@hamur/ui-web/tabs"
import "@hamur/ui-web/toast"
import "@hamur/ui-web/tree"
import { BootError, bootError, KEEP_CHANGES, otherVersion } from "../../shared/boot.ts"
import { decodeLink, encodeLink, LinkError, type LinkInput } from "../../shared/link.ts"
import { hasPreviewOrigin, previewDomain } from "../../shared/preview.ts"
import { dependenciesChanged, leftOutLine, LONG_LINK, longLinkLine } from "../../shared/project.ts"
import { createAct, describeError } from "./act.ts"
import { Boot, Stopped } from "./boot.ts"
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
import { Session } from "./session.ts"
import { createStore, type PlayState } from "./store.ts"
import { createAsk } from "./views/dialog.ts"
import { createEditor, editorState, EditorStates } from "./views/editor.ts"
import { Output } from "./views/output.ts"
import { PreviewView } from "./views/preview.ts"
import { createSteps } from "./views/steps.ts"
import { TabsView } from "./views/tabs.ts"
import { TreeView } from "./views/tree.ts"

export interface WorkbenchOptions {
  version: string
  framework: string
}

type Valued = HTMLElement & { value: unknown }
type Toaster = HTMLElement & { manager: { add(toast: { title: string; description?: string }): unknown } }
type Toggled = HTMLElement & { disabled: boolean }
type Splitter = HTMLElement & { orientation: "horizontal" | "vertical" }

const valueOf = (event: Event) => (event as CustomEvent<{ value: unknown }>).detail.value

/**
 * The playground in `root`: boots the runtime, mounts the project, runs hamur dev and wires the editor, preview and Share.
 * The cleanup it returns aborts every listener, timer and boot step, stops hamur dev, then tears the runtime down.
 */
export function startWorkbench(root: Element, { version, framework }: WorkbenchOptions): () => Promise<void> {
  const controller = new AbortController()
  const { signal } = controller
  const island = root as HTMLElement
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const select = find<Valued>("[data-framework]")
  const editor = find("[data-editor]")
  const toaster = find<Toaster>("[data-toasts]")
  const ask = createAsk(root)
  const shareButton = find<HTMLButtonElement>("[data-share]")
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

  const note = (text: string) => {
    const item = document.createElement("li")
    item.textContent = text
    notes.append(item)
    notes.hidden = false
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
    await boot.startDev()
  })

  const loadPreview = () => boot.load(preview.frame, () => preview.show(preview.path))

  const reinstall = () => queue.reinstall().then(loadPreview).catch(unlessStopped)

  const restart = () =>
    queue
      .run(async () => {
        await session!.stopDev()
        await boot.startDev()
      })
      .then(loadPreview)
      .catch(unlessStopped)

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
    const state = store.get()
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
        { framework, version, files, open: state.tabs.map((tab) => tab.path), preview: state.preview.path || "/" },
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
    select.value = framework
    const baseResponse = fetch(`/base/${framework}.json`, { signal })
    baseResponse.catch(() => {})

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
    const key = await draftKey(framework, link ? location.hash.slice(1) : undefined)
    signal.throwIfAborted()
    writer = new DraftWriter(
      drafts,
      key,
      () => draftRecord(project!, store.get(), textOf, version),
      () => note(DRAFTS_OFF),
    )

    await boot.step("boot", async () => {
      const domain = previewDomain(location.hostname, location.port)
      session = await boot.own(Session.boot(domain))
      signal.throwIfAborted()
      if (!hasPreviewOrigin(session.previewUrl())) throw new BootError(bootError.noPreviewOrigin(domain))
    })

    await boot.step("files", async () => {
      const response = await baseResponse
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
      signal.throwIfAborted()
      if (draft && draft.version !== version) note(otherVersion(draft.version, version))
      const start = startProject(base, link, draft)
      if (start.skipped.length)
        note(`Not in the ${framework} base project, so not deleted: ${start.skipped.join(", ")}`)
      await queue.run(() => session!.mount(start.files))
      signal.throwIfAborted()
      editors.keep(start.unsaved)
      project = new Project(session!, queue, store, base, start.files, projectEvents, start.pinned)
      preview.path = start.preview ?? "/"
      project.restore(start.open, start.active, Object.keys(start.unsaved))
    })
    tree.update(project!.paths())
    project!.subscribe(() => {
      tree.update(project!.paths())
      writer?.schedule()
    })
    unwatch = session!.watch((paths) => project!.applyChanges(paths).catch(report))
    for (const part of root.querySelectorAll<HTMLElement>("[data-files], [data-tabs]")) part.inert = false
    enable("[data-new-file], [data-new-folder]")

    await boot.step("deps", async () => {
      const manifest = await fetch("/deps/index.json", { signal })
      if (!manifest.ok) throw new BootError(bootError.download(framework, manifest.status))
      const entries = Object.values((await manifest.json()) as Record<string, { asset: string }>)
      const asset = entries.find((entry) => entry.asset === `${framework}.bin`)?.asset ?? `${framework}.bin`
      const snapshot = await fetch(new URL(asset, manifest.url), { method: "HEAD", signal })
      if (!snapshot.ok) throw new BootError(bootError.download(framework, snapshot.status))
      await queue.run(() => session!.deps(write))
    })
    const depsStep = find('[data-step="deps"]')
    depsStep.dataset.transformCache = String((await session!.transformCache()).entries)
    signal.throwIfAborted()
    Object.assign(depsStep, { transformCache: () => session?.transformCache() })

    detach = session!.vivari.attachPreview(preview.frame)
    enable("[data-share]")
    await queue.run(() => boot.startDev())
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
    if (state.boot !== last.boot || state.error !== last.error || state.dev !== last.dev) renderSteps(state)
    if (state.tabs !== last.tabs || state.active !== last.active) {
      tabs.render(state)
      showEditor(state)
      if (state.active !== last.active) tree.select(state.active)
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
    [narrow, "change", turn],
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
    [find("[data-reset]"), "click", () => act("reset", undefined, reset)],
    [find("[data-new-file]"), "click", () => tree.create(false)],
    [find("[data-new-folder]"), "click", () => tree.create(true)],
    [window, "pagehide", () => writer?.flush()],
  ]
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener, { signal })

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
    view.destroy()
    await boot.stop().catch((error: unknown) => console.error("[play] The teardown failed", error))
  }
}
