import { expect, test } from "bun:test"
import { parseAnsi } from "./ansi.ts"

test("colours become styles and other escapes go", () => {
  expect(parseAnsi("\x1b[32m✓\x1b[39m ready \x1b[1min\x1b[22m 12 ms\r").segments).toEqual([
    { text: "✓", style: { color: "green" } },
    { text: " ready ", style: {} },
    { text: "in", style: { bold: true } },
    { text: " 12 ms", style: {} },
  ])
  expect(parseAnsi("\x1b[2K\x1b[1Gdone").segments).toEqual([{ text: "done", style: {} }])
})

test("a colour carries over to the next chunk until it is reset", () => {
  const first = parseAnsi("\x1b[91merror: ")
  expect(first.style).toEqual({ color: "bright-red" })
  const second = parseAnsi("HAMUR_E0001\x1b[0m", first.style)
  expect(second.segments).toEqual([{ text: "HAMUR_E0001", style: { color: "bright-red" } }])
  expect(second.style).toEqual({})
})
