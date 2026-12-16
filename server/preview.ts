import type { Stage } from "hamur/pipeline"
import { PREVIEW_HOST } from "../shared/preview.ts"
import { BOOT_PAGE, BRIDGE_PAGE } from "./preview-pages.ts"

const PREVIEW_HOST_TEST = new RegExp(`^(?:${PREVIEW_HOST})$`)

/** A preview origin is embedded by the page, which is isolated with `require-corp`, and its worker claims the whole origin. */
export const PREVIEW_HEADERS: Record<string, string> = {
  "cross-origin-embedder-policy": "credentialless",
  "cross-origin-resource-policy": "cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "service-worker-allowed": "/",
}

export const isPreviewHost = (hostname: string): boolean => PREVIEW_HOST_TEST.test(hostname)

/** Answers the preview origins: the runtime's service worker, its bridge page and, for any other path, the boot page. */
export const previewOrigins: Stage = async (request, _ctx, next) => {
  const { hostname, pathname } = new URL(request.url)
  if (!isPreviewHost(hostname)) return next()
  if (pathname === "/sw.js") return isolated(await next())
  const page = pathname === "/__vv-bridge.html" || pathname === "/__vv-bridge" ? BRIDGE_PAGE : BOOT_PAGE
  return isolated(
    new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } }),
  )
}

function isolated(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(PREVIEW_HEADERS)) headers.set(name, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
