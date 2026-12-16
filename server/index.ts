import { defineServer } from "hamur/server"
import { middleware, pages, pipeline, routeRules, serverRoutes, staticFiles } from "hamur/pipeline"
import { previewOrigins } from "./preview.ts"

export default defineServer({
  fetch: pipeline(previewOrigins, staticFiles(), routeRules(), middleware(), serverRoutes(), pages()),
})
