/** What the worker asks the page about the runtime's files; `from` is the byte a longer answer goes on at. */
export interface Question {
  kind: "read" | "list"
  path: string
  from: number
}

const STATE = 0
const LENGTH = 1
const HEAD = 2 * Int32Array.BYTES_PER_ELEMENT
const MISSING = -1

export const createChannel = (bytes = 1 << 20): SharedArrayBuffer => new SharedArrayBuffer(HEAD + bytes)

/** The worker's side: blocks until the page has answered, asking again for each part that did not fit. */
export function ask(
  channel: SharedArrayBuffer,
  send: (question: Question) => void,
  kind: Question["kind"],
  path: string,
): Uint8Array | undefined {
  const head = new Int32Array(channel, 0, 2)
  const body = new Uint8Array(channel, HEAD)
  let answer: Uint8Array | undefined
  for (let from = 0; ; from += body.length) {
    Atomics.store(head, STATE, 0)
    send({ kind, path, from })
    Atomics.wait(head, STATE, 0)
    const length = head[LENGTH]!
    if (length === MISSING) return undefined
    answer ??= new Uint8Array(length)
    answer.set(body.subarray(0, length - from), from)
    if (from + body.length >= length) return answer
  }
}

/** The page's side: the part of `answer` at `from`, or that there is none, and the worker goes on. */
export function reply(channel: SharedArrayBuffer, answer: Uint8Array | undefined, from: number): void {
  const head = new Int32Array(channel, 0, 2)
  const body = new Uint8Array(channel, HEAD)
  head[LENGTH] = answer ? answer.length : MISSING
  if (answer) body.set(answer.subarray(from, from + body.length))
  Atomics.store(head, STATE, 1)
  Atomics.notify(head, STATE)
}
