import { createAlertDialogHandle } from "@hamur/ui-web/alert-dialog"

export interface Question {
  title: string
  description: string
  action: string
  destructive?: boolean
}

type OpenChange = CustomEvent<{ value: boolean; details: { reason: string; event?: Event } }>

/**
 * Asks with the island's one `hamur-alert-dialog`, opened by its handle: true for the action, false for Cancel or Escape.
 * Its portal is `keep-mounted` in the island's `[data-ask-layer]`, so its parts are found in the island while it is closed.
 */
export function createAsk(island: Element): (question: Question) => Promise<boolean> {
  const part = <T extends Element = HTMLElement>(selector: string) => {
    const found = island.querySelector<T>(selector)
    if (!found) throw new Error(`The confirm dialog has no ${selector}.`)
    return found
  }
  const dialog = part<HTMLElement & { handle?: unknown }>("[data-ask]")
  const title = part("[data-ask-title]")
  const description = part("[data-ask-description]")
  const button = part<HTMLButtonElement>("[data-ask-action]")
  const handle = createAlertDialogHandle()
  dialog.handle = handle

  return (question) => {
    title.textContent = question.title
    description.textContent = question.description
    button.textContent = question.action
    if (question.destructive) button.dataset.variant = "destructive"
    else delete button.dataset.variant
    return new Promise<boolean>((resolve) => {
      let chosen = false
      const choose = () => {
        chosen = true
      }
      const changed = (event: Event) => {
        const { value, details } = (event as OpenChange).detail
        if (value) return
        dialog.removeEventListener("openchange", changed)
        button.removeEventListener("click", choose)
        const target = details.event?.target
        resolve(details.reason === "close-press" && (chosen || (target instanceof Node && button.contains(target))))
      }
      button.addEventListener("click", choose)
      dialog.addEventListener("openchange", changed)
      handle.open(null)
    })
  }
}
