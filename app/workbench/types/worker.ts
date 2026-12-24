import { ask, type Question } from "./channel.ts"
import { Files } from "./files.ts"
import { LIB_DIR, Service, type Completions, type Hover, type Problem } from "./service.ts"

export interface Answers {
  problems: Problem[]
  hover: Hover | undefined
  completions: Completions | undefined
  details: Omit<Hover, "from" | "to"> | undefined
}

export type Kind = keyof Answers

export type ToWorker =
  | { type: "start"; channel: SharedArrayBuffer; root: string }
  | { type: "changed"; paths: string[] }
  | { type: "ask"; id: number; kind: Kind; path: string; at: number; name: string; texts: Record<string, string> }

export type FromWorker =
  | { type: "question"; question: Question }
  | { type: "answer"; id: number; answer: Answers[Kind] }
  | { type: "failed"; error: string }

const decoder = new TextDecoder()
const post = (message: FromWorker) => self.postMessage(message)

async function start(channel: SharedArrayBuffer, root: string): Promise<Service> {
  const response = await fetch("/vendor/typescript-lib.json")
  if (!response.ok) throw new Error(`${response.url} answered ${response.status}`)
  const libs = Object.entries((await response.json()) as Record<string, string>)
  const question = (kind: Question["kind"], path: string) => {
    const bytes = ask(channel, (question) => post({ type: "question", question }), kind, path)
    return bytes && decoder.decode(bytes)
  }
  const disk = {
    read: (path: string) => question("read", path),
    list: (dir: string) => {
      const names = question("list", dir)
      return names === undefined ? undefined : (JSON.parse(names) as string[])
    },
  }
  return new Service(new Files(root, disk, new Map(libs.map(([name, text]) => [`${LIB_DIR}/${name}`, text]))))
}

let starting: Promise<Service> | undefined

async function handle(message: ToWorker): Promise<void> {
  if (message.type === "start") {
    await (starting = start(message.channel, message.root))
    return
  }
  const service = await starting!
  if (message.type === "changed") {
    service.changed(message.paths)
    return
  }
  const { id, kind, path, at, name, texts } = message
  service.files.open(texts)
  const answer = {
    problems: () => service.problems(path),
    hover: () => service.hover(path, at),
    completions: () => service.completions(path, at),
    details: () => service.details(path, at, name),
  }[kind]()
  post({ type: "answer", id, answer })
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  handle(data).catch((error: unknown) =>
    post({ type: "failed", error: error instanceof Error ? (error.stack ?? error.message) : String(error) }),
  )
}
