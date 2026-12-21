import type { Stage } from "hamur/pipeline"
import pkg from "../package.json"
import { FRAMEWORKS, isFramework } from "../shared/frameworks.ts"
import { encodeLink, isFileRecord, LINK_LIMITS, LINK_ORIGIN, LinkError } from "../shared/link.ts"

const MAX_BODY = 1024 * 1024
const CORS = { "access-control-allow-origin": "*" }
const SHAPE = "the body is { framework?, files, open?, preview? }"

const CONTRACT = {
  method: "POST",
  url: `${LINK_ORIGIN}/api/share`,
  version: pkg.dependencies.hamur,
  frameworks: FRAMEWORKS,
  body: {
    framework: "Optional. The base project the files change, one of frameworks; html when absent.",
    files:
      "Required. An object of each added or changed path to its text, and of each deleted base project file to null.",
    open: "Optional. An array of the paths to open in tabs, the first shown.",
    preview: 'Optional. The path the preview shows, starting with "/".',
  },
  limits: { ...LINK_LIMITS, body: MAX_BODY },
}

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS })
const refuse = (status: number, error: string) => answer({ error }, status)

/** Answers `/api/share`: the contract for `GET`, and for `POST` the share link of the files in the body. Nothing is stored. */
export const shareEndpoint: Stage = async (request, _ctx, next) => {
  if (new URL(request.url).pathname !== "/api/share") return next()
  switch (request.method) {
    case "GET":
    case "HEAD":
      return answer(CONTRACT)
    case "POST":
      return share(request)
    case "OPTIONS":
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS,
          "access-control-allow-methods": "GET, POST",
          "access-control-allow-headers": "content-type",
        },
      })
    default:
      return next()
  }
}

async function share(request: Request): Promise<Response> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()
  if (type !== "application/json") return refuse(415, "send application/json")
  const text = await readText(request)
  if (text === undefined) return refuse(413, "the body is over 1 MiB")

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return refuse(400, SHAPE)
  }
  if (!isObject(body) || !isObject(body.files)) return refuse(400, SHAPE)
  const { framework = "html", files, open, preview } = body
  if (typeof framework !== "string") return refuse(400, SHAPE)
  if (open !== undefined && !(Array.isArray(open) && open.every((path) => typeof path === "string")))
    return refuse(400, SHAPE)
  if (preview !== undefined && typeof preview !== "string") return refuse(400, SHAPE)
  if (!isFramework(framework)) return refuse(400, `framework: "${framework}" is not one of ${FRAMEWORKS.join(", ")}`)
  if (!isFileRecord(files)) return refuse(400, "files: not a JSON object of paths to text or null")

  try {
    return answer({ url: await encodeLink({ framework, version: pkg.dependencies.hamur, files, open, preview }) })
  } catch (error) {
    if (error instanceof LinkError) return refuse(400, error.message)
    throw error
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The body as text, or undefined once it is over the limit. */
async function readText(request: Request): Promise<string | undefined> {
  if (Number(request.headers.get("content-length")) > MAX_BODY) return undefined
  if (!request.body) return ""
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      return undefined
    }
    text += decoder.decode(value, { stream: true })
  }
}
