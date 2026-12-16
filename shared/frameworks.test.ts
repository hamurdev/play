import { expect, test } from "bun:test"
import { FRAMEWORKS, frameworkOf } from "./frameworks.ts"

test("no ?framework= is the default framework", () => {
  expect(frameworkOf(null)).toEqual({ framework: FRAMEWORKS[0] })
})

test("a framework the playground has is that framework", () => {
  for (const framework of FRAMEWORKS) expect(frameworkOf(framework)).toEqual({ framework })
})

test("an unknown framework is the default, with the note of the status line", () => {
  expect(frameworkOf("nope")).toEqual({
    framework: "html",
    note: `Unknown framework "nope"; the playground has ${FRAMEWORKS.join(", ")}.`,
  })
})
