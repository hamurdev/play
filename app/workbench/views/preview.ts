import { navigatedPath } from "../../../shared/preview.ts"
import { PendingAddress } from "../address.ts"
import { mark } from "../marks.ts"
import type { Store } from "../store.ts"

type Valued = HTMLElement & { value: unknown }

const valueOf = (event: Event) => (event as CustomEvent<{ value: unknown; details: { cancel(): void } }>).detail

/**
 * The preview's bar and frame: the address, whose path follows the app's own navigations as the runtime reports them,
 * Reload, the device, Open in a new tab. `url` is the preview origin's URL of a path, once there is one.
 */
export class PreviewView {
  readonly #frame: HTMLIFrameElement
  readonly #path: HTMLInputElement
  readonly #stage: HTMLElement
  readonly #pending = new PendingAddress()
  #current = "/"

  constructor(
    island: HTMLElement,
    private readonly store: Store,
    private readonly url: (path: string) => string | undefined,
    signal: AbortSignal,
  ) {
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => island.querySelector<T>(selector)!
    this.#frame = find<HTMLIFrameElement>("iframe[data-preview]")
    this.#path = find<HTMLInputElement>("[data-preview-path]")
    this.#stage = find("[data-stage]")
    const device = find<Valued>("[data-device]")
    device.value = [this.#stage.dataset.device]
    const on = (target: EventTarget, type: string, listener: (event: Event) => void) =>
      target.addEventListener(type, listener, { signal })
    on(find("[data-address]"), "submit", (event) => {
      event.preventDefault()
      this.show(this.#path.value || "/")
      this.#path.blur()
    })
    on(this.#path, "blur", () => (this.#path.value = this.#current))
    on(find("[data-reload]"), "click", () => this.show(this.#current))
    on(find("[data-open]"), "click", () => {
      const src = this.url(this.#current)
      if (src) open(src, "_blank", "noopener")
    })
    on(device, "valuechange", (event) => {
      const { value, details } = valueOf(event)
      const [picked] = value as string[]
      if (picked) this.#stage.dataset.device = picked
      else details.cancel()
    })
    on(window, "message", (event) => {
      const { source, data } = event as MessageEvent
      if (source !== null && source === this.#frame.contentWindow) {
        const path = navigatedPath(data)
        if (path !== undefined && this.#pending.reported(path)) this.#follow(path)
      }
    })
    on(this.#frame, "load", () => {
      mark("page-frame-load")
      const next = this.#pending.loaded()
      if (!next) return
      if ("follow" in next) return this.#follow(next.follow)
      const src = this.url(next.retry)
      if (src !== undefined) this.#frame.src = src
    })
  }

  get frame(): HTMLIFrameElement {
    return this.#frame
  }

  /** The path the frame shows, or will show once it loads. */
  get path(): string {
    return this.#current
  }

  /** Puts `path` in the address without loading it. */
  set path(path: string) {
    this.#follow(path)
  }

  /** Loads `path` in the frame; the same path loads it again. */
  show(path: string): void {
    const target = path.startsWith("/") ? path : `/${path}`
    const src = this.url(target)
    if (src === undefined) return
    this.#pending.ask(target)
    this.#follow(target)
    mark("page-frame-src", target)
    this.#frame.src = src
  }

  #follow(path: string): void {
    this.#current = path
    if (document.activeElement !== this.#path) this.#path.value = path
    this.#path.title = path
    this.store.set({ preview: { ...this.store.get().preview, path } })
  }
}
