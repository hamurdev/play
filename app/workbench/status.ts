import type { PlayState } from "./store.ts"

export type Badge = "starting" | "installing" | "ready" | "stopped"

/** The status badge of Code's bar, by what it shows. */
export const BADGES: Record<Badge, string> = {
  starting: "Starting…",
  installing: "Installing…",
  ready: "Ready",
  stopped: "Stopped",
}

export type Liveness = "starting" | "ready" | "stopped"

/** The `sr-only` label of the preview's status dot. */
export const LIVENESS_LABELS: Record<Liveness, string> = {
  starting: "Preview starting",
  ready: "Preview ready",
  stopped: "hamur dev stopped",
}

type Status = Pick<PlayState, "boot" | "dev">

const stateOf = ({ boot }: Status, step: PlayState["boot"][number]["step"]) =>
  boot.find((item) => item.step === step)?.state

/** What Code's bar says: an install runs, `hamur dev` is up, it stopped or a step failed, or it is on its way. */
export function badgeOf(status: Status): Badge {
  if (status.dev.kind === "exited" || status.boot.some((item) => item.state === "failed")) return "stopped"
  if (stateOf(status, "deps") === "running") return "installing"
  if (status.dev.kind === "ready") return "ready"
  return "starting"
}

/** The preview's status dot: `hamur dev` answers, it exited, or neither yet. */
export function livenessOf({ dev }: Status): Liveness {
  if (dev.kind === "ready") return "ready"
  if (dev.kind === "exited") return "stopped"
  return "starting"
}
