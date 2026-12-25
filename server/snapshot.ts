import type { Stage } from "hamur/pipeline"
import { readAsset } from "hamur/server"
import { isFramework } from "../shared/frameworks.ts"

/** Only snapshots too large for a single static file reach this stage. */
export const snapshot: Stage = async (request, _ctx, next) => {
  const path = new URL(request.url).pathname
  const name = /^\/deps\/([a-z]+)\.bin$/.exec(path)?.[1]
  if (!name || !isFramework(name) || (request.method !== "GET" && request.method !== "HEAD")) return next()
  return joinSnapshot(path, request.method, readAsset)
}

export async function joinSnapshot(path: string, method: string, read: typeof readAsset): Promise<Response> {
  const [first, last] = await Promise.all([read(path + ".0"), read(path + ".1")])
  const headers = { "content-type": "application/octet-stream" }
  if (!first.ok || !last.ok || !first.body || !last.body || method === "HEAD") {
    await Promise.all([first.body?.cancel(), last.body?.cancel()])
    return new Response(null, {
      status: !first.ok ? first.status : !last.ok ? last.status : method === "HEAD" ? 200 : 502,
      headers,
    })
  }
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const tail = last.body
  void first.body
    .pipeTo(writable, { preventClose: true })
    .then(
      () => tail.pipeTo(writable),
      () => tail.cancel(),
    )
    .catch(() => {})
  return new Response(readable, { headers })
}
