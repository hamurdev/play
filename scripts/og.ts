// Draws the share images: app/opengraph-image.png (1200 x 630), which every page links, and
// .github/social-preview.png (1280 x 640), the README's image and the repository's social preview.
//   bun scripts/og.ts
import { join } from "node:path"
import { render } from "takumi-js"
import { FRAMEWORKS } from "../shared/frameworks.ts"
import { escapeHtml } from "../shared/html.ts"

const ROOT = join(import.meta.dir, "..")
const font = (path: string) => Bun.file(join(ROOT, path)).bytes()

const FONTS = [
  { name: "Inter", data: await font("node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2") },
  { name: "Paper Mono", data: await font("app/assets/fonts/paper-mono.woff2") },
]

const LABELS: Record<string, { label: string; color: string }> = {
  html: { label: "HTML", color: "#e6e6e2" },
  react: { label: "React", color: "#149eca" },
  preact: { label: "Preact", color: "#9b6dff" },
  vue: { label: "Vue", color: "#42b883" },
  svelte: { label: "Svelte", color: "#ff3e00" },
  solid: { label: "Solid", color: "#4f88c6" },
  angular: { label: "Angular", color: "#f0307a" },
  qwik: { label: "Qwik", color: "#18b6f6" },
}

const KEYWORD = "#d6a5e8"
const STRING = "#9fd08a"
const NAME = "#7fb2f0"
const TAG = "#ef8f86"
const PLAIN = "#d4d4d0"

type Part = [text: string, color?: string]
const CODE: Part[][] = [
  [["import", KEYWORD], [" { useHead } "], ["from", KEYWORD]],
  [['  "@hamur/adapter-html"', STRING]],
  [],
  [["export default function", KEYWORD]],
  [["Home", NAME], ["(): string {"]],
  [["  useHead", NAME], ["({ title: "], ['"Home"', STRING], [" })"]],
  [["  return", KEYWORD], [" `<"], ["main", TAG], [">"]],
  [["    <"], ["h1", TAG], [">Hello, dough</"], ["h1", TAG], [">"]],
  [["  </"], ["main", TAG], [">`"]],
  [["}"]],
]

const MARK =
  '<svg class="mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 22"><path d="M2 19C2 10 7 3 15 3C23 3 28 10 28 19C24 20.3 20 20.8 15 20.8C10 20.8 6 20.3 2 19Z" fill="#0c0c0c" stroke="#ececea" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 11C8.6 8.4 11 7 13.6 6.8" fill="none" stroke="#ececea" stroke-width="1.2" stroke-linecap="round"/></svg>'

const css = (width: number, height: number) => `*{box-sizing:border-box;margin:0}
.og{position:relative;width:${width}px;height:${height}px;background:#0c0c0c;color:#ececea;font-family:'Inter';overflow:hidden}
.grid{position:absolute;left:0;top:0;width:${width}px;height:${height}px;background:radial-gradient(circle,#232321 1px,transparent 1.2px) 0 0/20px 20px}
.logo{position:absolute;left:64px;top:56px;display:flex;align-items:center;gap:12px;font:500 28px 'Paper Mono'}
.mark{width:41px;height:30px}
.text{position:absolute;left:64px;top:0;height:${height}px;width:480px;display:flex;flex-direction:column;justify-content:center}
.eye{font:500 16px 'Paper Mono';color:#8a8a87;letter-spacing:2px;text-transform:uppercase}
h1{font-size:64px;font-weight:650;letter-spacing:-2.6px;line-height:1.02;margin:18px 0 22px}
p{font-size:24px;line-height:1.4;color:#a3a3a0;width:440px}
.foot{position:absolute;left:64px;right:64px;bottom:48px;display:flex;align-items:center;gap:8px}
.chip{display:flex;align-items:center;gap:9px;height:38px;padding:0 14px;border:1px solid #2e2e2c;border-radius:19px;background:#141414;font-size:17px;font-weight:550}
.dot{width:9px;height:9px;border-radius:5px}
.url{margin-left:auto;font:500 24px 'Paper Mono'}
.win{position:absolute;left:${width - 620}px;top:92px;width:556px;height:382px;display:flex;flex-direction:column;border:1px solid #333331;border-radius:14px;background:#121212;overflow:hidden;box-shadow:0 30px 80px rgb(0 0 0 / .6)}
.bar{display:flex;align-items:center;gap:10px;height:44px;padding:0 14px;border-bottom:1px solid #2a2a28;font-size:14px;font-weight:600}
.ready{display:flex;align-items:center;gap:7px;margin-left:auto;font-size:13px;font-weight:500;color:#a3a3a0}
.panes{display:flex;flex:1}
.code{display:flex;flex-direction:column;width:322px;padding:16px 0 0 16px;border-right:1px solid #2a2a28;font:400 14px 'Paper Mono';color:${PLAIN}}
.line{display:flex;height:25px;white-space:pre}
.view{display:flex;flex-direction:column;flex:1}
.addr{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px;border-bottom:1px solid #2a2a28;font:400 13px 'Paper Mono';color:#a3a3a0}
.page{display:flex;flex-direction:column;flex:1;padding:22px 18px;background:#f8f8f6;color:#1c1c1a}
.page b{font-size:25px;font-weight:700;letter-spacing:-.6px}
.out{display:flex;flex-direction:column;gap:7px;height:104px;padding:13px 12px;border-top:1px solid #2a2a28;font:400 12.5px 'Paper Mono';color:#8a8a87}`

const line = (parts: Part[]) =>
  `<div class="line">${parts.map(([text, color]) => `<span style="color:${color ?? PLAIN}">${escapeHtml(text)}</span>`).join("")}</div>`

const chips = FRAMEWORKS.map((framework) => {
  const { label, color } = LABELS[framework] ?? { label: framework, color: "#8a8a87" }
  return `<div class="chip"><div class="dot" style="background:${color}"></div>${escapeHtml(label)}</div>`
}).join("")

const READY = '<div class="dot" style="background:#10b981"></div>'

const HTML = `<div class="og"><div class="grid"></div>
<div class="logo">${MARK}<span>hamur</span></div>
<div class="text"><div class="eye">Playground</div><h1>Hamur, in your browser</h1><p>Edit an app, watch it run, and share it with a link.</p></div>
<div class="win"><div class="bar"><span>index.ts</span><div class="ready">${READY}<span>Ready</span></div></div>
<div class="panes"><div class="code">${CODE.map(line).join("")}</div>
<div class="view"><div class="addr">${READY}<span>/</span></div><div class="page"><b>Hello, dough</b></div>
<div class="out"><span style="color:#d4d4d0">$ hamur dev</span><span>[hamur] Server built</span><span>[hamur] GET / 200</span></div></div></div></div>
<div class="foot">${chips}<span class="url">play.hamur.dev</span></div></div>`

for (const [path, width, height] of [
  ["app/opengraph-image.png", 1200, 630],
  [".github/social-preview.png", 1280, 640],
] as const) {
  await Bun.write(join(ROOT, path), await render(HTML, { width, height, css: css(width, height), fonts: FONTS }))
  console.log(path)
}
