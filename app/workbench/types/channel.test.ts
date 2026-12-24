import { expect, test } from "bun:test"
import { ask, createChannel, reply, type Question } from "./channel.ts"

const bytes = (length: number) => Uint8Array.from({ length }, (_, at) => at % 251)

function exchange(size: number, answer: Uint8Array | undefined) {
  const channel = createChannel(size)
  const asked: Question[] = []
  const got = ask(
    channel,
    (question) => {
      asked.push(question)
      reply(channel, answer, question.from)
    },
    "read",
    "/app/a.ts",
  )
  return { got, asked }
}

test("an answer that fits comes in one part", () => {
  const { got, asked } = exchange(16, bytes(16))
  expect(got).toEqual(bytes(16))
  expect(asked).toEqual([{ kind: "read", path: "/app/a.ts", from: 0 }])
})

test("a longer answer comes in parts of the channel's size", () => {
  const { got, asked } = exchange(16, bytes(40))
  expect(got).toEqual(bytes(40))
  expect(asked.map(({ from }) => from)).toEqual([0, 16, 32])
})

test("an empty file is not a missing one", () => {
  expect(exchange(16, new Uint8Array()).got).toEqual(new Uint8Array())
  expect(exchange(16, undefined).got).toBeUndefined()
})
