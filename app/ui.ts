const CONTROL =
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13px] font-medium whitespace-nowrap outline-none transition-[color,background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"

const VARIANTS = {
  outline: `${CONTROL} border bg-background hover:bg-accent hover:text-accent-foreground active:bg-accent/70 dark:border-input dark:bg-input/30 dark:hover:bg-input/50`,
  ghost: `${CONTROL} text-muted-foreground hover:bg-accent hover:text-accent-foreground active:bg-accent/70`,
  primary: `${CONTROL} bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80 data-[variant=destructive]:bg-destructive data-[variant=destructive]:text-white data-[variant=destructive]:hover:bg-destructive/90 data-[variant=destructive]:focus-visible:ring-destructive/30`,
}

const ICON_CONTROL =
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-accent/70 disabled:pointer-events-none disabled:opacity-50"

/** A square button in a row or a tab: 24 px, its icon 14 px. */
export const ICON_BUTTON = `${ICON_CONTROL} size-6 [&_svg]:size-3.5`

/** A square button in a bar or a header: 28 px, its icon 16 px. */
export const BAR_ICON_BUTTON = `${ICON_CONTROL} size-7 [&_svg]:size-4`

export const INPUT =
  "h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-[13px] outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-input/30"

interface ButtonOptions {
  /** Attributes written as they are, such as `data-share disabled`. */
  attrs?: string
  variant?: keyof typeof VARIANTS
  /** Classes after the variant's. */
  className?: string
  type?: "button" | "submit"
  /** The `<button>` alone, for a part that wraps it itself (a trigger, a close). */
  bare?: boolean
  /** 28 px high, for a bar; 32 px otherwise. */
  small?: boolean
}

const isDisabled = (attrs: string) => /(?:^|\s)disabled(?:\s|$)/.test(attrs)

/** A `hamur-button` around a `<button>`; `content` is markup. A `disabled` in `attrs` disables both. */
export function button(
  content: string,
  { attrs = "", variant = "outline", className = "", type = "button", bare = false, small = false }: ButtonOptions = {},
): string {
  const size = small ? "h-7 px-2.5" : "h-8 px-3"
  const native = `<button type="${type}" ${attrs} class="${VARIANTS[variant]} ${size} ${className}">${content}</button>`
  return bare ? native : `<hamur-button${isDisabled(attrs) ? " disabled" : ""}>${native}</hamur-button>`
}

/** A square button that shows only `icon`, named by `label` for screen readers and in its title; `bar` sizes it for a bar. */
export function iconButton(
  label: string,
  icon: string,
  { attrs = "", bar = false }: { attrs?: string; bar?: boolean } = {},
): string {
  return `<hamur-button${isDisabled(attrs) ? " disabled" : ""}><button type="button" ${attrs} aria-label="${label}" title="${label}" class="${bar ? BAR_ICON_BUTTON : ICON_BUTTON}">${icon}</button></hamur-button>`
}

/** A `hamur-input` around an `<input>`. */
export function input(attrs: string, className = ""): string {
  return `<hamur-input class="contents"><input ${attrs} class="${INPUT} ${className}"></hamur-input>`
}

/** The 36 px header of a part inside a panel (Files, Output): its title, then `actions` at the right. */
export function partHeader(title: string, actions = ""): string {
  return `<div class="flex h-9 shrink-0 items-center gap-0.5 border-b pr-1.5 pl-3"><h2 class="mr-auto truncate text-[13px] font-medium">${title}</h2>${actions}</div>`
}

export const SEPARATOR =
  "relative z-10 shrink-0 bg-border outline-none transition-colors after:absolute hover:bg-ring focus-visible:bg-ring data-dragging:bg-ring data-[orientation=horizontal]:h-px data-[orientation=horizontal]:cursor-row-resize data-[orientation=horizontal]:after:inset-x-0 data-[orientation=horizontal]:after:-inset-y-1 data-[orientation=vertical]:w-px data-[orientation=vertical]:cursor-col-resize data-[orientation=vertical]:after:inset-y-0 data-[orientation=vertical]:after:-inset-x-1"
