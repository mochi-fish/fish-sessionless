// 第 34 条：豆包画图在她那里补齐。假的只有宿主和 onebot；工具定义用 DOUBAO_PAINTER_DIR 那份 dsh-doubao-painter 的原文（只拿定义，不调 execute，碰不到豆包）。
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> DOUBAO_PAINTER_DIR=<dsh-doubao-painter 包目录> node case-doubao.mjs <local-bridge 副本> <临时目录>
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname, sep } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const STATUS = join(dirname(pluginPath), 'local-bridge.status.json')
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const realLib = pathToFileURL((need('ONEBOT_LIB'))).href
const MEDIA = join(DSH, 'media', 'onebot')
const OUT = join(DSH, 'media', 'doubao')
const ELSE = join(tmp, 'elsewhere')
for (const d of [lib, FISH, MEDIA, OUT, ELSE, join(tmp, '.dsh', 'meme-packs', 'happy')]) mkdirSync(d, { recursive: true })
writeFileSync(join(lib, 'chat.js'), `export { groupAllowed } from '${realLib}/chat.js'\n`)
writeFileSync(join(lib, 'inbound.js'), `export { normalizeOneBot11 } from '${realLib}/inbound.js'\n`)
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.dispatched = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'], adminUsers: [] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '  async buildBody (text) { return text }',
  '  async sendSegments (chatId, segments) { this.segs = (this.segs ?? []).concat([{ chatId, segments }]); return 1 }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ chat: { rotateAfter: 0 } }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), '{}')
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 9)])
writeFileSync(join(MEDIA, 'media_1.jpg'), PNG)
writeFileSync(join(MEDIA, 'note.txt'), 'not an image')
writeFileSync(join(OUT, 'doubao-a.png'), PNG)
writeFileSync(join(OUT, 'doubao-big.png'), Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024, 1)]))
writeFileSync(join(OUT, 'doubao-huge.png'), Buffer.concat([PNG, Buffer.alloc(21 * 1024 * 1024, 1)]))
writeFileSync(join(FISHROOT, 'events.jsonl'), '{"secret":1}\n')
writeFileSync(join(FISHROOT, 'ledger.png'), PNG)
writeFileSync(join(FISH, 'pic.png'), PNG)
writeFileSync(join(ELSE, 'x.png'), PNG)
writeFileSync(join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), PNG)
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
globalThis.fetch = async () => new Response('x', { status: 404 })

// 豆包画图插件（DOUBAO_PAINTER_DIR）：只拿工具定义
const painterIndex = join(need('DOUBAO_PAINTER_DIR'), 'lib', 'index.js')
const painterTools = new Map()
const painter = await import(pathToFileURL(painterIndex).href)
painter.apply({ tools: { register: (t) => painterTools.set(t.name, t) }, workingDirectory: { ensure: async () => FISH } }, {})
ok(painterTools.has('doubao_paint') && painterTools.has('doubao_status'), '0) 拿到插件原本的 doubao_paint、doubao_status 定义')

const l = {}; const guards = []; const registered = new Map()
let llmHook = null
let qqSendImage
const tools = { guard: (g) => { guards.push(g); return () => {} }, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: (n) => (n === 'qq_send_image' ? qqSendImage : undefined), register: () => () => {} }
const ctx = {
  tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: () => {}, logger: { warn: (m) => console.log('  WARN', m) },
  inject: (_deps, fn) => fn({ on: (ev, f) => { if (ev === 'llm/stream') llmHook = f }, llm: { stream: (o) => ({ forwarded: o }) } }),
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const other = { session: { id: 'other', header: { cwd: ELSE } } }
const status = () => { try { return JSON.parse(readFileSync(STATUS, 'utf8')) } catch { return {} } }
const flush = async () => { await sleep(30); l['agent/created']?.forEach(() => {}) }

// 宿主的顺序：pre-execute 瀑布 → guard → 工具 → post-execute 瀑布
const pre = async (exec) => { const hs = l['tools/pre-execute'] ?? []; const run = (i) => (i < hs.length ? hs[i](exec, () => run(i + 1)) : Promise.resolve('next')); await run(0); return exec }
const guard = (exec) => { for (const g of guards) { const r = g(exec); if (r !== undefined) return r } return undefined }
const post = (exec, result) => { const hs = l['tools/post-execute'] ?? []; const run = (i) => (i < hs.length ? hs[i](exec, result, () => run(i + 1)) : Promise.resolve({ kind: 'accept' })); return run(0) }
const reasons = []
const paint = async (args, agent = main) => { const exec = { name: 'doubao_paint', arguments: Object.freeze({ ...args }), agent }; await pre(exec); const refused = guard(exec); if (typeof refused === 'string') reasons.push(refused); return { exec, args: exec.arguments, refused } }

// a. 她看到的说明（llm/stream）
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze) } return o }
const talk = Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', source: { kind: 'user' }, content: [{ type: 'text', text: i === 0 ? '（QQ 群 1 · qq:group:1）你好' : 'x' }] }))
const plainTool = (t) => ({ name: t.name, description: t.description, parameters: t.parameters })
const dp = plainTool(painterTools.get('doubao_paint')), ds = plainTool(painterTools.get('doubao_status'))
const readImage = { name: 'read_image', description: 'read an image', parameters: {} }
const opts = deepFreeze({ provider: 'deepseek-account', messages: talk, tools: [readImage, dp, ds], toolHistory: { tools: [readImage, dp, ds], updates: [] } })
const sent = llmHook(opts, () => ({ passed: true }))?.forwarded
const sp = sent?.tools?.find((t) => t.name === 'doubao_paint'), ss = sent?.tools?.find((t) => t.name === 'doubao_status')
ok(sp !== undefined && sp.description.includes('兔的豆包号') && sp.description.includes(OUT) && sp.description.includes('qqbot_send_file') && !sp.description.includes('展示给用户'), 'a) 她看到的 doubao_paint 说明：兔的号、存哪、怎么发，不再说 read_image 展示给用户')
ok(sp?.parameters?.properties?.ref_images?.description.includes('文件名') && sp?.parameters?.properties?.out_dir?.description.includes(OUT) && sp?.parameters?.properties?.prompts?.description.includes('2~6') && !sp.parameters.properties.prompts.description.includes('归档'), 'a2) ref_images、out_dir、prompts 的参数说明也换了（不再说「归档」）')
const pp = sp?.parameters?.properties ?? {}, dpp = dp.parameters.properties
ok(pp.prompt?.description === dpp.prompt.description && pp.timeout_ms?.description === dpp.timeout_ms.description && sp.parameters.additionalProperties === dp.parameters.additionalProperties && JSON.stringify(Object.keys(pp)) === JSON.stringify(Object.keys(dpp)), 'a3) 其他参数原样，参数表的键没多没少')
ok(ss !== undefined && !ss.description.includes('loggedIn') && ss.description.includes('兔'), 'a4) doubao_status 的说明也换了（不提她看不到的 loggedIn）')
ok(sp.description.includes('打开') && sp.description.includes('二十分钟'), 'a4b) 说了豆包没开时会被打开、几张一起画要等多久')
const hist = sent?.toolHistory?.tools?.find((t) => t.name === 'doubao_paint')
ok(hist?.description === sp?.description, 'a5) toolHistory 里那份也换了（addition-only 发的是它）')
const late = deepFreeze({ provider: 'deepseek-account', messages: talk, tools: [readImage, dp], toolHistory: { tools: [readImage], updates: [{ messageId: 'd1', additions: [dp], removals: [] }] } })
const sentLate = llmHook(late, () => ({ passed: true }))?.forwarded
ok(sentLate?.toolHistory?.tools?.find((t) => t.name === 'doubao_paint')?.description.includes('兔的豆包号') && sentLate.toolHistory.updates.length === 0, 'a6) 中途加进来的 doubao_paint 并进基线（第 29 条）时也是换过的说明')
const changed = { ...dp, description: '新版插件的说明' }
const sentChanged = llmHook(deepFreeze({ provider: 'deepseek-account', messages: talk, tools: [changed], toolHistory: { tools: [changed], updates: [] } }), () => ({ passed: true }))?.forwarded
ok((sentChanged?.tools ?? [changed]).find((t) => t.name === 'doubao_paint').description === '新版插件的说明', 'a7) 插件改版、原文认不出：不换')
const notHers = llmHook(deepFreeze({ provider: 'deepseek-account', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], tools: [dp] }), () => ({ passed: true }))
ok(notHers?.passed === true, 'a8) 别的会话的请求不碰')
const herText = [sp?.description, sp?.parameters?.properties?.ref_images?.description, sp?.parameters?.properties?.out_dir?.description, ss?.description].join('\n')
ok(!herText.includes('他'), 'a9) 给她看的说明里没有「他」')

// b. 执行前补路径、填输出目录；guard 只放该放的
let r = await paint({ prompt: '一只兔', ref_images: ['media_1.jpg'] })
ok(r.args.ref_images[0] === join(MEDIA, 'media_1.jpg') && r.args.out_dir === OUT && r.refused === undefined, 'b) QQ 的图只写文件名：补成完整路径，输出目录填好，放行')
r = await paint({ prompt: '一只兔', ref_images: ['[图片:media_1.jpg]'] })
ok(r.args.ref_images[0] === join(MEDIA, 'media_1.jpg') && r.refused === undefined, 'b2) 带「[图片:…]」外壳的也认')
r = await paint({ prompt: '改', ref_images: ['doubao-a.png'] })
ok(r.args.ref_images[0] === join(OUT, 'doubao-a.png') && r.refused === undefined, 'b3) 她画过的图只写文件名：补成完整路径')
r = await paint({ prompt: '改', ref_images: [join(OUT, 'doubao-a.png'), join(MEDIA, 'media_1.jpg')] })
ok(r.refused === undefined, 'b4) 完整路径、两张都放行')
r = await paint({ prompt: '改', ref_images: [join(FISHROOT, 'events.jsonl')] })
ok(typeof r.refused === 'string' && r.refused.includes('只收图片'), 'b5) ~/.dsh-fish 的账本：不交给豆包')
r = await paint({ prompt: '改', ref_images: [join(FISHROOT, 'ledger.png')] })
ok(typeof r.refused === 'string' && r.refused.includes('只收 QQ'), 'b6) ~/.dsh-fish 里 home 以外的图片也不行')
r = await paint({ prompt: '改', ref_images: [join(FISH, 'pic.png')] })
ok(typeof r.refused === 'string', 'b7) home 里别的图：不收（只收 QQ 的图和画过的图）')
r = await paint({ prompt: '改', ref_images: [join(ELSE, 'x.png')] })
ok(typeof r.refused === 'string', 'b8) 别处的图：不收')
r = await paint({ prompt: '改', ref_images: [join(MEDIA, 'note.txt')] })
ok(typeof r.refused === 'string' && r.refused.includes('只收图片'), 'b9) 媒体目录里不是图片的：不收')
r = await paint({ prompt: '改', ref_images: ['media_404.jpg'] })
ok(typeof r.refused === 'string' && r.refused.includes('找不到这张图'), 'b10) 找不到的文件名：说找不到')
r = await paint({ prompt: '改', ref_images: [MEDIA + sep + '..' + sep + 'onebot' + sep + 'media_1.jpg'] })
ok(r.args.ref_images[0].includes('..') && r.refused === undefined, 'b11) 字面带 .. 但落在媒体目录里：放行')
r = await paint({ prompt: '改', ref_images: [MEDIA + sep + '..' + sep + '..' + sep + '..' + sep + 'fish' + sep + 'ledger.png'] })
ok(r.args.ref_images[0].includes('..') && typeof r.refused === 'string' && r.refused.includes('只收 QQ'), 'b12) 字面带 .. 从媒体目录出去到 ~/.dsh-fish 的图片：不收（拦在目录，不是扩展名）')
r = await paint({ prompt: '画', out_dir: join(FISHROOT, 'x') })
ok(typeof r.refused === 'string' && r.refused.includes(OUT), 'b13) out_dir 填到别处：不收，告诉她图存哪')
r = await paint({ prompt: '画', out_dir: OUT })
ok(r.refused === undefined && r.args.out_dir === OUT, 'b14) out_dir 填的就是那个目录：放行')
r = await paint({ prompt: '', prompts: ['1', '2', '3', '4', '5', '6', '7'] })
ok(typeof r.refused === 'string' && r.refused.includes('6'), 'b15) 一次 7 张：不收')
r = await paint({ prompts: ['1', '2', '3', '4', '5', '6'] })
ok(r.refused === undefined, 'b16) 6 张：放行')
r = await paint({ prompts: ['只有一条'] })
ok(r.args.prompt === '只有一条' && r.refused === undefined, 'b17) prompts 只给一条、没给 prompt：补成 prompt（插件本来会报错）')
r = await paint({ prompt: '原来的', prompts: ['另一条'] })
ok(r.args.prompt === '原来的', 'b18) prompt 本来有：不动')
r = await paint({ prompt: '画', ref_images: ['media_1.jpg'] }, other)
ok(r.args.ref_images[0] === 'media_1.jpg' && r.args.out_dir === undefined && r.refused === undefined, 'b19) 别的会话：参数不动、guard 不管')
r = await paint({ prompt: '画', ref_images: [join(FISHROOT, 'events.jsonl')] }, other)
ok(r.refused === undefined, 'b20) 别的会话不归这里管（第 34 条只管她的工作区）')
{
  const frozen = { name: 'doubao_paint', arguments: Object.freeze({ prompt: '画', ref_images: ['media_1.jpg'] }), agent: main }
  Object.freeze(frozen)
  let threw = false
  try { await pre(frozen) } catch { threw = true }
  ok(!threw && frozen.arguments.ref_images[0] === 'media_1.jpg', 'b21) 宿主连 exec 也冻结了：不抛错，留原样')
  ok(typeof guard(frozen) === 'string', 'b22) 那时 guard 看到的是没补的文件名：拦下，不会把相对路径交给插件')
}
r = await paint({ prompt: '画', ref_images: [42] })
ok(typeof r.refused === 'string', 'b23) ref_images 里不是字符串：不收')
const strExec = { name: 'doubao_paint', arguments: JSON.stringify({ prompt: '画', ref_images: [join(FISHROOT, 'events.jsonl')] }), agent: main }
ok(typeof guard(strExec) === 'string', 'b24) 参数是 JSON 字符串时 guard 也认')

// c. 执行后：没开调试端口那句换掉；别的照旧
const errResult = (message) => ({ isError: true, error: { message }, content: [{ type: 'text', text: 'Error: ' + message }] })
const noPort = '豆包正在运行，但没有开调试端口（不是插件启动的实例）。\n请先完全退出豆包（托盘图标右键 → 退出，或在任务管理器结束 Doubao.exe），然后重试——\n插件会用 "C:\\x\\Doubao.exe" --remote-debugging-port=9225 自动拉起它。'
let d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult(noPort))
const dText = JSON.stringify(d.feedback ?? d.content ?? '')
ok(d.kind === 'block' && dText.includes('兔正在用') && !dText.includes('Doubao.exe') && !dText.includes('任务管理器') && !dText.includes('退出'), 'c) 「没开调试端口」：换成说明，不再教人结束 Doubao.exe')
ok(!dText.includes('他'), 'c2) 换上的话里没有「他」')
d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult('豆包生成超时（>210s）'))
ok(d.kind === 'accept' && d.feedback === undefined && d.content === undefined, 'c3) 别的报错原样')
d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, { isError: false, value: { files: ['x'], urls: [], seconds: 1 }, content: [] })
ok(d.kind === 'accept' && d.content === undefined, 'c4) 画成了：不动')
d = await post({ name: 'doubao_paint', arguments: {}, agent: other }, errResult(noPort))
ok(d.kind === 'accept' && d.feedback === undefined, 'c5) 别的会话：不换')
d = await post({ name: 'doubao_status', arguments: {}, agent: main }, { isError: false, value: { cdpAlive: false, port: 9225, appExe: 'x', appExeExists: true, chatPageFound: false, loggedIn: false, hint: '…需要先完全退出豆包）。' }, content: [{ type: 'text', text: '…需要先完全退出豆包）。' }] })
const sText = JSON.stringify(d.content ?? '')
ok(d.kind === 'accept' && sText.includes('兔正在用') && !sText.includes('完全退出'), 'c6) doubao_status 连不上时的说明也换了')
d = await post({ name: 'doubao_status', arguments: {}, agent: main }, { isError: false, value: { cdpAlive: true, port: 9225, hint: '豆包在线，可以生图' }, content: [{ type: 'text', text: '豆包在线，可以生图' }] })
ok(d.kind === 'accept' && d.content === undefined, 'c7) 连得上时不动')
await sleep(30)

// d. qqbot_send_file 也收她画的图
const send = registered.get('qqbot_send_file')
ok(send !== undefined && send.description.includes('doubao_paint') && send.description.includes('send_meme') && send.description.includes('absPath'), 'd) 发图工具的说明写了画的图（表情包那半照旧）')
b.segs = []
let ms = await send.execute({ file_path: join(OUT, 'doubao-a.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok && b.segs.length === 1 && b.segs[0].segments[0].data.file.startsWith('base64://'), 'd2) 画的图（完整路径）发得出去')
ms = await send.execute({ file_path: 'doubao-a.png', chat: 'qq:private:111111111' }, { agent: main })
ok(ms.ok && b.segs.length === 2 && b.segs[1].chatId === 'private:111111111', 'd3) 只写文件名也认')
ms = await send.execute({ file_path: join(OUT, 'doubao-big.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok, 'd4) 画的图 11MB：发得出去（表情包的上限是 10MB）')
ms = await send.execute({ file_path: join(OUT, 'doubao-huge.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok && ms.message.includes('太大'), 'd5) 21MB：太大')
ms = await send.execute({ file_path: join(FISH, 'pic.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok && ms.message.includes('doubao_paint'), 'd6) home 里别的图：不发')
ms = await send.execute({ file_path: join(ELSE, 'x.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok, 'd7) 别处的图：不发')
ms = await send.execute({ file_path: OUT + sep + '..' + sep + 'onebot' + sep + 'media_1.jpg', chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok, 'd8) 字面带 .. 从画图目录出去：不发')
ms = await send.execute({ file_path: join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok && ms.message === '已作为 QQ 图片发出。', 'd9) 表情包照旧')
await sleep(30)
const st = status()
ok(st.doubao?.sent === 3 && st.memeSent === 1, `d10) 状态里分开记：画的图 ${st.doubao?.sent}、表情包 ${st.memeSent}`)
ok(st.doubao?.refused >= 10 && st.doubao?.noPort === 1 && st.doubao?.paint >= 3, `d11) 状态记了拦下 ${st.doubao?.refused}、没端口 ${st.doubao?.noPort}、调用 ${st.doubao?.paint}`)
ok(!existsSync(join(FISH, 'doubao-images')), 'd12) 她的 home 里没多出 doubao-images')

// e. 假图、数据流路径、out_dir 和 prompts 的怪写法
writeFileSync(join(MEDIA, 'fake.png'), 'this is text')
writeFileSync(join(OUT, 'doubao-fake.png'), 'this is text')
r = await paint({ prompt: '改', ref_images: [join(MEDIA, 'fake.png')] })
ok(typeof r.refused === 'string' && r.refused.includes('只收图片'), 'e) 扩展名是 .png、内容不是图：不收')
r = await paint({ prompt: '改', ref_images: [join(MEDIA, 'media_1.jpg') + ':s'] })
ok(typeof r.refused === 'string', 'e2) NTFS 数据流路径：不收')
r = await paint({ prompt: '画', out_dir: false })
ok(r.args.out_dir === OUT && r.refused === undefined, 'e3) out_dir 给 false：填成画图目录（插件本来会退回她 home）')
r = await paint({ prompt: '画', out_dir: 0 })
ok(r.args.out_dir === OUT && r.refused === undefined, 'e4) out_dir 给 0：同上')
r = await paint({ prompts: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })
ok(typeof r.refused === 'string' && r.refused.includes('10'), 'e5) prompts 给 10 个数字：按插件的数法是 10 张，不收')
r = await paint({ prompts: ['兔', 2, 3, 4, 5, 6, 7] })
ok(typeof r.refused === 'string' && r.refused.includes('7'), 'e6) 一条字加六个数字：7 张，不收')
r = await paint({ prompts: [' ', '兔'] })
ok(r.args.prompt === '兔' && r.refused === undefined, 'e7) 只有一条有字：补成 prompt')
{
  const frozen = { name: 'doubao_paint', arguments: Object.freeze({ prompt: '画' }), agent: main }
  Object.freeze(frozen)
  await pre(frozen)
  const why = guard(frozen)
  ok(typeof why === 'string' && why.includes('桥'), 'e8) 宿主连 exec 也冻结、输出目录填不上：拦下，不让插件退回她 home')
}

// f. guard 拦下的那次也走 post-execute：不计数、不换话
await send.execute({ file_path: join(OUT, 'doubao-a.png'), chat: 'qq:group:987654321' }, { agent: main })
const s1 = status().doubao ?? {}
{
  const exec = { name: 'doubao_paint', arguments: Object.freeze({ prompt: '改', ref_images: [join(FISHROOT, 'ledger.png')] }), agent: main }
  await pre(exec)
  const why = guard(exec)
  const dd = await post(exec, errResult(why))
  ok(typeof why === 'string' && dd.kind === 'accept' && dd.feedback === undefined, 'f) 拦下的那次：post-execute 不换话')
}
await send.execute({ file_path: join(OUT, 'doubao-a.png'), chat: 'qq:group:987654321' }, { agent: main })
const s2 = status().doubao ?? {}
ok(s2.paint === s1.paint && s2.failed === s1.failed && s2.refused === s1.refused + 1, `f2) 拦下的那次只记 refused（paint ${s1.paint}→${s2.paint}，refused ${s1.refused}→${s2.refused}）`)

// k. QQ 聊天自己的会话里有 qq_send_image：画的图拷进 onebot 的发件目录再发，上限照 onebot 的 8MB
const viaOnebot = []
qqSendImage = { execute: async (args) => { viaOnebot.push(args) } }
ms = await send.execute({ file_path: join(OUT, 'doubao-a.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok && viaOnebot.length === 1 && String(viaOnebot[0].sources[0]).includes('meme-outbox'), 'k) 有 qq_send_image：画的图拷进 meme-outbox 交给它')
ms = await send.execute({ file_path: join(OUT, 'doubao-big.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok && ms.message.includes('8MB') && viaOnebot.length === 1, 'k2) 这条路超过 8MB：不发，说清楚')
ms = await send.execute({ file_path: join(OUT, 'doubao-fake.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok && ms.message.includes('不是图片'), 'k3) 画图目录里内容不是图的：不发')
qqSendImage = undefined

// l. doubao_status：程序路径也找不到
d = await post({ name: 'doubao_status', arguments: {}, agent: main }, { isError: false, value: { cdpAlive: false, port: 9225, appExe: 'D:/x.exe', appExeExists: false, chatPageFound: false, loggedIn: false, hint: '找不到豆包主程序：D:/x.exe（请在插件配置 appExe 里改成实际路径）' }, content: [{ type: 'text', text: '找不到豆包主程序' }] })
const lText = JSON.stringify(d.content ?? '')
ok(lText.includes('兔那边') && !lText.includes('appExe'), 'l) 程序路径找不到：说这得兔那边弄，不叫她改配置')

// n. 核查（第二轮）补的
ms = await send.execute({ file_path: join(OUT, 'doubao-a.png') + ':evil.png', chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok, 'n) 发 QQ：画图目录里文件的数据流路径不发')
ms = await send.execute({ file_path: 'doubao-a.png:evil.png', chat: 'qq:group:987654321' }, { agent: main })
ok(!ms.ok, 'n2) 只写文件名的数据流路径也不发')
d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult('找不到豆包主程序：D:/Doubao/app/Doubao.exe\n请在插件设置里配置 doubaoAppExe'))
const nText = JSON.stringify(d.feedback ?? '')
ok(d.kind === 'block' && nText.includes('兔那边') && !nText.includes('doubaoAppExe'), 'n3) 插件找不到豆包程序：换成「这得兔那边弄」，不叫她改配置')

// p. 报错里的豆包页面文字。桥第 47 条把这道兜底删了（插件 0.5.1-local.1 起自己不带页面文字，只报命中的词）：
//    这一组改成断言桥原样交给她；「可以重启豆包后再试」那句照旧换（p6、p7）。
{
  d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult('豆包没有返回图片。等待超时。\n页面尾部文本：国宴预约指南\n一起做面包\n简单的小画'))
  const pText = JSON.stringify(d.feedback ?? '')
  ok(d.kind === 'accept' && d.feedback === undefined && d.content === undefined && pText === '""', 'p) 报错原样交给她（第 47 条：桥不再删页面文字，插件 0.5.1-local.1 起自己不带）')
  d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult('豆包没有返回图片。页面提示：日常问候与薯片话题\n洪水清的危害 生成失败'))
  const p2 = JSON.stringify(d.feedback ?? '')
  ok(d.kind === 'accept' && d.feedback === undefined && d.content === undefined, 'p2) 「页面提示：」那句也原样（第 47 条）')
  d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult('豆包没有返回图片。页面提示：额度不足'))
  ok(d.kind === 'accept' && d.feedback === undefined && d.content === undefined, 'p3) 「页面提示：额度不足」这种短词原样')
  // 0.5.1 批量回执的真实形状：error 直接是页面尾部 200 字（没有标记）；回执由插件自己的 render 拼
  const render = painterTools.get('doubao_paint').output.render
  const bv = { files: ['C:/x/doubao-b2.png'], urls: [], seconds: 30, batch: [
    { index: 0, prompt: '兔', files: [], error: '一起做面包\n披萨送达\n人民大会堂国宴预约指南\nAI 生成可能有误 请核实' },
    { index: 1, prompt: '狗', files: ['C:/x/doubao-b2.png'], error: '' },
    { index: 2, prompt: '鸟', files: [], error: '等待超时' },
    { index: 3, prompt: '鱼', files: [], error: '额度用完，未执行' },
    { index: 4, prompt: '虎', files: [], error: '日常问候 生成失败 薯片' },
    { index: 5, prompt: '兔', files: [], error: '生成失败 一起做面包 披萨送达' },
    { index: 6, prompt: '龙', files: [], error: '页面脚本异常: TypeError: x is undefined\n    at eval (eval at foo)' },
    { index: 7, prompt: '蛇', files: [], error: '消息没发出去：豆包可能卡住了（上一条还在生成，或参考图还没传完）。已经重新加载了豆包页面、清掉了没发出去的草稿，可以直接再试一次；反复出现的话，豆包那边需要有人看一眼。' },
  ] }
  d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, { isError: false, value: bv, content: render({}, bv) })
  const fb = d.value?.batch ?? []
  ok(d.kind === 'accept' && d.value === undefined && fb.length === 0, 'p4) 批量回执（0.5.1 真实形状）：每条 error 原样（第 47 条：桥不再换页面字、不再截第一行），没有「重启豆包」那句就不改回执')
  const p4 = JSON.stringify(d.value ? render({}, d.value) : '')
  ok(p4 === '""', 'p4b) 批量回执里没有「重启豆包」那句：不重画（第 47 条，每条 error 原样，插件自己的异常原文也原样）')
  await send.execute({ file_path: join(OUT, 'doubao-a.png'), chat: 'qq:group:987654321' }, { agent: main })
  const sp = status().doubao ?? {}
  ok(String(sp.lastError).includes('额度不足') && sp.pageTextDropped === undefined, `p5) 状态里记插件报错的原文（第 47 条，不再有 pageTextDropped：${sp.pageTextDropped}）`)
  // 桥第 40 条：本地补丁版 0.5.1-local.2（上游 PR #3 的 3ffeb41），批量模式 item.error 里多了插件自己的两句（原文照 3ffeb41 的 lib/bridge.mjs）
  if (/^const DOUBAO_RESTART_SEEN = /m.test(readFileSync(pluginPath, 'utf8'))) { // 看代码，不看头注释
    const lost = '发送后找不到豆包输入框，没法确认消息发出去了（可能页面结构变了，或豆包没停在聊天页）。已经重新加载了豆包页面，可以再试一次；反复出现的话，豆包那边需要有人看一眼。'
    const noUpload = '没法上传参考图：拦不下系统的文件选择框（Page.setInterceptFileChooserDialog 失败），页面上也没有现成的文件上传框；去点「上传文件或图片」会弹出系统对话框把流程卡住，所以没点。可以重启豆包后再试。'
    const bv6 = { files: [], urls: [], seconds: 10, batch: [
      { index: 0, prompt: '兔', files: [], error: lost.slice(0, 300) },
      { index: 1, prompt: '狗', files: [], error: noUpload.slice(0, 300) },
      { index: 2, prompt: '鸟', files: [], error: '日常问候与薯片话题\n发送后找不到豆包输入框' },
    ] }
    d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, { isError: false, value: bv6, content: render({}, bv6) })
    const fb6 = d.value?.batch ?? []
    // 桥第 41 条：「没法上传参考图」末尾那句「可以重启豆包后再试。」换成桥的说法（豆包是兔在用的程序），别的原样
    const noUploadTrue = noUpload.replace('可以重启豆包后再试。', '豆包要不要重开是兔的事。')
    ok(d.kind === 'accept' && fb6[0]?.error === lost && fb6[1]?.error === noUploadTrue && fb6[2]?.error === bv6.batch[2].error, 'p6) 3ffeb41 的两句新报错（发送后找不到输入框、没法上传参考图）给她；「可以重启豆包后再试」换成「豆包要不要重开是兔的事」，别的原样（第 47 条：第三条也原样）')
    // 状态只在有些事件上写：建一个别处的 agent，桥会立即写一次
    let flushN = 0
    const written = () => { l['agent/created'].forEach((fn) => fn({ agent: { session: { id: `flush-${++flushN}`, header: { cwd: ELSE } }, ctx: { tools: { ...tools, restrict: () => () => {} }, on: () => {} } } })); return status() }
    const restartBefore = written().doubao?.restartLine ?? 0
    d = await post({ name: 'doubao_paint', arguments: {}, agent: main }, errResult(noUpload))
    const p7 = (d.feedback ?? []).map((b) => b?.text ?? '').join('')
    ok(d.kind === 'block' && p7.includes('没法上传参考图：拦不下系统的文件选择框') && p7.includes('所以没点。豆包要不要重开是兔的事。') && !p7.includes('重启豆包'), `p7) 单张的报错里那句也换掉，别的原样（${p7.slice(-40)}）`)
    const restartAfter = written().doubao?.restartLine ?? 0
    ok(restartAfter - restartBefore === 1 && restartBefore >= 1, `p8) 换了几次记在 status.doubao.restartLine（${restartBefore} → ${restartAfter}）`)
  } else console.log('  (这份桥不认 3ffeb41 的两句报错，p6 跳过)')
}

// m. 她看到的拒绝理由
ok(reasons.length >= 12, `m) 收集到 ${reasons.length} 条拒绝理由`)
const odd = reasons.filter((x) => !x.startsWith('这次没画') || x.includes('他'))
ok(odd.length === 0, `m2) 都以「这次没画」开头、没有「他」${odd.length ? '：' + odd.join(' | ') : ''}`)
