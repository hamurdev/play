import type { Apps } from "../apps.ts"
import type { PlayState } from "../store.ts"
import { cloneTemplate } from "./templates.ts"

type Valued = HTMLElement & { value: unknown }

/** The app picker of the preview's bar: an item per workspace app, the folder and its package's name, shown with two or more. */
export class AppPicker {
  readonly #select: Valued
  #apps: readonly string[] | undefined
  #app: string | undefined

  constructor(
    private readonly island: HTMLElement,
    private readonly apps: Apps,
    pick: (app: string) => void,
    signal: AbortSignal,
  ) {
    this.#select = island.querySelector<Valued>("[data-app]")!
    this.#select.addEventListener(
      "valuechange",
      (event) => {
        const app = (event as CustomEvent<{ value: unknown }>).detail.value
        if (typeof app === "string" && app !== this.#app) pick(app)
      },
      { signal },
    )
  }

  render({ apps, app }: PlayState): void {
    this.#select.hidden = !this.apps.picker
    if (apps !== this.#apps) {
      this.#apps = apps
      this.island.ownerDocument.querySelector("[data-app-list]")!.replaceChildren(
        ...apps.map((path) => {
          const item = cloneTemplate<Valued>(this.island, "app-item")
          item.value = path
          item.dataset.appItem = path
          item.querySelector("[data-app-path]")!.textContent = path || "."
          item.querySelector("[data-app-name]")!.textContent = this.apps.name(path)
          return item
        }),
      )
    }
    this.#app = app
    this.#select.value = app ?? null
  }
}
