import { BUTTON_DESTRUCTIVE, BUTTON_PRIMARY } from "./ui.ts"

export interface Question {
  title: string
  description: string
  action: string
  destructive?: boolean
}

type AlertDialog = HTMLElement & { open?: boolean }

/** Opens the page's one `hamur-alert-dialog` with `question`; true for the action, false for Cancel, Escape or a click outside. */
export function ask(
  dialog: AlertDialog,
  { title, description, action, destructive = false }: Question,
): Promise<boolean> {
  // The dialog's portal has moved itself to the body, so its parts are found in the document.
  const document = dialog.ownerDocument
  document.querySelector("hamur-alert-dialog-title")!.textContent = title
  document.querySelector("hamur-alert-dialog-description")!.textContent = description
  const button = document.querySelector<HTMLButtonElement>("[data-ask-action]")!
  button.textContent = action
  button.className = destructive ? BUTTON_DESTRUCTIVE : BUTTON_PRIMARY
  return new Promise((resolve) => {
    let answer = false
    const chose = () => {
      answer = true
    }
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ value: boolean }>).detail.value) return
      button.removeEventListener("click", chose)
      dialog.removeEventListener("openchange", changed)
      resolve(answer)
    }
    button.addEventListener("click", chose)
    dialog.addEventListener("openchange", changed)
    dialog.open = true
  })
}
