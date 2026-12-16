import { expect, test } from "bun:test"
import { escapeHtml } from "./html.ts"

test("escapeHtml escapes what ends a text or a quoted attribute, and nothing else", () => {
  expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;",
  )
  expect(escapeHtml("app/pages/index.ts · 0.2.0")).toBe("app/pages/index.ts · 0.2.0")
  expect(escapeHtml("&amp;")).toBe("&amp;amp;")
})
