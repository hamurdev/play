import { fileKind } from "../../../shared/tree.ts"
import type { PlayState } from "../store.ts"
import { cloneTemplate } from "./templates.ts"

type Valued = HTMLElement & { value: unknown }

interface TabParts {
  box: HTMLElement
  tab: Valued
  label: HTMLButtonElement
  close: HTMLButtonElement
}

/** The value the user picked; a fallback the tabs make on their own, as while a renamed tab's value changes, is not one. */
const pickedValue = (event: Event) => {
  const { value, details } = (event as CustomEvent<{ value: unknown; details?: { reason?: string } }>).detail
  return details?.reason === "none" ? value : undefined
}

export interface TabCommands {
  activate(path: string): void
  close(path: string): void
}

/**
 * The open files' tabs, each a copy of the island's `tab` template of its file's kind, kept by path while it is open.
 * `data-mark` is `unsaved` or `changed` (in the project), which the close button shows as a dot or `!` until hover or focus.
 */
export class TabsView {
  readonly #parts = new Map<string, TabParts>()
  readonly #list: Element
  #ids = 0

  constructor(
    private readonly island: HTMLElement,
    private readonly strip: Valued,
    private readonly panel: HTMLElement,
    commands: TabCommands,
    signal: AbortSignal,
  ) {
    this.#list = strip.querySelector("hamur-tabs-list")!
    strip.addEventListener(
      "valuechange",
      (event) => {
        const path = pickedValue(event)
        if (typeof path === "string") commands.activate(path)
      },
      { signal },
    )
    this.#list.addEventListener(
      "click",
      (event) => {
        const box = (event.target as Element).closest("[data-tab-close]")?.closest<HTMLElement>("[data-tab]")
        if (box?.dataset.path !== undefined) commands.close(box.dataset.path)
      },
      { signal },
    )
  }

  render({ tabs, active }: Pick<PlayState, "tabs" | "active">): void {
    const open = new Set(tabs.map((tab) => tab.path))
    for (const [path, parts] of this.#parts) {
      if (open.has(path)) continue
      parts.box.remove()
      this.#parts.delete(path)
    }
    for (const { path, unsaved, changedInProject } of tabs) {
      let parts = this.#parts.get(path)
      if (!parts) {
        const box = cloneTemplate(this.island, "tab", fileKind(path))
        parts = {
          box,
          tab: box.querySelector<Valued>("hamur-tabs-tab")!,
          label: box.querySelector<HTMLButtonElement>("[data-tab-label]")!,
          close: box.querySelector<HTMLButtonElement>("[data-tab-close]")!,
        }
        parts.label.id = `play-tab-${++this.#ids}`
        this.#name(parts, path)
        this.#list.append(box)
        this.#parts.set(path, parts)
      }
      parts.label.textContent = path.slice(path.lastIndexOf("/") + 1)
      parts.label.title = changedInProject ? `${path} changed in the project` : path
      const mark = changedInProject ? "changed" : unsaved ? "unsaved" : undefined
      if (mark) parts.box.dataset.mark = mark
      else delete parts.box.dataset.mark
    }
    this.strip.value = active ?? null
    const label = active ? this.#parts.get(active)?.label.id : undefined
    if (label) this.panel.setAttribute("aria-labelledby", label)
    else this.panel.removeAttribute("aria-labelledby")
  }

  /** An open tab's file moved: the tab stays, in its place, under the new path. */
  moved(from: string, to: string): void {
    const parts = this.#parts.get(from)
    if (!parts) return
    this.#parts.delete(from)
    this.#parts.set(to, parts)
    this.#name(parts, to)
  }

  #name(parts: TabParts, path: string): void {
    parts.box.dataset.path = path
    parts.tab.value = path
    const close = `Close ${path}`
    parts.close.setAttribute("aria-label", close)
    parts.close.title = close
  }
}
