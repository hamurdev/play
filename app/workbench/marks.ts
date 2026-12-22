import { BootError } from "../../shared/boot.ts"
import type { Runtime, Write } from "./session.ts"

const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("timing")
/** `?timing`: the page, the runtime's workers and the installed `hamur` record when each step of a start happens. */
export const TIMING = asked !== null
/** `?timing=cache` gives the first client build the transform cache; `?timing=stored` looks up the snapshot's build before it. */
export const CLIENT_BUILD = asked || "today"
/** Where the runtime reads `CLIENT_BUILD`; `scripts/snapshot.ts` writes the same file. */
export const CLIENT_BUILD_FILE = "/home/user/play-client-build"

export interface Mark {
  label: string
  /** Epoch ms where it happened. */
  at: number
  /** The page, the runtime's kernel, one of its process workers, or `hamur`. */
  from: string
  detail?: string
}

const marks: Mark[] = []
if (TIMING) {
  new BroadcastChannel("play-marks").onmessage = ({ data }: MessageEvent<Mark>) => marks.push(data)
  Object.assign(globalThis, { playMarks: marks })
}

export function mark(label: string, detail?: string): void {
  if (TIMING) marks.push({ label, at: Date.now(), from: "page", detail })
}

/** Records each line of `hamur dev`'s output with the time it reached the page, and takes the time of a mark line from the line. */
export function markedOutput(write: Write): Write {
  let partial = ""
  return (chunk) => {
    write(chunk)
    const lines = (partial + chunk).split("\n")
    partial = lines.pop()!
    for (const line of lines) {
      const hamur = /\[timing\] (\S+) (\d+)$/.exec(line.trim())
      if (hamur) marks.push({ label: hamur[1]!, at: Number(hamur[2]), from: "hamur" })
      else mark("output", line.trim())
    }
  }
}

const HAMUR = "node_modules/hamur"
/** Where a mark goes in the installed `hamur`: before the anchor, or after it. */
const HAMUR_MARKS: [file: string, anchor: string, label: string, where: "before" | "after"][] = [
  ["bin/hamur.ts", 'import { bunRefusal } from "../src/shared/runtimes.ts"\n', "bin-start", "after"],
  ["bin/hamur.ts", '  const { run } = await import("../src/cli/index.ts")\n', "cli-loaded", "after"],
  ["src/dev/index.ts", "    const taken = await takeDevLock(initial.buildDir)\n", "supervisor-config-loaded", "before"],
  [
    "src/dev/index.ts",
    "          child = Bun.spawn([process.execPath, ...cpuProfArgs(options.cpuProf), `--config=${bunfig}`, RUNNER], {\n",
    "runner-spawn",
    "before",
  ],
  ["src/dev/runner.ts", "  const startedAt = Date.now()\n", "runner-imports-loaded", "after"],
  ["src/dev/runner.ts", "  let stale = false\n", "runner-context-created", "before"],
  ["src/dev/runner.ts", "  await pageStyles.refresh()\n", "runner-page-styles-start", "before"],
  ["src/dev/runner.ts", "  await pageStyles.refresh()\n", "runner-page-styles-done", "after"],
  ["src/dev/runner.ts", "  const shell = (await import(shellFile)).default\n", "runner-shell-imported", "after"],
  ["src/dev/runner.ts", "  let builtAt = Date.now()\n", "runner-server-build-start", "before"],
  ["src/dev/runner.ts", "    served(server.url)\n  }\n", "runner-serve-returned", "before"],
  ["src/dev/runner.ts", "  const parts: DevParts = ", "runner-watcher-armed", "before"],
  ["src/dev/runner.ts", "  printUrls(true)\n", "runner-local-printed", "after"],
  [
    "src/dev/ssr.ts",
    '        const output = await runBuild(ssrBuildConfig(hamur, outdir, first, assetUrl), "server", hamur)\n',
    "ssr-bundle-start",
    "before",
  ],
  [
    "src/dev/ssr.ts",
    '        const output = await runBuild(ssrBuildConfig(hamur, outdir, first, assetUrl), "server", hamur)\n',
    "ssr-bundle-done",
    "after",
  ],
  ["src/dev/ssr-process.ts", "const entry = process.argv[2]!\n", "ssr-process-start", "before"],
  ["src/dev/ssr-process.ts", "  await import(entry)\n", "ssr-entry-imported", "after"],
]

const markLine = (label: string) => `process.stderr.write("[timing] ${label} " + Date.now() + "\\n")\n`

/** Puts the marks into the project's installed `hamur`; an anchor its sources do not hold once fails the boot. */
export async function markHamur(runtime: Pick<Runtime, "read" | "write">): Promise<void> {
  const decoder = new TextDecoder()
  for (const file of new Set(HAMUR_MARKS.map(([file]) => file))) {
    let text = decoder.decode(await runtime.read(`${HAMUR}/${file}`))
    if (text.includes("[timing]")) continue
    for (const [path, anchor, label, where] of HAMUR_MARKS) {
      if (path !== file) continue
      if (text.split(anchor).length !== 2)
        throw new BootError(`timing: ${HAMUR}/${file} does not hold ${JSON.stringify(anchor)} once`)
      text = text.replace(anchor, () => (where === "before" ? markLine(label) + anchor : anchor + markLine(label)))
    }
    await runtime.write(`${HAMUR}/${file}`, text)
  }
}
