import { APP_DIR, type Session } from "../session.ts"
import { createChannel, reply, type Question } from "./channel.ts"
import type { Answers, FromWorker, Kind, ToWorker } from "./worker.ts"

export interface TypesEvents {
  /** The unsaved text of each open tab, and the shown tab's, by path. */
  texts(): Record<string, string>
  /** The project changed under the shown tab, so its problems may differ. */
  changed(): void
  /** The worker failed; every later question is answered with nothing. */
  failed(): void
}

/** TypeScript in a worker of its own, which reads the runtime's files through this page. */
export class Types {
  readonly #worker = new Worker(new URL("./worker.ts", import.meta.url), { name: "types" })
  readonly #channel = createChannel()
  readonly #waiting = new Map<number, (answer: never) => void>()
  readonly #unwatch: () => void
  #asked = 0
  #reading: Uint8Array | undefined
  #stopped = false

  constructor(
    private readonly session: Session,
    private readonly events: TypesEvents,
  ) {
    this.#worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "question") void this.#reply(data.question)
      else if (data.type === "failed") this.#fail(data.error)
      else {
        this.#waiting.get(data.id)?.(data.answer as never)
        this.#waiting.delete(data.id)
      }
    }
    this.#worker.onerror = (event) => this.#fail(event.message || "its script did not load")
    this.#unwatch = session.watch((paths) => {
      this.#post({ type: "changed", paths: paths.map((path) => `${APP_DIR}/${path}`) })
      events.changed()
    }, isTyped)
    this.#post({ type: "start", channel: this.#channel, root: APP_DIR })
  }

  ask<K extends Kind>(kind: K, path: string, at = 0, name = ""): Promise<Answers[K] | undefined> {
    if (this.#stopped) return Promise.resolve(undefined)
    const id = this.#asked++
    const texts = Object.fromEntries(
      Object.entries(this.events.texts()).map(([path, text]) => [`${APP_DIR}/${path}`, text]),
    )
    return new Promise((resolve) => {
      this.#waiting.set(id, resolve)
      this.#post({ type: "ask", id, kind, path: `${APP_DIR}/${path}`, at, name, texts })
    })
  }

  stop(): void {
    this.#stopped = true
    this.#unwatch()
    this.#worker.terminate()
    for (const resolve of this.#waiting.values()) resolve(undefined as never)
    this.#waiting.clear()
  }

  #post(message: ToWorker): void {
    this.#worker.postMessage(message)
  }

  async #reply({ kind, path, from }: Question): Promise<void> {
    if (from === 0) {
      const name = path.slice(APP_DIR.length + 1)
      this.#reading = await (
        kind === "read"
          ? this.session.read(name)
          : this.session.entries(name).then((names) => new TextEncoder().encode(JSON.stringify(names)))
      ).catch(() => undefined)
    }
    reply(this.#channel, this.#reading, from)
  }

  #fail(error: string): void {
    if (this.#stopped) return
    console.error(`[play] The editor goes on without types: ${error}`)
    this.stop()
    this.events.failed()
  }
}

/** Whether a changed path may change a type: not what the runtime, git or hamur dev keep for themselves. */
export function isTyped(path: string): boolean {
  const parts = path.split("/")
  if (parts.some((part) => part === ".git" || part === ".cache" || part === ".output" || part === ".data")) return false
  const at = parts.indexOf(".hamur")
  return at === -1 || /^(?:types|tsconfig)/.test(parts[at + 1] ?? "types")
}
