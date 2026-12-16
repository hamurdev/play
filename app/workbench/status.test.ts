import { describe, expect, test } from "bun:test"
import { BOOT_STEPS } from "../../shared/boot.ts"
import { badgeOf, livenessOf } from "./status.ts"
import type { PlayState, StepState } from "./store.ts"

const at = (states: Partial<Record<(typeof BOOT_STEPS)[number], StepState>>, dev: PlayState["dev"]) => ({
  boot: BOOT_STEPS.map((step) => ({ step, state: states[step] ?? ("waiting" as StepState) })),
  dev,
})

describe("the status badge", () => {
  test("starts with the boot and says Ready once hamur dev answers", () => {
    expect(badgeOf(at({ boot: "running" }, { kind: "starting" }))).toBe("starting")
    expect(badgeOf(at({ boot: "done", files: "done", deps: "done", dev: "running" }, { kind: "starting" }))).toBe(
      "starting",
    )
    expect(
      badgeOf(at({ boot: "done", files: "done", deps: "done", dev: "done" }, { kind: "ready", url: "http://x/" })),
    ).toBe("ready")
  })

  test("says Installing while the packages step runs, at the boot or for a reinstall", () => {
    expect(badgeOf(at({ boot: "done", files: "done", deps: "running" }, { kind: "starting" }))).toBe("installing")
    expect(badgeOf(at({ boot: "done", files: "done", deps: "running", dev: "waiting" }, { kind: "stopped" }))).toBe(
      "installing",
    )
  })

  test("says Stopped after hamur dev exits or a step fails", () => {
    expect(badgeOf(at({ dev: "failed" }, { kind: "exited", code: 1 }))).toBe("stopped")
    expect(badgeOf(at({ boot: "failed" }, { kind: "starting" }))).toBe("stopped")
  })
})

describe("the preview's status dot", () => {
  test("follows hamur dev", () => {
    expect(livenessOf(at({}, { kind: "starting" }))).toBe("starting")
    expect(livenessOf(at({}, { kind: "ready", url: "http://x/" }))).toBe("ready")
    expect(livenessOf(at({}, { kind: "exited", code: 1 }))).toBe("stopped")
    expect(livenessOf(at({}, { kind: "stopped" }))).toBe("starting")
  })
})
