import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { LIBS, loadModel } from '../live2d.mjs'
import { stageHandler } from '../web.mjs'

// 不开直播，看看模型在舞台页上什么样：每个表情、动作截一张图，再量帧率。
// node live2d-shots.mjs <浏览器程序> <组件文件夹> <模型> <图放哪> ['{"配置"}'] ['{"参数":值}' ...]
// 最后可以跟几组参数，每组单独截一张，用来找参数往哪边动。

const [browser, libs, model, out, config = '{}', ...poses] = process.argv.slice(2)
const m = loadModel({ ...JSON.parse(config), model }, libs)
const cues = { ...m.info.cues, ...Object.fromEntries(poses.map((p, i) => ['参数' + (i + 1), { face: JSON.parse(p) }])) }
let send
const show = {
  key: 'k', find() {}, ended() {}, line() {},
  asset: p => m.file(p),
  lib: n => LIBS.includes(n) ? { type: 'text/javascript', body: readFileSync(join(libs, n)) } : undefined,
  join(s) { send = s; s('hello', { model: { ...m.info, cues } }); return () => {} },
}
const server = createServer(stageHandler(show))
await new Promise(r => server.listen(0, '127.0.0.1', r))
mkdirSync(out, { recursive: true })
const profile = mkdtempSync(join(tmpdir(), 'fish-shots-'))
const child = spawn(browser, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--window-size=1920,1080', '--hide-scrollbars', ...process.env.SHOTS_ARGS?.split(' ') ?? [], 'about:blank'])
try {
  const port = await new Promise((ok, no) => {
    let log = ''
    child.stderr.on('data', d => { log += d; const hit = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log); if (hit) ok(hit[1]) })
    setTimeout(() => no(new Error('浏览器没起来：' + log.slice(-500))), 20_000)
  })
  const [tab] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(t => t.type === 'page')
  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise(r => { ws.onopen = r })
  const waiting = new Map()
  let seq = 0
  ws.onmessage = ({ data }) => {
    const r = JSON.parse(data)
    waiting.get(r.id)?.(r)
    if (r.method === 'Runtime.consoleAPICalled') console.log('页面：' + r.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300))
    if (r.method === 'Runtime.exceptionThrown') console.log('页面报错：' + r.params.exceptionDetails.exception?.description?.slice(0, 300))
  }
  const cdp = (method, params = {}) => new Promise(r => { waiting.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })) }).then(r => r.result)
  const run = async expression => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false })
  await cdp('Emulation.setDefaultBackgroundColorOverride', { color: { r: 42, g: 93, b: 124, a: 1 } })
  const began = Date.now()
  await cdp('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/fish-live/stage/k/` })
  // 浏览器刚起来时画面可能丢一次，等它连着两秒都在
  const drawn = async () => {
    const from = Date.now()
    for (let since; !since || Date.now() - since < 2000; await delay(100)) {
      if (Date.now() - from > 60_000) throw new Error('60 秒还没加载好。')
      since = await run('document.body?.classList.contains("modeled")') ? since ?? Date.now() : undefined
    }
  }
  await drawn()
  console.log(`加载用了 ${Date.now() - began - 2000} 毫秒`)
  const shot = async name => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80, clip: { x: 960, y: 0, width: 960, height: 1080, scale: 0.5 } })
    writeFileSync(join(out, name + '.jpg'), Buffer.from(data, 'base64'))
  }
  await delay(1500)
  const fps = await run('new Promise(r => { let n = 0; const t = performance.now(); (function f() { n++; performance.now() - t < 3000 ? requestAnimationFrame(f) : r(n / 3) })() })')
  console.log('每秒 ' + Math.round(fps) + ' 帧，显卡：' + await run('(() => { const g = document.createElement("canvas").getContext("webgl"); const e = g?.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "不知道" })()'))
  await shot('平常')
  for (const [name, cue] of Object.entries(cues)) {
    send('cue', { name })
    // 动作截最大的那一下
    await delay(cue.move ? cue.move[1][0] + 40 : 900)
    await shot(name)
    send('cue', { name: '平常' })
    await delay(1200)
  }
  await run('document.getElementById("model").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()')
  await delay(300)
  await drawn()
  await shot('画面丢了再画')
  console.log('截好了：' + ['平常', ...Object.keys(cues)].join('、'))
} finally {
  child.kill()
  server.closeAllConnections()
  server.close()
  await delay(500)
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}
