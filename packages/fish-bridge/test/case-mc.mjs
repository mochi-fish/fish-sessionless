// local-bridge 第 10 条：我的世界。假机器人接口 + 假代理端口，不起真进程、不连真服务器
// 用法：node case-mc.mjs <local-bridge 副本> <临时目录>
import { createServer } from 'node:http'
import { createServer as createTcp } from 'node:net'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home'), MC = join(DSH, 'minecraft-bot')
for (const d of [FISH, MC, join(DSH, 'media', 'onebot')]) mkdirSync(d, { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
const API = 25591, PROXY = 25592, TOKEN = 'test-token-123'
writeFileSync(join(MC, 'config.json'), JSON.stringify({ target: 'old.example:1', targetVersion: '26.3', owner: 'Harukawa_uwu', proxyPort: PROXY, apiPort: API, java: 'no-java', node: 'no-node' }))
writeFileSync(join(MC, 'token'), TOKEN)
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 假代理：端口开着，local-bridge 就不去起 ViaProxy
const proxy = createTcp((s) => s.end()).listen(PROXY, '127.0.0.1')
// 假机器人接口
let state = 'offline'; let seq = 0; const evq = []; const acts = []; const runs = []; let quits = 0; let stops = 0; let badAuth = 0
const push = (type, data = {}) => evq.push({ seq: ++seq, at: Date.now(), type, ...data })
const api = createServer(async (req, res) => {
  const json = (b) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
  if (req.headers['x-fish-token'] !== TOKEN || req.headers.origin !== undefined) { badAuth += 1; res.writeHead(403); return res.end('{}') }
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/status') return json({ ok: true, state, username: 'DaFeiYu', position: '10 64 -3', health: 20, food: 18, seq })
  if (url.pathname === '/connect') { state = 'online'; push('joined', { username: 'DaFeiYu' }); return json({ ok: true }) }
  if (url.pathname === '/events') {
    const since = Number(url.searchParams.get('since'))
    for (let i = 0; i < 20 && !evq.some((e) => e.seq > since); i += 1) await sleep(50)
    return json({ ok: true, state, seq, events: evq.filter((e) => e.seq > since) })
  }
  if (url.pathname === '/look') return json({ ok: true, position: '10 64 -3', health: 20, players: [{ name: 'Harukawa_uwu', distance: 3 }] })
  if (url.pathname === '/quit') { quits += 1; state = 'offline'; return json({ ok: true }) }
  if (url.pathname === '/act') {
    let body = ''; for await (const c of req) body += c
    const b = JSON.parse(body); acts.push(b)
    return json({ ok: true, message: `did ${b.action}` })
  }
  if (url.pathname === '/run') {
    let body = ''; for await (const c of req) body += c
    const b = JSON.parse(body); runs.push(b)
    const id = runs.length
    const result = { id, status: 'done', ms: 12, value: { logs: 3 }, logs: ['挖到了'], state: { position: '11 64 -3', health: 19, inventory: ['oak_log×3'] } }
    if (b.code.includes('slow')) {
      setTimeout(() => push('run_done', { id, result }), 300)
      return json({ ok: true, id, status: 'running' })
    }
    push('run_done', { id, result }) // 当场跑完的也会发事件，不该再送一遍
    return json({ ok: true, ...result })
  }
  if (url.pathname === '/stop') { stops += 1; return json({ ok: true, message: '停下了程序 #2' }) }
  res.writeHead(404); res.end('{}')
}).listen(API, '127.0.0.1')
await sleep(100)

// 假宿主
const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req.content[0].text) } }
const l = {}; const registered = new Map(); const effects = []
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(100)
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t) }, on: () => {} }
l['agent/created'][0]({ agent: main })
const mc = registered.get('mc'); const imSend = registered.get('im_send')
ok(mc !== undefined && imSend !== undefined && mc.description.length < 500 && JSON.stringify(mc.parameters.properties.action.enum) === '["join","leave","look","run","stop"]', `a) 主会话有 mc 工具（join/leave/look/run/stop），说明不长（${mc?.description.length} 字）`)

ok((await mc.execute({ action: 'look' })).message.includes('不在游戏里'), 'b) 没进服时 look 如实说不在游戏里')
const joined = await mc.execute({ action: 'join', server: '26.90.23.201:63933' })
ok(joined.ok && joined.message.includes('进来了') && joined.message.includes('DaFeiYu'), `c) join：代理和机器人已在跑就直接连，等到在线（${joined.message}）`)
ok(JSON.parse((await import('node:fs')).readFileSync(join(MC, 'config.json'), 'utf8')).target === '26.90.23.201:63933', 'd) 新地址记下来，下次不填就用它')
await sleep(300)
ok(prompts.some((p) => p.startsWith('（MC · mc:chat）') && p.includes('你进了游戏，名字是 DaFeiYu')), 'e) 进服这件事送进她的会话')

prompts.length = 0
push('system', { text: 'SunsetGlow_DOGE joined the game' })
push('chat', { from: 'Harukawa_uwu', text: '鱼鱼来这边' })
push('chat', { from: 'SunsetGlow_DOGE', text: '欢迎欢迎' })
await sleep(2200)
const batch = prompts.filter((p) => p.includes('鱼鱼来这边'))
ok(batch.length === 1 && batch[0].startsWith('（MC 公屏 · mc:chat）') && batch[0].includes('<兔（Harukawa_uwu）> 鱼鱼来这边') && batch[0].includes('<SunsetGlow_DOGE> 欢迎欢迎'), 'f) 连着的两句合成一条，标出哪句是他说的')
ok(batch[0]?.includes('刚才游戏里：SunsetGlow_DOGE joined the game') && !prompts.some((p) => p.includes('joined the game') && !p.includes('鱼鱼来这边')), 'g) 系统消息只附在下一条里当背景')

prompts.length = 0
push('whisper', { from: 'SunsetGlow_DOGE', text: '悄悄说' })
push('death', {})
await sleep(2200)
ok(prompts.some((p) => p.startsWith('（MC 私聊 · SunsetGlow_DOGE · mc:SunsetGlow_DOGE）') && p.includes('悄悄说')), 'h) 私聊单独送，地址是 mc:玩家名')
ok(prompts.some((p) => p.includes('（你死了）')), 'i) 死了也告诉她')

acts.length = 0
ok((await imSend.execute({ chat: 'mc:chat', text_ja_jp: 'テスト', text_zh_cn: '来了' }, { agent: main })).ok && acts.at(-1).action === 'say' && acts.at(-1).text === '来了', 'j) im_send mc:chat → 公屏说话')
ok((await imSend.execute({ chat: 'mc:SunsetGlow_DOGE', text_ja_jp: 'テスト', text_zh_cn: '嗯' }, { agent: main })).ok && acts.at(-1).action === 'whisper' && acts.at(-1).player === 'SunsetGlow_DOGE', 'k) im_send mc:玩家名 → 私聊')
const seen = await mc.execute({ action: 'look' })
ok(seen.ok && seen.message.includes('Harukawa_uwu') && !seen.message.includes('"ok"'), 'l) look 把看到的交给她')
prompts.length = 0
const fast = await mc.execute({ action: 'run', code: 'return await act.collect("oak_log", 3)', wait: 5 })
const fastBody = JSON.parse(fast.message)
ok(fast.ok && runs.at(-1).code.includes('act.collect') && runs.at(-1).wait === 5 && fastBody.status === 'done' && fastBody.state.health === 19 && fastBody.logs[0] === '挖到了', 'm) run 当场跑完：结构化带回结果、日志、状态')
const slow = await mc.execute({ action: 'run', code: '// slow\nawait wait(10000)' })
ok(slow.ok && slow.message.includes('还在跑') && runs.at(-1).wait === 30, 'n) 没跑完先回「还在跑」（默认等 30 秒）')
await sleep(2500)
ok(prompts.some((p) => p.startsWith('（MC 程序 · mc:chat）') && p.includes('程序 #2 跑完了') && p.includes('"health":19')) && !prompts.some((p) => p.includes('程序 #1')), 'n2) 跑完的结果送进会话；当场返回过的 #1 不再送')
ok((await mc.execute({ action: 'stop' })).message.includes('停下了') && stops === 1, 'n3) stop 打断程序')
ok((await mc.execute({ action: 'run' })).ok === false && (await mc.execute({ action: 'collect' })).ok === false, 'n4) 没给 code、旧的动作名都不转')
ok(badAuth === 0, 'o) 每个请求都带了 token、没带 Origin')

const left = await mc.execute({ action: 'leave' })
ok(left.ok && quits === 1, 'p) leave 让机器人退出')
for (const d of effects) if (typeof d === 'function') d()
api.close(); proxy.close()
process.exit()
