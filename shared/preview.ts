const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The `previewWildcardDomain` for a page served at `hostname` and `port` (`location.hostname`, `location.port`). */
export function previewDomain(hostname: string, port: string): string {
  const host = hostname.toLowerCase()
  if (LOOPBACK.has(host) || host.endsWith(".localhost")) return port ? `hamur.localhost:${port}` : "hamur.localhost"
  return host.startsWith("play.") ? host.slice("play.".length) : host
}

/** A preview origin's host, `<id>--<port>-play.<domain>`, as a regular expression source for the whole host. */
export const PREVIEW_HOST = "[a-z0-9]+--\\d+-play\\..+"

const PREVIEW_OF_PORT_3000 = /^[a-z0-9]+--3000-play\./

/** Whether the runtime gave port 3000 a preview origin of its own, and not the page's origin or a shared one. */
export function hasPreviewOrigin(previewUrl: string): boolean {
  try {
    return PREVIEW_OF_PORT_3000.test(new URL(previewUrl).host)
  } catch {
    return false
  }
}
