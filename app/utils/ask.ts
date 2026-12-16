import { BUTTON_DESTRUCTIVE, BUTTON_PRIMARY } from "./ui.ts"

export interface Question {
  title: string
  description: string
  action: string
  destructive?: boolean
}

type AlertDialog = HTMLElement & { open?: boolean }

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** Opens the page's one `hamur-alert-dialog` with `question`; true for the action, false for Cancel, Escape or a click outside. */
export function ask(
  dialog: AlertDialog,
  { title, description, action, destructive = false }: Question,
): Promise<boolean> {
  const document = dialog.ownerDocument
  return new Promise((resolve) => {
    let answer = false
    let closed = false
    let button: HTMLButtonElement | null = null
    const chose = () => {
      answer = true
    }
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ value: boolean }>).detail.value) return
      closed = true
      button?.removeEventListener("click", chose)
      dialog.removeEventListener("openchange", changed)
      resolve(answer)
    }
    const fill = async () => {
      // A closed dialog keeps its portal's children out of the document; they come back, in the body, once it opens.
      let found = document.querySelector<HTMLButtonElement>("[data-ask-action]")
      while (!closed && !found) {
        await frame()
        found = document.querySelector<HTMLButtonElement>("[data-ask-action]")
      }
      if (closed || !found) return
      button = found
      document.querySelector("hamur-alert-dialog-title")!.textContent = title
      document.querySelector("hamur-alert-dialog-description")!.textContent = description
      button.textContent = action
      button.className = destructive ? BUTTON_DESTRUCTIVE : BUTTON_PRIMARY
      button.addEventListener("click", chose)
    }
    dialog.addEventListener("openchange", changed)
    dialog.open = true
    void fill()
  })
}
