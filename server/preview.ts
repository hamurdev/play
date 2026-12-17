import type { Stage } from "hamur/pipeline"
import { useStorage } from "hamur/server"
import { PREVIEW_HOST } from "../shared/preview.ts"

const PREVIEW_HOST_TEST = new RegExp(`^(?:${PREVIEW_HOST})$`)

/** A preview origin is embedded by the page, which is isolated with `require-corp`, and its worker claims the whole origin. */
export const PREVIEW_HEADERS: Record<string, string> = {
  "cross-origin-embedder-policy": "credentialless",
  "cross-origin-resource-policy": "cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "service-worker-allowed": "/",
  "x-robots-tag": "noindex",
}

export const isPreviewHost = (hostname: string): boolean => PREVIEW_HOST_TEST.test(hostname)

/** The script the runtime's DevTools bootstrap loads first; the page uses the bootstrap's navigation report, not DevTools, so it is empty. */
export const DEVTOOLS_SCRIPT = "/vv-devtools/chobitsu.js"

/** Answers the preview origins: the runtime's service worker, the bridge page, an empty DevTools script and, for any other path, the boot page of `server/assets/`. */
export const previewOrigins: Stage = async (request, _ctx, next) => {
  const { hostname, pathname } = new URL(request.url)
  if (!isPreviewHost(hostname)) return next()
  if (pathname === "/sw.js") return isolated(await next())
  if (pathname === DEVTOOLS_SCRIPT)
    return isolated(new Response("", { headers: { "content-type": "text/javascript; charset=utf-8" } }))
  const name =
    pathname === "/__vv-bridge.html" || pathname === "/__vv-bridge" ? "preview-bridge.html" : "preview-boot.html"
  const page = await useStorage("assets:server").getItemRaw(name)
  if (!page) throw new Error(`server/assets/${name} is not in the server's assets`)
  return isolated(
    new Response(new TextDecoder().decode(page), {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
    }),
  )
}

function isolated(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(PREVIEW_HEADERS)) headers.set(name, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
