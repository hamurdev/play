import { describe, expect, test } from "bun:test"
import { RuntimeQueue } from "./queue.ts"

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe("the runtime queue", () => {
  test("runs tasks one at a time in call order, and goes on past a failed one", async () => {
    const queue = new RuntimeQueue(async () => {})
    const log: string[] = []
    const held = gate()
    const first = queue.run(async () => {
      log.push("first starts")
      await held.opened
      log.push("first ends")
      return 1
    })
    const second = queue.run(async () => {
      log.push("second")
      throw new Error("second failed")
    })
    const third = queue.run(async () => {
      log.push("third")
      return 3
    })
    await Bun.sleep(0)
    expect(log).toEqual(["first starts"])
    held.open()
    expect(await first).toBe(1)
    await expect(second).rejects.toThrow("second failed")
    expect(await third).toBe(3)
    expect(log).toEqual(["first starts", "first ends", "second", "third"])
  })

  test("three reinstalls asked while one is queued run one install, after what was queued between them", async () => {
    const log: string[] = []
    const queue = new RuntimeQueue(async () => {
      log.push("install")
    })
    const held = gate()
    const write = queue.run(async () => {
      await held.opened
      log.push("write package.json")
    })
    const first = queue.reinstall()
    const again = queue.run(async () => {
      log.push("write package.json again")
    })
    const second = queue.reinstall()
    const third = queue.reinstall()
    expect(second).toBe(first)
    expect(third).toBe(first)
    held.open()
    await Promise.all([write, again, first])
    expect(log).toEqual(["write package.json", "write package.json again", "install"])
  })

  test("a reinstall asked once the install started is another install", async () => {
    const held = gate()
    let installs = 0
    const queue = new RuntimeQueue(async () => {
      installs++
      if (installs === 1) await held.opened
    })
    const first = queue.reinstall()
    await Bun.sleep(0)
    expect(installs).toBe(1)
    const second = queue.reinstall()
    expect(second).not.toBe(first)
    held.open()
    await Promise.all([first, second])
    expect(installs).toBe(2)
  })

  test("a failed install rejects every ask it answered, and the queue goes on", async () => {
    const queue = new RuntimeQueue(async () => {
      throw new Error("bun install failed with exit code 1")
    })
    const held = gate()
    const write = queue.run(() => held.opened)
    const failures = [queue.reinstall(), queue.reinstall()].map((ask) =>
      ask.then(
        () => "resolved",
        (error: Error) => error.message,
      ),
    )
    held.open()
    await write
    expect(await Promise.all(failures)).toEqual([
      "bun install failed with exit code 1",
      "bun install failed with exit code 1",
    ])
    expect(await queue.run(async () => "next")).toBe("next")
  })
})
