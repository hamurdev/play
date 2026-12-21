import { defineServer } from "hamur/server"
import { middleware, pages, pipeline, routeRules, serverRoutes, staticFiles } from "hamur/pipeline"
import { previewOrigins } from "./preview.ts"
import { shareEndpoint } from "./share.ts"

export default defineServer({
  fetch: pipeline(previewOrigins, shareEndpoint, staticFiles(), routeRules(), middleware(), serverRoutes(), pages()),
})
