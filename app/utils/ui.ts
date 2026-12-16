const CONTROL =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap outline-none transition-[color,background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"

export const BUTTON = `${CONTROL} border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground focus-visible:border-ring dark:border-input dark:bg-input/30 dark:hover:bg-input/50`

export const BUTTON_PRIMARY = `${CONTROL} bg-primary text-primary-foreground shadow-xs hover:bg-primary/90`

export const BUTTON_DESTRUCTIVE = `${CONTROL} bg-destructive text-white shadow-xs hover:bg-destructive/90 focus-visible:ring-destructive/30`

export const ICON_BUTTON =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5"

export const INPUT =
  "h-8 w-full min-w-0 rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"

export const SEPARATOR =
  "relative z-10 shrink-0 bg-border outline-none transition-colors after:absolute hover:bg-ring focus-visible:bg-ring data-dragging:bg-ring data-[orientation=horizontal]:h-px data-[orientation=horizontal]:cursor-row-resize data-[orientation=horizontal]:after:inset-x-0 data-[orientation=horizontal]:after:-inset-y-1 data-[orientation=vertical]:w-px data-[orientation=vertical]:cursor-col-resize data-[orientation=vertical]:after:inset-y-0 data-[orientation=vertical]:after:-inset-x-1"
