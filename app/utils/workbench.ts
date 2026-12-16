import type { EditorState } from "@codemirror/state"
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
import {
  applyLink,
  dependenciesChanged,
  leftOutLine,
  linkFiles,
  LONG_LINK,
  longLinkLine,
  tabsToOpen,
} from "../../shared/project.ts"
import { ask } from "./ask.ts"
import { createEditor, editorState } from "./editor.ts"
import { icons } from "./icons.ts"
import { Output } from "./output.ts"
import { BootError, Session, TIMING } from "./session.ts"
import { ICON_BUTTON } from "./ui.ts"

export interface WorkbenchOptions {
  version: string
  frameworks: string[]
}

const draftKey = (framework: string) => `hamur-play:draft:${framework}`

class Stopped extends Error {}

type Valued = HTMLElement & { value: unknown }
type Tree = Valued & { expanded: unknown[] }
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
  const dialog = find<HTMLElement & { open?: boolean }>("[data-ask]")
  const frame = find<HTMLIFrameElement>("iframe[data-preview]")
  const pathInput = find<HTMLInputElement>("[data-preview-path]")
  const openLink = find<HTMLAnchorElement>("[data-open]")
  const shareButton = find<HTMLButtonElement>("[data-share]")
  const errorLine = find("[data-status-error]")
  const notes = find("[data-status-notes]")
  const output = new Output(find("[data-output]"))
  const view = createEditor(editor)
  const write = (text: string) => output.write(text)

  let session: Session | undefined
  let detach: (() => void) | undefined
  let framework = frameworks[0] ?? "html"
  let base: Record<string, string> = {}
  let active: string | undefined
  const tabs = new Map<string, EditorState>()
  const onDisk = new Map<string, string>()
  const tabParts = new Map<string, { box: HTMLElement; label: HTMLButtonElement }>()
  let tabIds = 0
  const expanded = new Set<string>()
  const folders = new Set<string>()
  let listed: string | undefined

  const note = (text: string) => {
    const item = document.createElement("li")
    item.textContent = text
    notes.append(item)
    notes.hidden = false
  }

  const step = async (name: BootStep, work: () => Promise<void>) => {
    const item = find(`[data-step="${name}"]`)
    for (const later of BOOT_STEPS.slice(BOOT_STEPS.indexOf(name))) {
      const element = find(`[data-step="${later}"]`)
      element.removeAttribute("data-state")
      element.removeAttribute("data-ms")
    }
    item.dataset.state = "running"
    errorLine.hidden = true
    const started = performance.now()
    try {
      await work()
    } catch (error) {
      item.dataset.state = "failed"
      errorLine.textContent =
        error instanceof BootError
          ? error.message
          : `${name}: ${error instanceof Error ? error.message : String(error)}`
      errorLine.hidden = false
      throw new Stopped()
    }
    const ms = Math.round(performance.now() - started)
    item.dataset.state = "done"
    item.dataset.ms = String(ms)
    item.title = `${ms} ms`
  }

  const readDraft = (): Record<string, string | null> => {
    try {
      const draft: unknown = JSON.parse(localStorage.getItem(draftKey(framework)) ?? "{}")
      if (typeof draft !== "object" || draft === null) return {}
      return Object.fromEntries(
        Object.entries(draft).filter(
          ([path, text]) => isProjectPath(path) && (typeof text === "string" || text === null),
        ),
      ) as Record<string, string | null>
    } catch {
      return {}
    }
  }

  const changes = async () => linkFiles(base, await session!.readProject())

  const storeDraft = async () => {
    if (!session) return
    const { files } = await changes()
    try {
      localStorage.setItem(draftKey(framework), JSON.stringify(files))
    } catch {}
  }

  const showPreview = (path: string) => {
    if (!session) return
    const target = path.startsWith("/") ? path : `/${path}`
    pathInput.value = target
    frame.src = session.previewUrl(target)
    openLink.href = frame.src
    openLink.hidden = false
  }

  const renderTabs = () => {
    for (const [path, part] of tabParts) {
      if (tabs.has(path)) continue
      part.box.remove()
      tabParts.delete(path)
    }
    for (const path of tabs.keys()) {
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
        label.title = path
        label.className =
          "h-full cursor-pointer pl-3 font-mono text-xs whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        tab.append(label)
        box.append(
          tab,
          iconButton("Close", `Close ${path}`, icons.close(), () => closeTab(path)),
        )
        tabList.append(box)
        tabParts.set(path, (part = { box, label }))
      }
      const text = path === active ? view.state.doc.toString() : tabs.get(path)!.doc.toString()
      part.label.textContent = `${path.slice(path.lastIndexOf("/") + 1)}${onDisk.get(path) === text ? "" : " •"}`
    }
    tabStrip.value = active ?? null
    const label = active ? tabParts.get(active)?.label.id : undefined
    if (label) editor.setAttribute("aria-labelledby", label)
    else editor.removeAttribute("aria-labelledby")
  }

  const activate = (path: string) => {
    if (active && tabs.has(active)) tabs.set(active, view.state)
    active = path
    view.setState(tabs.get(path)!)
    renderTabs()
    tree.value = path
  }

  const closeTab = (path: string) => {
    if (path === active) tabs.set(path, view.state)
    tabs.delete(path)
    onDisk.delete(path)
    if (path === active) {
      const next = [...tabs.keys()].at(-1)
      if (next) activate(next)
      else {
        active = undefined
        view.setState(editorState("", "", { save() {}, change() {} }))
        renderTabs()
        tree.value = null
      }
    } else renderTabs()
  }

  const openFile = async (path: string) => {
    if (!tabs.has(path)) {
      let text: string
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(await session!.read(path))
      } catch {
        note(`${path} is not UTF-8 text, so the editor does not open it.`)
        tree.value = active ?? null
        return
      }
      onDisk.set(path, text)
      tabs.set(
        path,
        editorState(path, text, {
          save: () => void save(path),
          change: renderTabs,
        }),
      )
    }
    activate(path)
  }

  const save = async (path: string) => {
    if (!session || path !== active) return
    const text = view.state.doc.toString()
    const before = onDisk.get(path)
    await session.write(path, text)
    onDisk.set(path, text)
    renderTabs()
    await storeDraft()
    if (path === "package.json" && before !== undefined && dependenciesChanged(before, text)) await reinstall()
  }

  const reinstall = async () => {
    try {
      await session!.stopDev()
      await step("deps", () => session!.install(write))
      await runDev()
    } catch (error) {
      if (!(error instanceof Stopped)) throw error
    }
  }

  const runDev = async () => {
    let ready: Promise<string> | undefined
    await step("dev", async () => {
      ready = (await session!.startDev(write)).ready
      await ready
    })
    await step("ready", async () => {
      const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }))
      showPreview(pathInput.value || "/")
      await loaded
    })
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
      iconButton("Rename", `Rename ${entry.path}`, icons.rename(), () => void renameEntry(entry.path)),
      iconButton("Delete", `Delete ${entry.path}`, icons.remove(), () => void removeEntry(entry.path, entry.folder)),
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

  const renderTree = async () => {
    if (!session) return
    const paths = await session.list()
    const key = paths.join("\n")
    if (key === listed) return
    listed = key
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
    tree.expanded = [...expanded]
    tree.replaceChildren(...order(top).map((entry) => treeItem(entry, 0)))
    tree.value = active ?? null
  }

  const askPath = (question: string, value: string): string | undefined => {
    const answer = prompt(question, value)?.trim().replace(/^\/+/, "")
    if (!answer) return undefined
    if (!isProjectPath(answer)) {
      note(`"${answer}" is not a path inside the project.`)
      return undefined
    }
    return answer
  }

  const newFile = async () => {
    const dir = active?.includes("/") ? active.slice(0, active.lastIndexOf("/") + 1) : ""
    const path = askPath("Path of the new file", dir)
    if (!path || !session) return
    await session.write(path, "")
    await renderTree()
    await openFile(path)
    await storeDraft()
  }

  const newFolder = async () => {
    const path = askPath("Path of the new folder", "")
    if (!path || !session) return
    await session.mkdir(path)
    await renderTree()
  }

  const renameEntry = async (path: string) => {
    const next = askPath(`Rename ${path} to`, path)
    if (!next || next === path || !session) return
    await session.rename(path, next)
    for (const open of [...tabs.keys()]) {
      if (open !== path && !open.startsWith(`${path}/`)) continue
      const moved = next + open.slice(path.length)
      const state = open === active ? view.state : tabs.get(open)!
      const text = onDisk.get(open)!
      closeTab(open)
      onDisk.set(moved, text)
      tabs.set(moved, editorState(moved, state.doc.toString(), { save: () => void save(moved), change: renderTabs }))
    }
    if ([...tabs.keys()].length && !active) activate([...tabs.keys()][0]!)
    renderTabs()
    await renderTree()
    await storeDraft()
  }

  const removeEntry = async (path: string, folder: boolean) => {
    if (!session) return
    const sure = await ask(dialog, {
      title: `Delete ${path}?`,
      description: folder
        ? "The folder and everything in it are deleted from the project."
        : "The file is deleted from the project.",
      action: "Delete",
      destructive: true,
    })
    if (!sure) return
    await session.remove(path)
    for (const open of [...tabs.keys()]) if (open === path || open.startsWith(`${path}/`)) closeTab(open)
    await renderTree()
    await storeDraft()
  }

  const share = async () => {
    if (!session) return
    if (active) tabs.set(active, view.state)
    const { files, leftOut } = await changes()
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
        { framework, version, files, open: [...tabs.keys()], preview: pathInput.value || "/" },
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
    if (session && Object.keys((await changes()).files).length > 0) {
      if (!(await ask(dialog, { title: `Open ${next}?`, description: KEEP_CHANGES, action: `Open ${next}` }))) {
        select.value = framework
        return
      }
      await storeDraft()
    }
    location.assign(next === "html" ? "/" : `/?framework=${encodeURIComponent(next)}`)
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
    if (link?.preview) pathInput.value = link.preview

    await step("boot", async () => {
      const domain = previewDomain(location.hostname, location.port)
      session = await Session.boot(domain)
      if (!hasPreviewOrigin(session.previewUrl())) throw new BootError(bootError.noPreviewOrigin(domain))
    })

    let files: Record<string, string> = {}
    const changed = link?.files ?? readDraft()
    await step("files", async () => {
      const response = await fetch(`/base/${framework}.json`)
      if (!response.ok) throw new BootError(bootError.download(framework, response.status))
      base = (await response.json()) as Record<string, string>
      const applied = applyLink(base, changed)
      files = applied.files
      if (applied.skipped.length)
        note(`Not in the ${framework} base project, so not deleted: ${applied.skipped.join(", ")}`)
      await session!.mount(files)
    })
    await renderTree()
    for (const path of tabsToOpen(link?.open, changed, files)) await openFile(path)
    const first = tabsToOpen(link?.open, changed, files)[0]
    if (first) activate(first)

    await step("deps", async () => {
      const manifest = await fetch("/deps/index.json")
      if (!manifest.ok) throw new BootError(bootError.download(framework, manifest.status))
      const entries = Object.values((await manifest.json()) as Record<string, { asset: string }>)
      const asset = entries.find((entry) => entry.asset === `${framework}.bin`)?.asset ?? `${framework}.bin`
      const snapshot = await fetch(new URL(asset, manifest.url), { method: "HEAD" })
      if (!snapshot.ok) throw new BootError(bootError.download(framework, snapshot.status))
      await session!.deps(write)
    })

    if (TIMING) await session!.probe(write)

    detach = session!.vivari.attachPreview(frame)
    session!.watch(() => void renderTree())
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-share], [data-new-file], [data-new-folder]")) {
      ;(button.parentElement as Toggled).disabled = false
      button.disabled = false
    }
    await runDev()
  }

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
        if (typeof next === "string") void switchFramework(next)
      },
    ],
    [
      tree,
      "valuechange",
      (event) => {
        const path = valueOf(event)
        if (typeof path === "string" && path !== active) void openFile(path)
      },
    ],
    [
      tree,
      "expandedchange",
      (event) => {
        expanded.clear()
        for (const path of valueOf(event) as unknown[]) if (typeof path === "string") expanded.add(path)
      },
    ],
    [
      tabStrip,
      "valuechange",
      (event) => {
        const path = valueOf(event)
        if (typeof path === "string" && tabs.has(path) && path !== active) activate(path)
      },
    ],
    [narrow, "change", turn],
    [shareButton, "click", () => void share()],
    [find("[data-new-file]"), "click", () => void newFile()],
    [find("[data-new-folder]"), "click", () => void newFolder()],
    [
      find("[data-address]"),
      "submit",
      (event) => {
        event.preventDefault()
        showPreview(pathInput.value || "/")
      },
    ],
  ]
  for (const [target, type, listener] of listeners) target.addEventListener(type, listener)

  run().catch((error: unknown) => {
    if (error instanceof Stopped) return
    errorLine.textContent = error instanceof Error ? error.message : String(error)
    errorLine.hidden = false
  })

  return () => {
    for (const [target, type, listener] of listeners) target.removeEventListener(type, listener)
    detach?.()
    view.destroy()
    session?.vivari.teardown()
  }
}
