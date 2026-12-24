import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

type Params = Record<string, unknown>

interface Message {
  id?: number
  method?: string
  params?: any
  result?: any
  error?: { message: string; data?: string }
  sessionId?: string
}

interface Target {
  targetId: string
  type: string
  url: string
}

interface CallFrame {
  functionName: string
  url: string
  location: { lineNumber: number; columnNumber: number }
}

interface FrameTree {
  frame: { id: string; parentId?: string; url: string }
  childFrames?: FrameTree[]
}

const COMMAND_TIMEOUT = 30_000
const MAX_EVENTS = 3000
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const
const NAMED_KEYS = { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 } as const

export type Modifier = keyof typeof MODIFIERS
export type NamedKey = keyof typeof NAMED_KEYS
export type ColorScheme = "light" | "dark"

/** One tab of the browser, with every frame and worker it starts attached. */
export interface Tab {
  /** Console calls, uncaught errors, failed requests and navigations of the tab, its frames and the workers, in order. */
  readonly events: readonly string[]
  navigate(url: string): Promise<void>
  evaluate<T>(expression: string): Promise<T>
  /** Evaluates in the first child frame whose URL `match` accepts, in the tab's process or out of it; undefined while there is none. */
  evaluateInFrame<T>(match: (url: string) => boolean, expression: string): Promise<T | undefined>
  /** Every frame and attached target, one `<type> <url>` each. */
  frames(): Promise<string[]>
  /** Runs `source` in every document the tab loads from now on, before the document's own scripts. */
  addScript(source: string): Promise<void>
  /** Answers the tab's requests to `origins` with `answer`, so none of them reaches the network. */
  route(origins: string[], answer: (url: string) => Promise<Response>): Promise<void>
  /** Runs none of the documents' own scripts from now on, as before a page's scripts ran; `evaluate` still works. */
  disableScripts(): Promise<void>
  /** Pauses the tab's main thread and reads where it runs, for a page that answers nothing else; empty when it does not pause either. */
  stack(): Promise<string[]>
  click(selector: string): Promise<void>
  /** Moves the pointer over the middle of the element. */
  hover(selector: string): Promise<void>
  chord(key: string, modifiers: Modifier[]): Promise<void>
  /** Presses a named key on the focused element; Enter submits its form, as a typed one does. */
  press(key: NamedKey): Promise<void>
  insertText(text: string): Promise<void>
  screenshot(): Promise<Uint8Array>
}

export interface Chrome {
  open(width: number, height: number, scheme?: ColorScheme): Promise<Tab>
  close(): Promise<void>
}

export function findChrome(): string | undefined {
  for (const name of [Bun.env.BUN_CHROME_PATH, Bun.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"]) {
    if (!name) continue
    const found = name.includes("/") ? name : Bun.which(name)
    if (found) return found
  }
  return undefined
}

/** Headless Chrome on its own DevTools connection: a cross-site frame may run outside its tab's process, where only a session of its own reaches it. */
export async function launchChrome(executable: string): Promise<Chrome> {
  const profile = await mkdtemp(join(tmpdir(), "play-chrome-"))
  const child = Bun.spawn(
    [
      executable,
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-sandbox",
      "about:blank",
    ],
    { stdin: "ignore", stdout: "ignore", stderr: "pipe" },
  )
  let output = ""
  const endpoint = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chrome printed no DevTools URL in 20 s:\n${output}`)), 20_000)
    void (async () => {
      const reader = child.stderr.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        output = (output + decoder.decode(value, { stream: true })).slice(-20_000)
        const url = /DevTools listening on (ws:\/\/\S+)/.exec(output)?.[1]
        if (url) {
          clearTimeout(timer)
          resolve(url)
        }
      }
      clearTimeout(timer)
      reject(new Error(`Chrome exited before its DevTools URL:\n${output}`))
    })()
  })

  const stop = async () => {
    child.kill()
    await child.exited
    await rm(profile, { recursive: true, force: true }).catch(() => {})
  }

  let ws: WebSocket
  try {
    ws = new WebSocket(await endpoint)
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true })
      ws.addEventListener("error", () => reject(new Error("Chrome's DevTools WebSocket did not open")), { once: true })
    })
  } catch (error) {
    await stop()
    throw error
  }

  let id = 0
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>()
  const listeners = new Set<(message: Message) => void>()
  ws.addEventListener("message", (event: MessageEvent) => {
    const message = JSON.parse(String(event.data)) as Message
    if (message.id === undefined) {
      for (const listener of listeners) listener(message)
      return
    }
    const waiting = pending.get(message.id)
    pending.delete(message.id)
    if (!message.error) waiting?.resolve(message.result)
    else waiting?.reject(new Error(`${message.error.message}${message.error.data ? ` (${message.error.data})` : ""}`))
  })

  const send = <T = any>(method: string, params: Params = {}, sessionId?: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const key = ++id
      const timer = setTimeout(() => {
        pending.delete(key)
        reject(new Error(`${method} got no answer in ${COMMAND_TIMEOUT / 1000} s`))
      }, COMMAND_TIMEOUT)
      pending.set(key, {
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(new Error(`${method}: ${error.message}`))),
      })
      ws.send(JSON.stringify({ id: key, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  const targets = new Map<string, Target>()
  const events: string[] = []
  const record = (line: string) => {
    events.push(line)
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS)
  }
  const requests = new Map<string, string>()

  const watch = async (sessionId: string) => {
    await Promise.all(
      ["Runtime.enable", "Log.enable", "Network.enable", "Page.enable", "Inspector.enable"].map((method) =>
        send(method, {}, sessionId).catch(() => {}),
      ),
    )
    await send(
      "Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
      sessionId,
    ).catch(() => {})
  }

  listeners.add(({ method, params, sessionId }) => {
    if (method === "Target.attachedToTarget") {
      const target = params.targetInfo as Target
      targets.set(params.sessionId, { targetId: target.targetId, type: target.type, url: target.url })
      record(`attached ${target.type} ${target.url}`)
      void watch(params.sessionId)
      return
    }
    if (method === "Target.detachedFromTarget") {
      targets.delete(params.sessionId)
      return
    }
    if (method === "Target.targetInfoChanged") {
      for (const target of targets.values())
        if (target.targetId === params.targetInfo.targetId) target.url = params.targetInfo.url
      return
    }
    if (method === "Target.targetCrashed") {
      record(`target ${params.targetId} crashed: ${params.status} (${params.errorCode})`)
      return
    }
    if (!sessionId) return
    const source = targets.get(sessionId)
    const where = source ? `[${source.type} ${source.url}]` : "[?]"
    switch (method) {
      case "Runtime.consoleAPICalled":
        record(`${where} console.${params.type}: ${(params.args as any[]).map(describe).join(" ")}`)
        break
      case "Runtime.exceptionThrown":
        record(`${where} uncaught: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`)
        break
      case "Log.entryAdded":
        record(
          `${where} ${params.entry.level} (${params.entry.source}): ${params.entry.text} ${params.entry.url ?? ""}`,
        )
        break
      case "Page.javascriptDialogOpening":
        record(`${where} ${params.type} dialog open: ${params.message}`)
        break
      case "Inspector.targetCrashed":
        record(`${where} crashed`)
        break
      case "Inspector.detached":
        record(`${where} detached: ${params.reason}`)
        break
      case "Page.frameNavigated":
        record(`${where} ${params.frame.parentId ? "frame" : "main frame"} at ${params.frame.url}`)
        break
      case "Network.requestWillBeSent":
        requests.set(`${sessionId} ${params.requestId}`, params.request.url)
        break
      case "Network.responseReceived":
        if (params.response.status >= 400) record(`${where} ${params.response.status} ${params.response.url}`)
        break
      case "Network.loadingFailed": {
        const reasons = [params.errorText, params.blockedReason, params.corsErrorStatus?.corsError].filter(Boolean)
        record(
          `${where} failed ${requests.get(`${sessionId} ${params.requestId}`) ?? params.requestId}: ${reasons.join(", ")}`,
        )
        break
      }
    }
  })

  await send("Target.setDiscoverTargets", { discover: true })
  await send("Target.setAutoAttach", {
    autoAttach: true,
    waitForDebuggerOnStart: false,
    flatten: true,
    filter: [{ type: "service_worker", exclude: false }, { exclude: true }],
  }).catch(() => {})

  return {
    async open(width, height, scheme = "light") {
      const { targetId } = await send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })
      const { sessionId: page } = await send<{ sessionId: string }>("Target.attachToTarget", {
        targetId,
        flatten: true,
      })
      targets.set(page, { targetId, type: "page", url: "about:blank" })
      await watch(page)
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, page)
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }, page)

      const evaluateIn = async <T>(sessionId: string, expression: string, contextId?: number): Promise<T> => {
        const { result, exceptionDetails } = await send(
          "Runtime.evaluate",
          { expression, returnByValue: true, awaitPromise: true, ...(contextId === undefined ? {} : { contextId }) },
          sessionId,
        )
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        return result.value as T
      }
      const localFrames = async () => {
        const { frameTree } = await send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, page)
        const all: FrameTree["frame"][] = []
        const walk = (node: FrameTree) => {
          all.push(node.frame)
          node.childFrames?.forEach(walk)
        }
        walk(frameTree)
        return all
      }
      const mouse = (type: string, x: number, y: number, buttons: number) =>
        send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 }, page)
      const pointAt = async (selector: string) => {
        const box = await evaluateIn<{ x: number; y: number } | null>(
          page,
          `(() => {
            const element = document.querySelector(${JSON.stringify(selector)})
            if (!element) return null
            element.scrollIntoView({ block: "center", inline: "center" })
            const rect = element.getBoundingClientRect()
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          })()`,
        )
        if (!box) throw new Error(`nothing matches ${selector}`)
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y }, page)
        return box
      }

      return {
        events,
        async navigate(url) {
          const loaded = new Promise<void>((resolve) => {
            const listener = (message: Message) => {
              if (message.sessionId !== page || message.method !== "Page.loadEventFired") return
              listeners.delete(listener)
              resolve()
            }
            listeners.add(listener)
          })
          const { errorText } = await send<{ errorText?: string }>("Page.navigate", { url }, page)
          if (errorText) throw new Error(`${url}: ${errorText}`)
          await loaded
        },
        evaluate: <T>(expression: string) => evaluateIn<T>(page, expression),
        async evaluateInFrame<T>(match: (url: string) => boolean, expression: string): Promise<T | undefined> {
          for (const [sessionId, target] of targets)
            if (target.type === "iframe" && match(target.url)) return evaluateIn<T>(sessionId, expression)
          const frame = (await localFrames()).find((frame) => frame.parentId && match(frame.url))
          if (!frame) return undefined
          const { executionContextId } = await send<{ executionContextId: number }>(
            "Page.createIsolatedWorld",
            { frameId: frame.id, worldName: "play-test" },
            page,
          )
          return evaluateIn<T>(page, expression, executionContextId)
        },
        async frames() {
          const local = (await localFrames()).map((frame) => `${frame.parentId ? "frame" : "main frame"} ${frame.url}`)
          return [...local, ...[...targets.values()].map((target) => `${target.type} ${target.url}`)]
        },
        async addScript(source) {
          await send("Page.addScriptToEvaluateOnNewDocument", { source }, page)
        },
        async route(origins, answer) {
          listeners.add(({ method, params, sessionId }) => {
            if (method !== "Fetch.requestPaused" || sessionId !== page) return
            const { requestId, request } = params as { requestId: string; request: { url: string } }
            void (async () => {
              const response = await answer(request.url)
              await send(
                "Fetch.fulfillRequest",
                {
                  requestId,
                  responseCode: response.status,
                  responseHeaders: [...response.headers].map(([name, value]) => ({ name, value })),
                  body: Buffer.from(await response.arrayBuffer()).toString("base64"),
                },
                page,
              )
            })().catch((error: unknown) =>
              record(`[route] ${request.url}: ${error instanceof Error ? error.message : String(error)}`),
            )
          })
          await send("Fetch.enable", { patterns: origins.map((origin) => ({ urlPattern: `${origin}/*` })) }, page)
        },
        async disableScripts() {
          await send("Emulation.setScriptExecutionDisabled", { value: true }, page)
        },
        async stack() {
          const paused = new Promise<CallFrame[]>((resolve) => {
            const timer = setTimeout(() => {
              listeners.delete(listener)
              resolve([])
            }, COMMAND_TIMEOUT)
            const listener = (message: Message) => {
              if (message.sessionId !== page || message.method !== "Debugger.paused") return
              clearTimeout(timer)
              listeners.delete(listener)
              resolve(message.params.callFrames)
            }
            listeners.add(listener)
          })
          void send("Debugger.enable", {}, page).catch(() => {})
          void send("Debugger.pause", {}, page).catch(() => {})
          const frames = await paused
          void send("Debugger.resume", {}, page)
            .then(() => send("Debugger.disable", {}, page))
            .catch(() => {})
          return frames.map(
            ({ functionName, url, location }) =>
              `${functionName || "(anonymous)"} ${url}:${location.lineNumber + 1}:${location.columnNumber + 1}`,
          )
        },
        async hover(selector) {
          await pointAt(selector)
        },
        async click(selector) {
          const box = await pointAt(selector)
          await mouse("mousePressed", box.x, box.y, 1)
          await mouse("mouseReleased", box.x, box.y, 0)
        },
        async chord(key, modifiers) {
          const upper = key.toUpperCase()
          const event = {
            key,
            code: `Key${upper}`,
            windowsVirtualKeyCode: upper.charCodeAt(0),
            modifiers: modifiers.reduce((bits, modifier) => bits | MODIFIERS[modifier], 0),
          }
          await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event }, page)
          await send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, page)
        },
        async press(key) {
          const event = { key, code: key, windowsVirtualKeyCode: NAMED_KEYS[key] }
          const down = key === "Enter" ? { type: "keyDown", text: "\r" } : { type: "rawKeyDown" }
          await send("Input.dispatchKeyEvent", { ...down, ...event }, page)
          await send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, page)
        },
        async insertText(text) {
          await send("Input.insertText", { text }, page)
        },
        async screenshot() {
          const { data } = await send<{ data: string }>("Page.captureScreenshot", { format: "png" }, page)
          return Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
        },
      }
    },
    async close() {
      await send("Browser.close").catch(() => {})
      ws.close()
      await stop()
    },
  }
}

function describe(arg: { type: string; value?: unknown; description?: string; unserializableValue?: string }): string {
  if (arg.value !== undefined) return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value)
  return arg.unserializableValue ?? arg.description ?? arg.type
}
