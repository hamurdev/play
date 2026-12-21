import { describe, expect, test } from "bun:test"
import { Commands } from "./command.ts"
import { RuntimeQueue } from "./queue.ts"
import { StandIn } from "./stand-in.ts"

const PACKAGE = JSON.stringify({ dependencies: { hamur: "1.0.0" } })

function workbench() {
  const runtime = new StandIn({ "package.json": PACKAGE, "hamur.config.ts": "export default {}" })
  const lines: string[] = []
  const busy: boolean[] = []
  const restarts: boolean[] = []
  const commands = new Commands({
    queue: new RuntimeQueue(async () => {}),
    runtime: () => runtime,
    write: (text) => lines.push(text),
    signal: new AbortController().signal,
    busy: (running) => busy.push(running),
    restart: (install) => restarts.push(install),
  })
  const execs = () => runtime.calls.filter((call) => call.startsWith("exec ") || call === "kill")
  return { runtime, commands, lines, busy, restarts, execs }
}

/** A command that runs until it is killed; `started` resolves once it runs. */
function endless(runtime: StandIn): Promise<void> {
  return new Promise((started) => {
    runtime.script = () => {
      started()
      return new Promise<number>(() => {})
    }
  })
}

describe("the command line", () => {
  test("a command is shown in Output and runs, and one that changes no manifest restarts nothing", async () => {
    const { runtime, commands, lines, busy, restarts, execs } = workbench()
    runtime.script = async () => {
      runtime.put("app/pages/team.ts", "team")
      return 0
    }
    await commands.run("bunx hamur add page team")
    expect(lines).toEqual(["$ bunx hamur add page team\n"])
    expect(execs()).toEqual(["exec bunx hamur add page team"])
    expect(busy).toEqual([true, false])
    expect(restarts).toEqual([])
  })

  test("changed dependencies ask for an install, another change of a manifest for a restart", async () => {
    const { runtime, commands, restarts } = workbench()
    runtime.script = async () => {
      runtime.put("package.json", JSON.stringify({ dependencies: { hamur: "1.0.0", zod: "4.0.0" } }))
      return 0
    }
    await commands.run("bun add zod")
    runtime.script = async () => {
      runtime.put("hamur.config.ts", "export default { ssr: false }")
      return 1
    }
    await commands.run("edit the config")
    expect(restarts).toEqual([true, false])
  })

  test("one command runs at a time, and Ctrl+C stops it", async () => {
    const { runtime, commands, lines, busy, execs } = workbench()
    const started = endless(runtime)
    const first = commands.run("sleep 100")
    await started
    expect(commands.busy).toBe(true)
    await commands.run("echo two")
    let idle = false
    const waited = commands.idle().then(() => (idle = true))
    await Bun.sleep(1)
    expect(idle).toBe(false)
    commands.stop()
    await first
    await waited
    expect(execs()).toEqual(["exec sleep 100", "kill"])
    expect(lines).toEqual(["$ sleep 100\n", "^C\n"])
    expect(busy).toEqual([true, false])
    expect(commands.busy).toBe(false)
  })

  test("Ctrl+C before the command started runs nothing", async () => {
    const { commands, execs } = workbench()
    const running = commands.run("bun add zod")
    commands.stop()
    await running
    expect(execs()).toEqual([])
  })
})
