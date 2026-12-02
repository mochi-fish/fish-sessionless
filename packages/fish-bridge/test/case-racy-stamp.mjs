// 「文件变没变」的判法（lbStamp / lbStampSame，照 git 对付 racy git 的办法）：回复器配置、context-hide、home.json、bili-scroll 的 seen.md 和日报目录
// 用法：node case-racy-stamp.mjs <local-bridge 副本> <临时目录>
// A：从桥里取出那两个函数原样跑（假的 stat、假的钟），逐条判。
// B：真文件、真桥。同一拍里（同一个 mtime）写进等长的不同内容，桥要认出第二次；刚写完的那份每次都重读，稳了以后不再读（数 readFileSync 的次数）。
//    文件时间一律由这里明设：「刚写完」就是桥的钟的现在（套件预载的测试钟和桥在同一个进程里，是同一个钟），「稳了」是 10 秒以前。
import { mkdirSync, writeFileSync, rmSync, readFileSync, utimesSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- A. 判法本身（找不到就只记一条 FAIL、跳过 A，B 照跑：拿没有这套判法的旧桥跑时，B 能看出旧桥漏在哪儿） ----
{
  const src = readFileSync(pluginPath, 'utf8')
  const a = src.indexOf('const LB_RACY_MS'), b = src.indexOf('const lbCfgStatus')
  ok(a > 0 && b > a, 'A0) 桥里找得到 LB_RACY_MS、lbStamp、lbStampSame')
  if (a > 0 && b > a) runA(src.slice(a, b))
}
function runA (code) {
  let now = 0
  let stat = null // null：文件不在
  let statCalls = 0
  const fakeStat = () => { statCalls++; now += 7; if (stat === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { ...stat } }
  const { lbStamp, lbStampSame, LB_RACY_MS } = new Function('statSync', 'Date', code + '\nreturn { lbStamp, lbStampSame, LB_RACY_MS }')(fakeStat, { now: () => now })
  ok(LB_RACY_MS === 2000, 'A1) 稳的界线是 2 秒（盖得住 FAT 的 2 秒精度）')
  stat = { mtimeMs: 10_000, size: 30 }
  now = 10_500
  const s1 = lbStamp('f')
  ok(s1.mtimeMs === 10_000 && s1.size === 30 && s1.readAt === 10_500 && statCalls === 1, 'A2) 戳记下 mtimeMs、size，readAt 取在 stat 之前')
  ok(lbStampSame(undefined, s1) === false, 'A3) 还没读过：要读')
  ok(lbStampSame(s1, lbStamp('f')) === false, 'A4) 上次读时刚写完半秒（没稳）：mtime、size 都没变也重读')
  now = 12_001
  const s2 = lbStamp('f')
  ok(lbStampSame(s2, lbStamp('f')) === true, 'A5) 上次读时已经过了 2 秒（稳了）：mtime、size 都没变就不读')
  now = 12_000
  const s3 = lbStamp('f')
  ok(lbStampSame(s3, lbStamp('f')) === false, 'A6) 正好 2 秒不算稳（要大于）')
  stat = { mtimeMs: 10_000, size: 31 }
  ok(lbStampSame(s2, lbStamp('f')) === false, 'A7) 稳了但 size 变了：读')
  stat = { mtimeMs: 10_001, size: 30 }
  ok(lbStampSame(s2, lbStamp('f')) === false, 'A8) 稳了但 mtime 变了：读')
  stat = null
  const gone = lbStamp('f')
  ok(gone === null && lbStampSame(s2, gone) === false && lbStampSame(gone, lbStamp('f')) === true, 'A9) 文件没了：先算变了；一直不在：算没变')
  stat = { mtimeMs: 10_000, size: 30 }
  ok(lbStampSame(gone, lbStamp('f')) === false, 'A10) 又有了：读')
  stat = { mtimeMs: 50_000, size: 30 }
  now = 20_000
  const s4 = lbStamp('f')
  ok(lbStampSame(s4, lbStamp('f')) === false, 'A11) 钟比文件时间慢（readAt 早于 mtime）：一直重读，不会漏')
}

// ---- B. 真文件、真桥 ----
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.context-hide.json', 'local-bridge.night.json', 'local-bridge.reach.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {}',
  '  async sendToChat () { return [1] }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
const HOME_JSON = join(FISHROOT, 'home.json')
const SCROLL = join(DSH, 'bili-duty'), SEEN = join(SCROLL, 'seen.md'), OUT = join(SCROLL, 'out')
const RCFG = join(PDIR, 'local-bridge.replier.json'), HIDE = join(PDIR, 'local-bridge.context-hide.json')
writeFileSync(HOME_JSON, JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
mkdirSync(SCROLL, { recursive: true })
const seenText = (bv) => `## 看过的视频\n| 日期 | BV | 标题 | UP | 状态 |\n|---|---|---|---|---|\n| 2026-10-30 | ${bv} | 测试视频 | 某人 | 看完 |\n`
writeFileSync(SEEN, seenText('BV1xx411c7mD'))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0

// 数桥读了几次这几个文件：换掉 node:fs 的 readFileSync（桥是 import { readFileSync } from 'node:fs'，syncBuiltinESMExports 以后它拿到的就是这一个）
const require = createRequire(import.meta.url)
const fs = require('node:fs')
const realRead = fs.readFileSync
const reads = new Map()
const key = (p) => { const s = resolve(p); return process.platform === 'win32' ? s.toLowerCase() : s }
fs.readFileSync = function (p, ...rest) {
  if (typeof p === 'string' || p instanceof URL) { const k = key(p instanceof URL ? fileURLToPath(p) : p); reads.set(k, (reads.get(k) ?? 0) + 1) }
  return realRead.call(this, p, ...rest)
}
syncBuiltinESMExports()
const readsOf = (f) => reads.get(key(f)) ?? 0
/** 写文件，再把修改时间定在 ms（桥的钟） */
const put = (f, text, ms) => { writeFileSync(f, text); const t = new Date(ms); utimesSync(f, t, t) }
const touch = (f, ms) => { const t = new Date(ms); utimesSync(f, t, t) }

const l = {}
let hook = null; const sent = []
const inner = { on: (ev, fn) => { if (ev === 'llm/stream') hook ??= fn }, llm: { stream: (o) => { sent.push(o); return 'streamed' } } }
const visibleNames = ['im_send', 'bili_humanism_read']
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(visibleNames.map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => { fn() }, logger: { warn: (m) => console.log('  WARN', m) }, inject: (_deps, fn) => fn(inner) }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached()
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
new ChatBridge().onSessionEvent()
const registered = new Map()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const assemble = async () => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))).sections
const byName = (secs, n) => secs.find((s) => s.name === n)?.text ?? ''
const isMainNow = async () => byName(await assemble(), 'local-bridge:im') !== ''
const replierOn = () => String(registered.get('im_send')?.description ?? '').includes('润')
const msgs = [
  { id: 'u1', role: 'user', content: [{ type: 'text', text: '（QQ 私聊 · 兔 · qq:private:111111111）\n早' }] },
  { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '早。' }] },
  { id: 'u2', role: 'user', content: [{ type: 'text', text: '（QQ 群 9876543 · qq:group:9876543）\n群里那堆' }] },
  { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '嗯。' }] },
  ...Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: '旧话' + i }] })),
]
const hiddenNow = () => { hook(Object.freeze({ provider: 'deepseek-account', messages: msgs }), () => { sent.push({ messages: msgs }); return 'next' }); const kept = new Set(sent.at(-1).messages.map((m) => m.id)); return ['u1', 'a1', 'u2', 'a2'].filter((id) => !kept.has(id)).join(',') }
const seenNow = async () => byName(await assemble(), 'local-bridge:bili-scroll-seen')

ok(registered.has('im_send') && typeof hook === 'function' && await isMainNow() && (await seenNow()).includes('BV1xx411c7mD'), 'B0) 假宿主起来了：她的会话、im_send、llm/stream 钩子、bili-scroll 段都在')

// B1：同一拍里写进等长的不同内容（mtime 定成同一个值），四处都要认出第二次
{
  const R_ON = JSON.stringify({ url: 'http://127.0.0.1:28200/v1' }), R_OFF = JSON.stringify({ url: 'xttp://127.0.0.1:28200/v1' })
  const H_A = JSON.stringify({ ids: ['a2'] }), H_U = JSON.stringify({ ids: ['u2'] })
  const M_ME = JSON.stringify({ sessionId: 'session-main' }), M_NO = JSON.stringify({ sessionId: 'session-xxxx' })
  const S_D = seenText('BV1xx411c7mD'), S_E = seenText('BV1xx411c7mE')
  ok(R_ON.length === R_OFF.length && H_A.length === H_U.length && M_ME.length === M_NO.length && Buffer.byteLength(S_D) === Buffer.byteLength(S_E), 'B1a) 每对内容一样长')
  const T = Date.now()
  put(RCFG, R_ON, T); put(HIDE, H_A, T); put(HOME_JSON, M_ME, T); put(SEEN, S_D, T)
  ok(replierOn() && hiddenNow() === 'a2' && await isMainNow() && (await seenNow()).includes('BV1xx411c7mD'), 'B1b) 第一次写的：回复器开、藏 a2、她的会话、seen 里是 …mD')
  put(RCFG, R_OFF, T); put(HIDE, H_U, T); put(HOME_JSON, M_NO, T); put(SEEN, S_E, T)
  ok(!replierOn(), 'B1c) 回复器配置：同一个 mtime、同样长度换了内容，认出来了（url 不对 → 关）')
  ok(hiddenNow() === 'u2', 'B1d) context-hide：同上，藏的换成 u2')
  ok(!(await isMainNow()), 'B1e) home.json：同上，她的会话换成别的了')
  put(HOME_JSON, M_ME, T)
  const s = await seenNow()
  ok(s.includes('BV1xx411c7mE') && !s.includes('BV1xx411c7mD'), 'B1f) seen.md：同上，换成 …mE')
  put(RCFG, R_ON, T); put(HIDE, H_A, T)
  ok(replierOn() && hiddenNow() === 'a2' && await isMainNow(), 'B1g) 再写回第一份（还是同一个 mtime）：也认')
}

// B2：刚写完（没稳）的那份每次都重读；稳了以后只 stat 不读
{
  const T = Date.now()
  for (const f of [RCFG, HIDE, HOME_JSON, SEEN]) touch(f, T)
  const before = [RCFG, HIDE, HOME_JSON, SEEN].map(readsOf)
  for (let i = 0; i < 3; i++) { replierOn(); hiddenNow(); await assemble() }
  const racy = [RCFG, HIDE, HOME_JSON, SEEN].map((f, i) => readsOf(f) - before[i])
  ok(racy.every((n) => n >= 3), `B2a) 刚写完的：调了 3 遍，每个文件每遍都重读（${racy.join('/')} 次）`)
  const OLD = Date.now() - 10_000
  for (const f of [RCFG, HIDE, HOME_JSON, SEEN]) touch(f, OLD)
  replierOn(); hiddenNow(); await assemble() // mtime 变了：各读一次，这次读时已经稳了
  const mid = [RCFG, HIDE, HOME_JSON, SEEN].map(readsOf)
  for (let i = 0; i < 5; i++) { replierOn(); hiddenNow(); await assemble() }
  const stable = [RCFG, HIDE, HOME_JSON, SEEN].map((f, i) => readsOf(f) - mid[i])
  ok(stable.every((n) => n === 0), `B2b) 稳了以后：调了 5 遍，一次都没重读（${stable.join('/')} 次）`)
  ok(replierOn() && hiddenNow() === 'a2' && await isMainNow() && (await seenNow()).includes('BV1xx411c7mE'), 'B2c) 不读也照旧是对的内容')
}

// B3：没稳的那份重读以后，照新的 readAt 再判：过了 2 秒就不再读了
{
  const T = Date.now() - 1000 // 写完 1 秒
  for (const f of [RCFG, HIDE, HOME_JSON, SEEN]) touch(f, T)
  replierOn(); hiddenNow(); await assemble() // mtime 变了：读；这时离写完约 1 秒，没稳
  const r0 = [RCFG, HIDE, HOME_JSON, SEEN].map(readsOf)
  await sleep(1500) // 现在离写完约 2.5 秒
  replierOn(); hiddenNow(); await assemble() // 上次读时没稳：再读一次，这次稳了
  const r1 = [RCFG, HIDE, HOME_JSON, SEEN].map(readsOf)
  for (let i = 0; i < 3; i++) { replierOn(); hiddenNow(); await assemble() }
  const r2 = [RCFG, HIDE, HOME_JSON, SEEN].map(readsOf)
  ok(r1.every((n, i) => n > r0[i]), `B3a) 上次读时没稳：过一会儿再调，又读了（${r1.map((n, i) => n - r0[i]).join('/')} 次）`)
  ok(r2.every((n, i) => n === r1[i]), `B3b) 那次读时稳了：之后不再读（${r2.map((n, i) => n - r1[i]).join('/')} 次）`)
}

// B4：日报目录照同样的规则（目录的 mtime 就是里面的文件有没有增删）
{
  mkdirSync(OUT, { recursive: true })
  const OLD = Date.now() - 10_000
  touch(SEEN, OLD); touch(OUT, OLD)
  await seenNow() // 目录新出现：重算
  const s0 = readsOf(SEEN)
  for (let i = 0; i < 3; i++) await seenNow()
  ok(readsOf(SEEN) === s0, 'B4a) seen.md 和日报目录都稳了：段落不重算（seen.md 不再读）')
  const T = Date.now()
  touch(OUT, T)
  await seenNow(); await seenNow()
  ok(readsOf(SEEN) - s0 >= 2, `B4b) 日报目录刚变过（没稳）：每次都重算（seen.md 读了 ${readsOf(SEEN) - s0} 次）`)
  writeFileSync(join(OUT, '2026-10-30.md'), '### BV1xx411c7mE\n**档位**：值得看\n')
  touch(OUT, T) // 加了一份日报，目录的 mtime 还是同一个值
  ok((await seenNow()).includes('评「值得看」'), 'B4c) 同一拍里目录里多了一份日报：认出来了')
  touch(OUT, OLD)
  await seenNow()
  const s1 = readsOf(SEEN)
  for (let i = 0; i < 3; i++) await seenNow()
  ok(readsOf(SEEN) === s1 && (await seenNow()).includes('评「值得看」'), 'B4d) 目录稳了以后：不重算，内容照旧')
}
process.exit()
