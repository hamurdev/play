import { expect, test } from "bun:test"
import { bootError, otherVersion, unknownFramework } from "./boot.ts"

test("the boot errors read as the status line shows them", () => {
  expect([
    bootError.notIsolated(),
    bootError.runtime("ERR_BOOT_TIMEOUT", "the kernel did not report ready"),
    bootError.noPreviewOrigin("hamur.localhost:3000"),
    bootError.download("html", 404),
    bootError.install(1),
    bootError.devExited(1),
    bootError.devTimeout(),
    bootError.previewTimeout(),
  ]).toEqual([
    "This browser does not isolate the page, so the playground cannot run here.",
    "The runtime did not start: ERR_BOOT_TIMEOUT: the kernel did not report ready",
    'The runtime gave the preview no origin of its own for "hamur.localhost:3000", so the app cannot run here.',
    "The packages of html did not download (404); reload to try again.",
    "bun install failed with exit code 1; its output is below.",
    "hamur dev stopped with exit code 1; its output is below.",
    "hamur dev did not answer on port 3000 within 60 s; its output is below.",
    "The preview did not load within 30 s; Retry loads it again.",
  ])
})

test("an unknown framework names the ones there are", () => {
  expect(unknownFramework("reakt", ["html"])).toBe('Unknown framework "reakt"; the playground has html.')
  expect(unknownFramework("x", ["html", "react"])).toBe('Unknown framework "x"; the playground has html, react.')
})

test("a link of another release names both", () => {
  expect(otherVersion("0.1.0", "0.2.0")).toBe("Made on Hamur 0.1.0; this is 0.2.0.")
})
