export type Action =
  "create" | "createFolder" | "rename" | "delete" | "open" | "save" | "share" | "reset" | "restart" | "run"

export const VERBS: Record<Action, string> = {
  create: "create",
  createFolder: "create the folder",
  rename: "rename",
  delete: "delete",
  open: "open",
  save: "save",
  share: "make a link of the project",
  reset: "reset the project",
  restart: "restart hamur dev",
  run: "run the command",
}

/** `<code>: <message>`: the error's `code` when it is a string (`EEXIST`, a `VivariError`'s), else its `name`. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `Error: ${String(error)}`
  const { code } = error as Error & { code?: unknown }
  return `${typeof code === "string" ? code : error.name}: ${error.message}`
}

export interface ActSinks {
  toast(toast: { title: string; description: string }): void
  write(text: string): void
}

export type Act = (action: Action, path: string | undefined, task: () => Promise<void>) => Promise<void>

/** `act` for one page: it runs a command and never rejects; a failure raises a toast and a line in Output. */
export function createAct({ toast, write }: ActSinks): Act {
  return async (action, path, task) => {
    try {
      await task()
    } catch (error) {
      const title = `Could not ${VERBS[action]}${path === undefined ? "" : ` ${path}`}`
      const description = describeError(error)
      toast({ title, description })
      write(`[play] ${title}: ${description}\n`)
    }
  }
}
