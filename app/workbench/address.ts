/**
 * The path the preview frame was asked for, until the frame gets there. The page being left still runs until then: it can
 * report its own path, and when `hamur dev` reloads it, that reload cancels the navigation that was asked for.
 */
export class PendingAddress {
  #shown: string | undefined
  #asked: string | undefined
  #stayed = false
  #retried = false

  ask(path: string): void {
    this.#asked = path
    this.#stayed = false
    this.#retried = false
  }

  /** The frame reported `path`; whether the address follows it. */
  reported(path: string): boolean {
    if (this.#asked !== undefined && path !== this.#asked && path === this.#shown) {
      this.#stayed = true
      return false
    }
    this.#shown = path
    this.#asked = undefined
    return true
  }

  /** The frame loaded a page: the path to load again when that was the page being left, or to `follow` when it is so twice, as after a redirect back to it. */
  loaded(): { retry: string } | { follow: string } | undefined {
    const asked = this.#asked
    if (asked === undefined) return undefined
    if (this.#stayed && !this.#retried) {
      this.#stayed = false
      this.#retried = true
      return { retry: asked }
    }
    this.#asked = undefined
    if (this.#stayed) return { follow: this.#shown! }
    this.#shown = asked
    return undefined
  }
}
