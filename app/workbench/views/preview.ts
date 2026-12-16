import type { Store } from "../store.ts"

/** The preview's path field, Go, Open in a new tab and the frame; `url` is the preview origin's URL of a path, once there is one. */
export class PreviewView {
  readonly #frame: HTMLIFrameElement
  readonly #path: HTMLInputElement
  readonly #open: HTMLAnchorElement

  constructor(
    island: HTMLElement,
    private readonly store: Store,
    private readonly url: (path: string) => string | undefined,
    signal: AbortSignal,
  ) {
    this.#frame = island.querySelector<HTMLIFrameElement>("iframe[data-preview]")!
    this.#path = island.querySelector<HTMLInputElement>("[data-preview-path]")!
    this.#open = island.querySelector<HTMLAnchorElement>("[data-open]")!
    island.querySelector("[data-address]")!.addEventListener(
      "submit",
      (event) => {
        event.preventDefault()
        this.show(this.path)
      },
      { signal },
    )
  }

  get frame(): HTMLIFrameElement {
    return this.#frame
  }

  /** The path in the field, `/` when it is empty. */
  get path(): string {
    return this.#path.value || "/"
  }

  /** Puts `path` in the field without loading it. */
  set path(path: string) {
    this.#path.value = path
    this.store.set({ preview: { ...this.store.get().preview, path } })
  }

  /** Loads `path` in the frame. */
  show(path: string): void {
    const target = path.startsWith("/") ? path : `/${path}`
    const src = this.url(target)
    if (src === undefined) return
    this.path = target
    this.#frame.src = src
    this.#open.href = src
    this.#open.hidden = false
  }
}
