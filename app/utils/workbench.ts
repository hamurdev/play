import type { EditorState } from "@codemirror/state"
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
import { createEditor, editorState } from "./editor.ts"
import { Output } from "./output.ts"
import { BootError, Session } from "./session.ts"

export interface WorkbenchOptions {
  version: string
  frameworks: string[]
}

const draftKey = (framework: string) => `hamur-play:draft:${framework}`

class Stopped extends Error {}

/** The playground in `root`: boots the runtime, mounts the project, runs hamur dev and wires the editor, preview and Share. */
export function startWorkbench(root: Element, { version, frameworks }: WorkbenchOptions): () => void {
  const find = <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const select = find<HTMLSelectElement>("[data-framework]")
  const frame = find<HTMLIFrameElement>("iframe[data-preview]")
  const pathInput = find<HTMLInputElement>("[data-preview-path]")
  const openLink = find<HTMLAnchorElement>("[data-open]")
  const shareButton = find<HTMLButtonElement>("[data-share]")
  const errorLine = find("[data-status-error]")
  const notes = find("[data-status-notes]")
  const output = new Output(find("[data-output]"))
  const view = createEditor(find("[data-editor]"))
  const write = (text: string) => output.write(text)

  let session: Session | undefined
  let detach: (() => void) | undefined
  let framework = frameworks[0] ?? "html"
  let base: Record<string, string> = {}
  let active: string | undefined
  const tabs = new Map<string, EditorState>()
  const onDisk = new Map<string, string>()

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
    const list = find("[data-tabs]")
    list.replaceChildren(
      ...[...tabs.keys()].map((path) => {
        const tab = document.createElement("div")
        tab.className = "play-tab"
        tab.dataset.path = path
        if (path === active) tab.dataset.active = ""
        const label = document.createElement("button")
        label.type = "button"
        label.setAttribute("role", "tab")
        label.setAttribute("aria-selected", String(path === active))
        label.title = path
        const text = path === active ? view.state.doc.toString() : tabs.get(path)!.doc.toString()
        label.textContent = `${path.slice(path.lastIndexOf("/") + 1)}${onDisk.get(path) === text ? "" : " •"}`
        label.addEventListener("click", () => activate(path))
        const close = document.createElement("button")
        close.type = "button"
        close.className = "play-tab-close"
        close.setAttribute("aria-label", `Close ${path}`)
        close.textContent = "×"
        close.addEventListener("click", () => closeTab(path))
        tab.append(label, close)
        return tab
      }),
    )
  }

  const activate = (path: string) => {
    if (active && tabs.has(active)) tabs.set(active, view.state)
    active = path
    view.setState(tabs.get(path)!)
    renderTabs()
    void renderTree()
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

  const renderTree = async () => {
    if (!session) return
    const list = find("[data-files]")
    const paths = await session.list()
    list.replaceChildren(
      ...paths.map((entry) => {
        const folder = entry.endsWith("/")
        const path = folder ? entry.slice(0, -1) : entry
        const item = document.createElement("li")
        item.style.setProperty("--depth", String(path.split("/").length - 1))
        item.dataset.path = path
        if (folder) item.dataset.folder = ""
        if (path === active) item.dataset.active = ""
        const name = document.createElement("button")
        name.type = "button"
        name.className = "play-file"
        name.textContent = path.slice(path.lastIndexOf("/") + 1)
        if (!folder) name.addEventListener("click", () => void openFile(path))
        const rename = action("Rename", path, () => void renameEntry(path))
        const remove = action("Delete", path, () => void removeEntry(path, folder))
        item.append(name, rename, remove)
        return item
      }),
    )
  }

  const action = (label: string, path: string, run: () => void) => {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "play-file-action"
    button.textContent = label
    button.setAttribute("aria-label", `${label} ${path}`)
    button.addEventListener("click", run)
    return button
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
    if (!session || !confirm(`Delete ${path}${folder ? " and everything in it" : ""}?`)) return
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
    await navigator.clipboard?.writeText(href).catch(() => {})
  }

  const switchFramework = async () => {
    const next = select.value
    if (next === framework) return
    if (session && Object.keys((await changes()).files).length > 0) {
      if (!confirm(`${KEEP_CHANGES} Open ${next}?`)) {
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

    detach = session!.vivari.attachPreview(frame)
    session!.watch(() => void renderTree())
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-share], [data-new-file], [data-new-folder]"))
      button.disabled = false
    await runDev()
  }

  const listeners: [EventTarget, string, EventListener][] = [
    [select, "change", () => void switchFramework()],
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
