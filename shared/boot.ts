export const BOOT_STEPS = ["boot", "files", "deps", "dev", "ready"] as const

export type BootStep = (typeof BOOT_STEPS)[number]

export const STEP_LABELS: Record<BootStep, string> = {
  boot: "Runtime",
  files: "Files",
  deps: "Packages",
  dev: "hamur dev",
  ready: "Ready",
}

export const DEV_PORT = 3000

export const READY_TIMEOUT_MS = 60_000

export const PREVIEW_LOAD_TIMEOUT_MS = 30_000

/** A failure the status line shows in place of the step it stopped. */
export class BootError extends Error {
  override name = "BootError"
}

/** The texts the status line shows in place of a boot step that failed. */
export const bootError = {
  notIsolated: () => "This browser does not isolate the page, so the playground cannot run here.",
  runtime: (code: string, message: string) => `The runtime did not start: ${code}: ${message}`,
  noPreviewOrigin: (domain: string) =>
    `The runtime gave the preview no origin of its own for "${domain}", so the app cannot run here.`,
  download: (framework: string, status: number) =>
    `The packages of ${framework} did not download (${status}); reload to try again.`,
  install: (code: number) => `bun install failed with exit code ${code}; its output is below.`,
  devExited: (code: number) => `hamur dev stopped with exit code ${code}; its output is below.`,
  devTimeout: () =>
    `hamur dev did not answer on port ${DEV_PORT} within ${READY_TIMEOUT_MS / 1000} s; its output is below.`,
  previewTimeout: () => `The preview did not load within ${PREVIEW_LOAD_TIMEOUT_MS / 1000} s; Retry loads it again.`,
  noApp: () => 'This workspace has no app: no member has a hamur.config file and a "dev" script that runs hamur dev.',
  noHamur: (app: string) => {
    const name = app || "the project"
    return `hamur is not installed for ${name}: no node_modules/hamur from ${name} up to the project's root.`
  },
}

export const unknownFramework = (name: string, frameworks: readonly string[]): string =>
  `Unknown framework "${name}"; the playground has ${frameworks.join(", ")}.`

export const otherVersion = (made: string, running: string): string => `Made on Hamur ${made}; this is ${running}.`

export const KEEP_CHANGES = "Your changes stay in this framework's draft."
