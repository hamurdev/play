interface Pending {
  ask: object
  done: Promise<void>
  resolve(): void
  reject(error: unknown): void
}

/** Runs every write, new folder, rename, delete, install and `hamur dev` stop and start one at a time, in call order. */
export class RuntimeQueue {
  #tail: Promise<unknown> = Promise.resolve()
  #pending: Pending | undefined

  constructor(private readonly install: () => Promise<void>) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(task)
    this.#tail = result.then(
      () => {},
      () => {},
    )
    return result
  }

  /**
   * Queues the install; while one is queued and has not started, returns that one and moves it behind what was queued
   * since, so any number of asks runs one install after the last of them.
   */
  reinstall(): Promise<void> {
    const ask = {}
    let pending = this.#pending
    if (!pending) {
      let settle: Pick<Pending, "resolve" | "reject"> | undefined
      const done = new Promise<void>((resolve, reject) => {
        settle = { resolve, reject }
      })
      pending = this.#pending = { ask, done, ...settle! }
    }
    pending.ask = ask
    const queued = pending
    this.#tail = this.#tail.then(async () => {
      if (queued.ask !== ask) return
      this.#pending = undefined
      await this.install().then(queued.resolve, queued.reject)
    })
    return queued.done
  }
}
