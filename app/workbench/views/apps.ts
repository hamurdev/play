import type { Apps } from "../apps.ts"
import type { PlayState } from "../store.ts"
import { cloneTemplate } from "./templates.ts"

type Valued = HTMLElement & { value: unknown }

/**
 * The app picker of the preview's bar: an item per workspace app, the folder and its package's name, shown with two or more.
 * The select's portal keeps its list out of the document until a hover or an open mounts it, so the items go in then.
 */
export class AppPicker {
  readonly #select: Valued | null
  readonly #portal: Element | null
  #list: Element | null = null
  #apps: readonly string[] = []
  #filled: readonly string[] | undefined
  #app: string | undefined

  constructor(
    private readonly island: HTMLElement,
    private readonly apps: Apps,
    pick: (app: string) => void,
    signal: AbortSignal,
  ) {
    this.#select = island.querySelector<Valued>("[data-app]")
    this.#portal = island.querySelector("[data-app-portal]")
    if (this.#select) this.#select.hidden = !apps.picker
    this.#select?.addEventListener(
      "valuechange",
      (event) => {
        const app = (event as CustomEvent<{ value: unknown }>).detail.value
        if (typeof app === "string" && app !== this.#app) pick(app)
      },
      { signal },
    )
    if (this.#portal) {
      const mounted = new MutationObserver(() => this.#fill())
      mounted.observe(this.#portal, { childList: true })
      signal.addEventListener("abort", () => mounted.disconnect(), { once: true })
    }
  }

  render({ apps, app }: PlayState): void {
    if (!this.#select) return
    this.#select.hidden = !this.apps.picker
    this.#apps = apps
    this.#fill()
    this.#app = app
    this.#select.value = app ?? null
  }

  #fill(): void {
    this.#list ??= this.#portal?.querySelector("[data-app-list]") ?? null
    if (!this.#list || this.#filled === this.#apps) return
    this.#filled = this.#apps
    this.#list.replaceChildren(
      ...this.#apps.map((path) => {
        const item = cloneTemplate<Valued>(this.island, "app-item")
        item.value = path
        item.dataset.appItem = path
        item.querySelector("[data-app-path]")!.textContent = path || "."
        item.querySelector("[data-app-name]")!.textContent = this.apps.name(path)
        return item
      }),
    )
  }
}
