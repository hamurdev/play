import { beforeEach, describe, expect, test } from "bun:test"
import { bootError, PREVIEW_LOAD_TIMEOUT_MS, type BootStep } from "../../shared/boot.ts"
import { Boot, DevLife, Stopped, type Clock, type DevState, type Frame } from "./boot.ts"
import { StandIn } from "./stand-in.ts"
import { createStore, type Store } from "./store.ts"

class FakeClock implements Clock {
  time = 0
  readonly timers = new Map<number, { at: number; run: () => void }>()
  #ids = 0

  setTimeout(run: () => void, ms: number) {
    const id = ++this.#ids
    this.timers.set(id, { at: this.time + ms, run })
    return id
  }
  clearTimeout(timer: unknown) {
    this.timers.delete(timer as number)
  }
  now() {
    return this.time
  }
  advance(ms: number) {
    this.time += ms
    for (const [id, timer] of [...this.timers])
      if (timer.at <= this.time) {
        this.timers.delete(id)
        timer.run()
      }
  }
}

class FakeFrame implements Frame {
  readonly listeners = new Set<() => void>()
  navigations = 0

  addEventListener(_type: "load", listener: () => void, { signal }: AddEventListenerOptions) {
    const once = () => {
      this.listeners.delete(once)
      listener()
    }
    this.listeners.add(once)
    signal?.addEventListener("abort", () => this.listeners.delete(once), { once: true })
  }
  load() {
    for (const listener of [...this.listeners]) listener()
  }
}

class CountedLife extends DevLife {
  listeners = 0
  override onState(listener: (state: DevState) => void) {
    this.listeners++
    const off = super.onState(listener)
    return () => {
      this.listeners--
      off()
    }
  }
}

class Runtime extends StandIn {
  override async startDev() {
    this.calls.push("startDev")
    return (this.dev = new CountedLife())
  }
}

const tick = () => Bun.sleep(0)
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: unknown) => error,
  )
const stateOf = (store: Store, step: BootStep) => store.get().boot.find((item) => item.step === step)?.state

let store: Store
let clock: FakeClock
let controller: AbortController
let runtime: Runtime
let boot: Boot
let frame: FakeFrame
const navigate = () => frame.navigations++

beforeEach(async () => {
  store = createStore()
  clock = new FakeClock()
  controller = new AbortController()
  runtime = new Runtime({})
  frame = new FakeFrame()
  boot = new Boot({ store, signal: controller.signal, write: () => {}, clock })
  await boot.own(Promise.resolve(runtime))
})

async function bootToReady() {
  const dev = boot.startDev("")
  await tick()
  runtime.dev!.set({ kind: "ready", url: "https://preview" })
  await dev
  const ready = boot.load(frame, navigate)
  frame.load()
  await ready
}

describe("hamur dev's life", () => {
  test("an exit after ready is shown with its code, the preview is no longer live, and Restart is what is left", async () => {
    await bootToReady()
    expect(stateOf(store, "ready")).toBe("done")
    expect(store.get().preview.live).toBe(true)

    runtime.dev!.set({ kind: "exited", code: 1 })
    expect(store.get().dev).toEqual({ kind: "exited", code: 1 })
    expect(stateOf(store, "dev")).toBe("failed")
    expect(stateOf(store, "ready")).toBe("waiting")
    expect(store.get().error).toBe("hamur dev stopped with exit code 1; its output is below.")
    expect(store.get().preview.live).toBe(false)
  })

  test("an exit before ready fails the dev step with the same text", async () => {
    const dev = outcome(boot.startDev(""))
    await tick()
    runtime.dev!.set({ kind: "exited", code: 127 })
    expect(await dev).toBeInstanceOf(Stopped)
    expect(stateOf(store, "dev")).toBe("failed")
    expect(store.get().error).toBe(bootError.devExited(127))
    expect(clock.timers.size).toBe(0)
  })

  test("a workspace with no app stops the dev step with its message and starts nothing", async () => {
    expect(await outcome(boot.startDev(undefined))).toBeInstanceOf(Stopped)
    expect(stateOf(store, "dev")).toBe("failed")
    expect(store.get().error).toBe(bootError.noApp())
    expect(runtime.calls).toEqual([])
  })

  test("a stop the page asked for is no error", async () => {
    const dev = outcome(boot.startDev(""))
    await tick()
    await runtime.stopDev()
    expect(await dev).toBeInstanceOf(Stopped)
    expect(store.get().dev).toEqual({ kind: "stopped" })
    expect(stateOf(store, "dev")).toBe("waiting")
    expect(store.get().error).toBeUndefined()
  })

  test("a restarted hamur dev is followed, and the one before it no longer is", async () => {
    await bootToReady()
    const first = runtime.dev as CountedLife
    runtime.dev!.set({ kind: "exited", code: 1 })
    const dev = boot.startDev("")
    await tick()
    expect(first.listeners).toBe(0)
    runtime.dev!.set({ kind: "ready", url: "https://preview" })
    await dev
    expect(stateOf(store, "dev")).toBe("done")
    expect(store.get().error).toBeUndefined()
    expect(store.get().dev.kind).toBe("ready")
  })
})

describe("the preview's load", () => {
  test("fails after 30 s with no load, leaving no listener or timer, and Retry loads it again", async () => {
    const dev = boot.startDev("")
    await tick()
    runtime.dev!.set({ kind: "ready", url: "https://preview" })
    await dev

    const first = outcome(boot.load(frame, navigate))
    expect(frame.navigations).toBe(1)
    expect(frame.listeners.size).toBe(1)
    clock.advance(PREVIEW_LOAD_TIMEOUT_MS - 1)
    await tick()
    expect(stateOf(store, "ready")).toBe("running")
    clock.advance(1)
    expect(await first).toBeInstanceOf(Stopped)
    expect(stateOf(store, "ready")).toBe("failed")
    expect(store.get().error).toBe("The preview did not load within 30 s; Retry loads it again.")
    expect(frame.listeners.size).toBe(0)
    expect(clock.timers.size).toBe(0)

    const retry = boot.load(frame, navigate)
    expect(frame.navigations).toBe(2)
    expect(frame.listeners.size).toBe(1)
    expect(store.get().error).toBeUndefined()
    frame.load()
    await retry
    expect(stateOf(store, "ready")).toBe("done")
    expect(frame.listeners.size).toBe(0)
    expect(clock.timers.size).toBe(0)
  })

  test("a load asked while one waits is that one, with one listener", async () => {
    const dev = boot.startDev("")
    await tick()
    runtime.dev!.set({ kind: "ready", url: "https://preview" })
    await dev
    const first = boot.load(frame, navigate)
    const second = boot.load(frame, navigate)
    expect(second).toBe(first)
    expect(frame.listeners.size).toBe(1)
    frame.load()
    await first
  })
})

describe("a teardown", () => {
  const after = async (step: Promise<unknown>, release = () => {}) => {
    const settled = outcome(step)
    await tick()
    const shown = store.get()
    controller.abort()
    await boot.stop()
    release()
    expect(await settled).toBeInstanceOf(Stopped)
    expect(store.get()).toBe(shown)
    expect(frame.listeners.size).toBe(0)
    expect(clock.timers.size).toBe(0)
    expect(runtime.calls.slice(-2)).toEqual(["stopDev", "teardown"])
    if (runtime.dev) {
      expect(runtime.dev.state).toEqual({ kind: "stopped" })
      expect((runtime.dev as CountedLife).listeners).toBe(0)
    }
  }

  test("during boot tears down the runtime that boots after it", async () => {
    const late = new Runtime({})
    let booted = (_: Runtime) => {}
    const fresh = new Boot({ store, signal: controller.signal, write: () => {}, clock })
    const step = outcome(
      fresh.step("boot", async () => {
        await fresh.own(new Promise<Runtime>((resolve) => (booted = resolve)))
      }),
    )
    await tick()
    controller.abort()
    const stopping = fresh.stop()
    booted(late)
    await stopping
    expect(await step).toBeInstanceOf(Stopped)
    expect(late.calls).toEqual(["stopDev", "teardown"])
  })

  for (const name of ["files", "deps"] as const)
    test(`during ${name} leaves the state, stops hamur dev and tears the runtime down`, async () => {
      let finish = () => {}
      const step = boot.step(name, () => new Promise<void>((resolve) => (finish = resolve)))
      await after(step, () => finish())
      expect(stateOf(store, name)).toBe("running")
    })

  test("during dev stops hamur dev and leaves no listener or timer", async () => {
    await after(boot.startDev(""))
  })

  test("during ready leaves no listener on the frame", async () => {
    const dev = boot.startDev("")
    await tick()
    runtime.dev!.set({ kind: "ready", url: "https://preview" })
    await dev
    await after(boot.load(frame, navigate))
  })

  test("a step asked after it does not start", async () => {
    controller.abort()
    let ran = false
    expect(
      await outcome(
        boot.step("deps", async () => {
          ran = true
        }),
      ),
    ).toBeInstanceOf(Stopped)
    expect(ran).toBe(false)
  })
})
