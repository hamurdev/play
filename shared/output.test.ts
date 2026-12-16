import { describe, expect, test } from "bun:test"
import { outputLine, type OutputLine } from "./output.ts"

const read = (lines: string[]) => {
  let previous: OutputLine = "text"
  return lines.map((line) => (previous = outputLine(line, previous)))
}

describe("Output's lines", () => {
  test("the runtime's process.exit note is a planned exit and its stack is left out", () => {
    expect(
      read([
        "[hamur] package.json changed, restarting",
        "process.exit called",
        "    at exit (http://127.0.0.1:35557/assets/process-worker-BUQ7_7sK.js:74511:32)",
        "    at process.exit (http://127.0.0.1:35557/assets/process-worker-BUQ7_7sK.js:119962:28)",
        "    at closeAndExit (file:///home/user/app/node_modules/hamur/src/dev/runner.ts:909:15)",
        "[hamur] Server built in 3475 ms",
      ]),
    ).toEqual(["text", "exit", "stack", "stack", "stack", "text"])
  })

  test("a prefixed note is read the same", () => {
    expect(read(["bun: Error: process.exit called", "    at exit (worker.js:1:1)"])).toEqual(["exit", "stack"])
  })

  test("a real error and its stack stay", () => {
    expect(
      read(["TypeError: x is not a function", "    at render (file:///home/user/app/app/pages/index.ts:3:9)"]),
    ).toEqual(["text", "text"])
  })

  test("a line after the stack ends it", () => {
    expect(read(["process.exit called", "    at exit (a.js:1:1)", "done", "    at other (b.js:1:1)"])).toEqual([
      "exit",
      "stack",
      "text",
      "text",
    ])
  })
})
