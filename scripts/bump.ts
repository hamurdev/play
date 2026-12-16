import { join } from "node:path"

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

const PACKAGES = ["hamur", "@hamur/adapter-html"] as const
const MODULES = ["@hamur/tailwind"] as const

/** Opens the pull request that moves the playground to npm's latest `hamur`; resolves the exit code. */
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
  if ((await must(["git", "ls-remote", "--heads", "origin", branch])).trim()) {
    host.log(`${branch} is already open; nothing to do`)
    return 0
  }
  const adapter = await host.run(["npm", "view", `@hamur/adapter-html@${latest}`, "version"])
  if (adapter.code !== 0 || !adapter.stdout.trim()) {
    host.error(`@hamur/adapter-html ${latest} is not on npm; hamur and its adapters release together`)
    return 1
  }
  const tailwind = await host.run(["npm", "view", `@hamur/tailwind@${latest}`, "version"])
  if (tailwind.code !== 0 || !tailwind.stdout.trim()) {
    host.error(`@hamur/tailwind ${latest} is not on npm; hamur and its modules release together`)
    return 1
  }
  for (const name of PACKAGES) pkg.dependencies[name] = latest
  for (const name of MODULES) pkg.devDependencies[name] = latest
  await host.writePackage(`${JSON.stringify(pkg, null, 2)}\n`)
  await must(["bun", "install"])
  await must(["git", "switch", "--create", branch])
  await must(["git", "add", "package.json", "bun.lock"])
  await must(["git", "commit", "--message", `chore: run hamur ${latest}`])
  await must(["git", "push", "origin", branch])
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
    `Runs the playground on hamur ${latest}: https://github.com/productdevbook/hamur/releases/tag/v${latest}`,
  ])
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
