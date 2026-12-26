import { join } from "node:path"
import { FRAMEWORKS } from "../shared/frameworks.ts"

export interface Run {
  code: number
  stdout: string
}

/** What `bump` does outside itself; `run` is a command and its arguments, as `npm`, `git`, `gh` and `bun` take them. */
export interface BumpHost {
  run(command: string[]): Promise<Run>
  readPackage(): Promise<string>
  writePackage(text: string): Promise<void>
  log(line: string): void
  error(line: string): void
}

/** What releases with `hamur`, at its version, and where `package.json` lists it. */
const WITH_HAMUR = [
  { name: "@hamur/adapter-html", field: "dependencies", kind: "adapters" },
  { name: "@hamur/tailwind", field: "devDependencies", kind: "modules" },
  { name: "@hamur/icon", field: "dependencies", kind: "modules" },
  { name: "@hamur/seo", field: "dependencies", kind: "modules" },
  { name: "@hamur/fonts", field: "devDependencies", kind: "modules" },
] as const

/** What `bump` requires on npm at the new release: each base project's adapter, then what `package.json` lists. */
const RELEASED = [
  ...FRAMEWORKS.map((framework) => ({ name: `@hamur/adapter-${framework}`, kind: "adapters" })),
  ...WITH_HAMUR.filter(({ name }) => !FRAMEWORKS.some((framework) => name === `@hamur/adapter-${framework}`)),
]

/** Opens the pull request that moves the playground to npm's latest `hamur`, or finishes one an earlier run left; resolves the exit code. */
export async function bump(host: BumpHost): Promise<number> {
  const must = async (command: string[]): Promise<string> => {
    const result = await host.run(command)
    if (result.code !== 0) throw new Error(`${command.join(" ")} exited with ${result.code}\n${result.stdout}`)
    return result.stdout
  }
  const latest = (await must(["npm", "view", "hamur", "dist-tags.latest"])).trim()
  const text = await host.readPackage()
  const pkg = JSON.parse(text) as { dependencies: Record<string, string>; devDependencies: Record<string, string> }
  const pinned = pkg.dependencies.hamur
  if (pinned === latest) {
    host.log(`hamur ${pinned} is the latest release; nothing to do`)
    return 0
  }
  const branch = `chore/hamur-${latest}`
  const pulls = (
    JSON.parse(
      await must(["gh", "pr", "list", "--head", branch, "--state", "all", "--json", "state,isCrossRepository"]),
    ) as {
      state: string
      isCrossRepository: boolean
    }[]
  ).filter((pull) => !pull.isCrossRepository)
  const open = pulls.some((pull) => pull.state === "OPEN")
  if (pulls.length && !open) {
    host.log(`the pull request of ${branch} was closed or merged; nothing to do`)
    return 0
  }
  const pushed = (await must(["git", "ls-remote", "--heads", "origin", branch])).split("\t")[0]!.trim()
  const notes = `https://github.com/productdevbook/hamur/releases/tag/v${latest}`
  if (!pushed) {
    for (const { name, kind } of RELEASED) {
      const released = await host.run(["npm", "view", `${name}@${latest}`, "version"])
      if (released.code !== 0 || !released.stdout.trim()) {
        host.error(`${name} ${latest} is not on npm; hamur and its ${kind} release together`)
        return 1
      }
    }
    pkg.dependencies.hamur = latest
    for (const { name, field } of WITH_HAMUR) pkg[field][name] = latest
    await host.writePackage(`${JSON.stringify(pkg, null, 2)}\n`)
    const install = await host.run(["bun", "install"])
    if (install.code !== 0) {
      host.error(
        `hamur ${latest} does not install in the playground (bun install exited with ${install.code}); apply the breaking changes of its release notes by hand on ${branch}: ${notes}\n${install.stdout}`,
      )
      return 1
    }
    await must(["git", "switch", "--create", branch])
    await must(["git", "add", "package.json", "bun.lock"])
    await must(["git", "commit", "--message", `chore: run hamur ${latest}`])
    await must(["git", "push", "origin", branch])
  }
  if (!open)
    await must([
      "gh",
      "pr",
      "create",
      "--base",
      "main",
      "--head",
      branch,
      "--title",
      `chore: run hamur ${latest}`,
      "--body",
      `Runs the playground on hamur ${latest}: ${notes}`,
    ])
  // A branch of an earlier run may have its check already; one pushed just now cannot.
  if (pushed) {
    const runs = await must([
      "gh",
      "run",
      "list",
      "--workflow",
      "check.yml",
      "--commit",
      pushed,
      "--json",
      "databaseId",
    ])
    if ((JSON.parse(runs) as unknown[]).length) {
      if (open) host.log(`${branch} is already open; nothing to do`)
      return 0
    }
  }
  await must(["gh", "workflow", "run", "check.yml", "--ref", branch])
  return 0
}

if (import.meta.main) {
  const path = join(import.meta.dir, "..", "package.json")
  process.exitCode = await bump({
    async run(command) {
      const child = Bun.spawn(command, { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" })
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      return { code, stdout: code === 0 ? stdout : stdout + stderr }
    },
    readPackage: () => Bun.file(path).text(),
    writePackage: async (text) => {
      await Bun.write(path, text)
    },
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  })
}
