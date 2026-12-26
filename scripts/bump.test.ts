import { describe, expect, test } from "bun:test"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { bump, type BumpHost, type Run } from "./bump.ts"

const PACKAGE = JSON.stringify(
  {
    name: "hamur-play",
    dependencies: {
      "@hamur/adapter-html": "0.2.0",
      "@hamur/icon": "0.2.0",
      "@hamur/seo": "0.2.0",
      "@vivari/core": "1.14.0",
      hamur: "0.2.0",
    },
    devDependencies: { "@hamur/fonts": "0.2.0", "@hamur/tailwind": "0.2.0", tailwindcss: "4.3.5" },
  },
  null,
  2,
)

/** A stand-in for npm, git, gh and bun: each command gets the answer `answers` gives it, and every call is kept. */
function standIn(answers: (command: string) => Run = () => ({ code: 0, stdout: "" })) {
  const calls: string[] = []
  const out: string[] = []
  const err: string[] = []
  let written: string | undefined
  const host: BumpHost = {
    run: async (command) => {
      calls.push(command.join(" "))
      return answers(command.join(" "))
    },
    readPackage: async () => PACKAGE,
    writePackage: async (text) => {
      written = text
    },
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  }
  return { host, calls, out, err, written: () => written }
}

const npm =
  (latest: string, adapter: Run = { code: 0, stdout: `${latest}\n` }, tailwind: Run = adapter, icon: Run = adapter) =>
  (command: string): Run =>
    command === "npm view hamur dist-tags.latest"
      ? { code: 0, stdout: `${latest}\n` }
      : command.startsWith("gh pr list")
        ? { code: 0, stdout: "[]" }
        : command.startsWith("npm view @hamur/adapter-")
          ? adapter
          : command.startsWith("npm view @hamur/tailwind@")
            ? tailwind
            : command.startsWith("npm view @hamur/icon@")
              ? icon
              : /^npm view @hamur\/(?:seo|fonts)@/.test(command)
                ? { code: 0, stdout: `${latest}\n` }
                : { code: 0, stdout: "" }

describe("bump", () => {
  test("1. the pinned release is the latest: nothing to do", async () => {
    const { host, calls, out } = standIn(npm("0.2.0"))
    expect(await bump(host)).toBe(0)
    expect(out).toEqual(["hamur 0.2.0 is the latest release; nothing to do"])
    expect(calls).toEqual(["npm view hamur dist-tags.latest"])
  })

  const earlier = (pulls: string, pushed: string, runs = "[]") =>
    standIn((command) =>
      command.startsWith("gh pr list")
        ? { code: 0, stdout: pulls }
        : command === "git ls-remote --heads origin chore/hamur-0.3.0"
          ? { code: 0, stdout: pushed }
          : command.startsWith("gh run list")
            ? { code: 0, stdout: runs }
            : npm("0.3.0")(command),
    )
  const HEAD = "abc123\trefs/heads/chore/hamur-0.3.0\n"
  const OPEN = '[{"state":"OPEN","isCrossRepository":false}]'
  const made = (calls: string[]) =>
    calls.filter((call) => /^(?:bun|git (?!ls-remote)|gh pr create|gh workflow run)/.test(call))

  test("2. the branch, the pull request and the check of the latest release are there: nothing to do", async () => {
    const { host, calls, out } = earlier(OPEN, HEAD, '[{"databaseId":1}]')
    expect(await bump(host)).toBe(0)
    expect(out).toEqual(["chore/hamur-0.3.0 is already open; nothing to do"])
    expect(calls).toContain("gh run list --workflow check.yml --commit abc123 --json databaseId")
    expect(made(calls)).toEqual([])
  })

  test("2. a pushed branch with no pull request gets one, then its check", async () => {
    for (const pulls of ["[]", '[{"state":"CLOSED","isCrossRepository":true}]']) {
      const { host, calls } = earlier(pulls, HEAD)
      expect(await bump(host)).toBe(0)
      expect(made(calls).map((call) => call.split(" --title ")[0])).toEqual([
        "gh pr create --base main --head chore/hamur-0.3.0",
        "gh workflow run check.yml --ref chore/hamur-0.3.0",
      ])
    }
  })

  test("2. an open pull request with no check on its commit gets one", async () => {
    const { host, calls } = earlier(OPEN, HEAD)
    expect(await bump(host)).toBe(0)
    expect(made(calls)).toEqual(["gh workflow run check.yml --ref chore/hamur-0.3.0"])
  })

  test("2. a closed pull request stays closed, with or without its branch", async () => {
    for (const pushed of [HEAD, ""]) {
      const { host, calls, out } = earlier('[{"state":"CLOSED","isCrossRepository":false}]', pushed)
      expect(await bump(host)).toBe(0)
      expect(out).toEqual(["the pull request of chore/hamur-0.3.0 was closed or merged; nothing to do"])
      expect(made(calls)).toEqual([])
    }
  })

  test("3. the adapter of the latest release is not on npm", async () => {
    for (const adapter of [
      { code: 0, stdout: "" },
      { code: 1, stdout: "npm error code E404" },
    ]) {
      const { host, err, written } = standIn(npm("0.3.0", adapter))
      expect(await bump(host)).toBe(1)
      expect(err).toEqual(["@hamur/adapter-html 0.3.0 is not on npm; hamur and its adapters release together"])
      expect(written()).toBeUndefined()
    }
  })

  test("3. the adapter of a base project of the latest release is not on npm", async () => {
    const { host, calls, err, written } = standIn((command) =>
      command.startsWith("npm view @hamur/adapter-vue@")
        ? { code: 1, stdout: "npm error code E404" }
        : npm("0.3.0")(command),
    )
    expect(await bump(host)).toBe(1)
    expect(err).toEqual(["@hamur/adapter-vue 0.3.0 is not on npm; hamur and its adapters release together"])
    expect(written()).toBeUndefined()
    expect(calls).toContain("npm view @hamur/adapter-react@0.3.0 version")
  })

  test("3. the Tailwind module of the latest release is not on npm", async () => {
    for (const tailwind of [
      { code: 0, stdout: "" },
      { code: 1, stdout: "npm error code E404" },
    ]) {
      const { host, calls, err, written } = standIn(npm("0.3.0", { code: 0, stdout: "0.3.0\n" }, tailwind))
      expect(await bump(host)).toBe(1)
      expect(err).toEqual(["@hamur/tailwind 0.3.0 is not on npm; hamur and its modules release together"])
      expect(written()).toBeUndefined()
      expect(calls).toContain("npm view @hamur/tailwind@0.3.0 version")
    }
  })

  test("3. the icon module of the latest release is not on npm", async () => {
    for (const icon of [
      { code: 0, stdout: "" },
      { code: 1, stdout: "npm error code E404" },
    ]) {
      const released = { code: 0, stdout: "0.3.0\n" }
      const { host, calls, err, written } = standIn(npm("0.3.0", released, released, icon))
      expect(await bump(host)).toBe(1)
      expect(err).toEqual(["@hamur/icon 0.3.0 is not on npm; hamur and its modules release together"])
      expect(written()).toBeUndefined()
      expect(calls).toContain("npm view @hamur/icon@0.3.0 version")
    }
  })

  test("4. hamur, its adapter and its modules move to the release, the lockfile follows, and a pull request opens", async () => {
    const { host, calls, written } = standIn(npm("0.3.0"))
    expect(await bump(host)).toBe(0)
    const pkg = JSON.parse(written()!)
    expect(pkg.dependencies).toEqual({
      "@hamur/adapter-html": "0.3.0",
      "@hamur/icon": "0.3.0",
      "@hamur/seo": "0.3.0",
      "@vivari/core": "1.14.0",
      hamur: "0.3.0",
    })
    expect(pkg.devDependencies).toEqual({
      "@hamur/fonts": "0.3.0",
      "@hamur/tailwind": "0.3.0",
      tailwindcss: "4.3.5",
    })
    for (const framework of FRAMEWORKS) expect(calls).toContain(`npm view @hamur/adapter-${framework}@0.3.0 version`)
    expect(calls.slice(calls.indexOf("bun install"))).toEqual([
      "bun install",
      "git switch --create chore/hamur-0.3.0",
      "git add package.json bun.lock",
      "git commit --message chore: run hamur 0.3.0",
      "git push origin chore/hamur-0.3.0",
      "gh pr create --base main --head chore/hamur-0.3.0 --title chore: run hamur 0.3.0 --body Runs the playground on hamur 0.3.0: https://github.com/productdevbook/hamur/releases/tag/v0.3.0",
      "gh workflow run check.yml --ref chore/hamur-0.3.0",
    ])
  })

  test("5. the check runs on the branch, since a pull request opened by the workflow's token starts none", async () => {
    const { host, calls } = standIn(npm("0.3.0"))
    await bump(host)
    expect(calls.at(-1)).toBe("gh workflow run check.yml --ref chore/hamur-0.3.0")
  })

  test("a release that does not install names its release notes and opens nothing", async () => {
    const postinstall =
      'error: defineConfig takes a function: defineConfig(() => ({ … }))\nerror: postinstall script from "hamur-play" exited with 1'
    const { host, calls, err } = standIn((command) =>
      command === "bun install" ? { code: 1, stdout: postinstall } : npm("0.3.0")(command),
    )
    expect(await bump(host)).toBe(1)
    expect(err).toEqual([
      `hamur 0.3.0 does not install in the playground (bun install exited with 1); apply the breaking changes of its release notes by hand on chore/hamur-0.3.0: https://github.com/productdevbook/hamur/releases/tag/v0.3.0\n${postinstall}`,
    ])
    expect(calls.at(-1)).toBe("bun install")
  })

  test("a step that fails stops the run with its output", async () => {
    const { host, calls } = standIn((command) =>
      command.startsWith("git push") ? { code: 128, stdout: "permission denied" } : npm("0.3.0")(command),
    )
    await expect(bump(host)).rejects.toThrow("git push origin chore/hamur-0.3.0 exited with 128\npermission denied")
    expect(calls.some((call) => call.startsWith("gh pr create") || call.startsWith("gh workflow"))).toBe(false)
  })
})
