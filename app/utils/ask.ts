import { createAlertDialogHandle } from "@hamur/ui-web/alert-dialog"
import { BUTTON_DESTRUCTIVE, BUTTON_PRIMARY } from "./ui.ts"

export interface Question {
  title: string
  description: string
  action: string
  destructive?: boolean
}

type OpenChange = CustomEvent<{ value: boolean; details: { reason: string; event?: Event } }>

/** Asks with the page's one `hamur-alert-dialog`, opened by its handle: true for the action, false for Cancel or Escape. */
export function createAsk(dialog: HTMLElement & { handle?: unknown }): (question: Question) => Promise<boolean> {
  const handle = createAlertDialogHandle()
  dialog.handle = handle
  // The portal is `keep-mounted`, so the parts are in the document, moved to the body, while the dialog is closed.
  const part = <T extends Element>(selector: string) => {
    const found = dialog.ownerDocument.querySelector<T>(selector)
    if (!found) throw new Error(`The confirm dialog has no ${selector}.`)
    return found
  }

  return ({ title, description, action, destructive = false }) => {
    const button = part<HTMLButtonElement>("[data-ask-action]")
    part("hamur-alert-dialog-title").textContent = title
    part("hamur-alert-dialog-description").textContent = description
    button.textContent = action
    button.className = destructive ? BUTTON_DESTRUCTIVE : BUTTON_PRIMARY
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
