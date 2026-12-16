/** Registers the runtime's service worker on a preview origin and hands it the playground's port to the kernel. */
export const BRIDGE_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Hamur preview bridge</title></head>
<body>
<script>
(() => {
  const params = new URLSearchParams(location.search)
  let playground
  try {
    playground = new URL(params.get("ide") ?? "").origin
  } catch {
    return
  }
  if (playground === "null" || window.parent === window || !("serviceWorker" in navigator)) return
  const asked = params.get("sw") ?? "/sw.js"
  const script = /^\\/[^/]/.test(asked) ? asked : "/sw.js"
  const worker = navigator.serviceWorker
  const tell = (type) => window.parent.postMessage({ type }, playground)
  let announced = false
  addEventListener("message", (event) => {
    if (event.origin !== playground || event.data?.type !== "vv-connect" || !event.ports[0]) return
    worker.controller?.postMessage({ type: "vv-connect" }, [event.ports[0]])
  })
  worker.addEventListener("message", (event) => {
    if (event.data?.type === "vv-need-connect") tell("vv-need-connect")
  })
  worker.addEventListener("controllerchange", () => {
    if (announced) tell("vv-need-connect")
  })
  worker
    .register(script, { scope: "/" })
    .then(() => worker.ready)
    .then((registration) => {
      if (worker.controller) return
      return new Promise((resolve) => {
        worker.addEventListener("controllerchange", resolve, { once: true })
        registration.active?.postMessage({ type: "vv-claim" })
        setTimeout(resolve, 1500)
      })
    })
    .then(() => {
      announced = true
      tell("vv-bridge-ready")
    })
    .catch((error) => console.error("[play] The preview bridge did not start:", error))
})()
</script>
</body>
</html>
`

/** What a preview origin answers before the service worker controls the tab: it registers the worker and reloads once. */
export const BOOT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Starting the preview</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;color:#555}</style>
</head>
<body>
<p id="message">Starting the preview…</p>
<script>
(() => {
  const say = (text) => {
    document.getElementById("message").textContent = text
  }
  if (!("serviceWorker" in navigator)) return say("This browser has no service workers, which the preview needs.")
  const worker = navigator.serviceWorker
  const controlledAtLoad = Boolean(worker.controller)
  const key = "hamur-preview-reload:" + location.pathname
  addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload()
  })
  const lastReload = () => {
    try {
      return Number(sessionStorage.getItem(key)) || 0
    } catch {
      return 0
    }
  }
  const markReload = () => {
    try {
      sessionStorage.setItem(key, String(Date.now()))
      return true
    } catch {
      return false
    }
  }
  worker
    .register("/sw.js", { scope: "/" })
    .then(() => worker.ready)
    .then((registration) => {
      if (worker.controller) return
      return new Promise((resolve) => {
        worker.addEventListener("controllerchange", resolve, { once: true })
        registration.active?.postMessage({ type: "vv-claim" })
        setTimeout(resolve, 2500)
      })
    })
    .then(() => {
      if (!worker.controller) return say("The preview did not start. Keep the playground tab open and reload.")
      if (controlledAtLoad) return say("Waiting for the playground tab…")
      if (performance.timeOrigin - lastReload() < 3000 || !markReload())
        return say("This load skipped the preview. Reload the tab to open it.")
      location.reload()
    })
    .catch((error) => {
      console.error("[play] The preview did not start:", error)
      say("The preview did not start. Keep the playground tab open and reload.")
    })
})()
</script>
</body>
</html>
`
