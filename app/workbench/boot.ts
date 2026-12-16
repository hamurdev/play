import {
  BOOT_STEPS,
  BootError,
  bootError,
  PREVIEW_LOAD_TIMEOUT_MS,
  READY_TIMEOUT_MS,
  type BootStep,
} from "../../shared/boot.ts"
import type { Runtime, Write } from "./session.ts"
import type { PlayState, StepState, Store } from "./store.ts"

export type DevState =
  { kind: "starting" } | { kind: "ready"; url: string } | { kind: "exited"; code: number } | { kind: "stopped" }

/** One `hamur dev` for its whole life; `stopped` is a stop the page asked for. */
export interface DevProcess {
  readonly state: DevState
  onState(listener: (state: DevState) => void): () => void
}

/** The `DevProcess` its runtime moves on; `exited` and `stopped` are its last states. */
export class DevLife implements DevProcess {
  #state: DevState = { kind: "starting" }
  readonly #listeners = new Set<(state: DevState) => void>()

  get state(): DevState {
    return this.#state
  }

  onState(listener: (state: DevState) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  set(state: DevState): void {
    if (this.#state.kind === "exited" || this.#state.kind === "stopped") return
    this.#state = state
    for (const listener of [...this.#listeners]) listener(state)
  }
}

/** The boot stopped: a step failed and the status line says why, or the page is going away. */
export class Stopped extends Error {
  override name = "Stopped"
}

export interface Clock {
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
  now(): number
}

const systemClock: Clock = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  now: () => performance.now(),
}

/** The preview's frame, as far as its `load` goes. */
export interface Frame {
  addEventListener(type: "load", listener: () => void, options: AddEventListenerOptions): void
}

export interface BootOptions {
  store: Store
  signal: AbortSignal
  write: Write
  clock?: Clock
}

type StepItem = PlayState["boot"][number]

/** The five steps into `state.boot`, and `hamur dev`'s life into `state.dev`. */
export class Boot {
  runtime: Runtime | undefined
  readonly #store: Store
  readonly #signal: AbortSignal
  readonly #write: Write
  readonly #clock: Clock
  #starting: Promise<void> | undefined
  #spawning: Promise<DevProcess> | undefined
  #dev: DevProcess | undefined
  #unfollow: (() => void) | undefined
  #loading: Promise<void> | undefined

  constructor({ store, signal, write, clock = systemClock }: BootOptions) {
    this.#store = store
    this.#signal = signal
    this.#write = write
    this.#clock = clock
    signal.addEventListener("abort", () => this.#unfollow?.(), { once: true })
  }

  /** Runs one step; a failure or an abort rejects with `Stopped`, and after an abort the state is left alone. */
  async step(name: BootStep, work: () => Promise<void>): Promise<void> {
    if (this.#signal.aborted) throw new Stopped()
    const later = BOOT_STEPS.slice(BOOT_STEPS.indexOf(name))
    this.#store.set({
      boot: this.#store
        .get()
        .boot.map((item): StepItem =>
          later.includes(item.step) ? { step: item.step, state: item.step === name ? "running" : "waiting" } : item,
        ),
      error: undefined,
    })
    const started = this.#clock.now()
    try {
      await work()
    } catch (error) {
      if (this.#signal.aborted) throw new Stopped()
      if (error instanceof Stopped) {
        this.#mark(name, "waiting")
        throw error
      }
      this.#mark(name, "failed")
      this.#store.set({
        error:
          error instanceof BootError
            ? error.message
            : `${name}: ${error instanceof Error ? error.message : String(error)}`,
      })
      throw new Stopped()
    }
    if (this.#signal.aborted) throw new Stopped()
    this.#mark(name, "done", Math.round(this.#clock.now() - started))
  }

  /** Keeps the runtime that is booting, so that a teardown during the boot still tears it down. */
  own<R extends Runtime>(starting: Promise<R>): Promise<R> {
    this.#starting = starting.then(
      (runtime) => {
        this.runtime = runtime
      },
      () => {},
    )
    return starting
  }

  /** The `dev` step: starts `hamur dev` in the workspace app `app` and ends when port 3000 answers. */
  startDev(app: string | undefined): Promise<void> {
    return this.step("dev", async () => {
      if (app === undefined) throw new BootError(bootError.noApp())
      const spawning = (this.#spawning = this.runtime!.startDev(this.#write, app))
      const dev = await spawning
      this.#signal.throwIfAborted()
      this.#follow(dev)
      await this.#wait<void>(
        (done, fail) => {
          const check = (state: DevState) => {
            if (state.kind === "ready") done()
            else if (state.kind === "exited") fail(new BootError(bootError.devExited(state.code)))
            else if (state.kind === "stopped") fail(new Stopped())
          }
          const off = dev.onState(check)
          check(dev.state)
          return off
        },
        READY_TIMEOUT_MS,
        () => new BootError(bootError.devTimeout()),
      )
    })
  }

  /** The `ready` step: `navigate` points the frame at the app, and the step ends at the frame's next `load`. */
  load(frame: Frame, navigate: () => void): Promise<void> {
    return (this.#loading ??= this.step("ready", async () => {
      await this.#wait<void>(
        (done, fail) => {
          const listening = new AbortController()
          frame.addEventListener("load", () => done(), { once: true, signal: listening.signal })
          const off = this.#dev?.onState((state) => {
            if (state.kind === "exited" || state.kind === "stopped") fail(new Stopped())
          })
          navigate()
          return () => {
            listening.abort()
            off?.()
          }
        },
        PREVIEW_LOAD_TIMEOUT_MS,
        () => new BootError(bootError.previewTimeout()),
      )
      this.#store.set({ preview: { ...this.#store.get().preview, live: true } })
    }).finally(() => {
      this.#loading = undefined
    }))
  }

  /** After the page's abort: stops `hamur dev`, then tears the runtime down. */
  async stop(): Promise<void> {
    await this.#starting
    await this.#spawning?.catch(() => undefined)
    const runtime = this.runtime
    if (!runtime) return
    try {
      await runtime.stopDev()
    } finally {
      runtime.teardown()
    }
  }

  #mark(name: BootStep, state: StepState, ms?: number): void {
    this.#store.set({
      boot: this.#store.get().boot.map((item): StepItem => (item.step === name ? { step: name, state, ms } : item)),
    })
  }

  #follow(dev: DevProcess): void {
    this.#unfollow?.()
    this.#dev = dev
    let ready = false
    const show = (state: DevState) => {
      this.#store.set({ dev: state })
      if (state.kind === "ready") ready = true
      else if (state.kind === "exited" && ready) {
        this.#store.set({
          boot: this.#store
            .get()
            .boot.map((item): StepItem =>
              item.step === "dev"
                ? { step: "dev", state: "failed" }
                : item.step === "ready"
                  ? { step: "ready", state: "waiting" }
                  : item,
            ),
          error: bootError.devExited(state.code),
          preview: { ...this.#store.get().preview, live: false },
        })
      }
    }
    show(dev.state)
    this.#unfollow = dev.onState(show)
  }

  /** Waits for `subscribe` to call `done` or `fail`, at most `ms`; the abort, the timer and what `subscribe` added all go when it settles. */
  #wait<T>(
    subscribe: (done: (value: T) => void, fail: (error: unknown) => void) => () => void,
    ms: number,
    late: () => Error,
  ): Promise<T> {
    const signal = this.#signal
    const clock = this.#clock
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) return reject(new Stopped())
      let settled = false
      let off: (() => void) | undefined
      const end = (settle: () => void) => {
        if (settled) return
        settled = true
        clock.clearTimeout(timer)
        signal.removeEventListener("abort", aborted)
        off?.()
        settle()
      }
      const aborted = () => end(() => reject(new Stopped()))
      const timer = clock.setTimeout(() => end(() => reject(late())), ms)
      signal.addEventListener("abort", aborted, { once: true })
      off = subscribe(
        (value) => end(() => resolve(value)),
        (error) => end(() => reject(error)),
      )
      if (settled) off()
    })
  }
}
