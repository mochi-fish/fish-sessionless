// 第 55 条：群表情包消息一进来马上看送给她的「[表情包:路径]」。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { need } from './_lib/upstream.mjs'
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 24 条：表情包的标记、收图、send_meme 的结果和说明。归一化用真的 onebot 代码，假的只有桥和宿主。
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> node case-sticker.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
// 假下载的图放的目录要像这台系统的绝对路径：Linux 上「C:/」开头的不算绝对路径，桥（shortMedia）会当它不是本机的图，表情包只留「[表情包]」
const FAKE_DIR = process.platform === 'win32' ? 'C:/fake/' : '/fake/'
rmSync(tmp, { recursive: true, force: true })
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const realLib = pathToFileURL((need('ONEBOT_LIB'))).href
const MEDIA = join(DSH, 'media', 'onebot')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
writeFileSync(join(lib, 'chat.js'), `export { groupAllowed } from '${realLib}/chat.js'\n`)
writeFileSync(join(lib, 'inbound.js'), `export { normalizeOneBot11 } from '${realLib}/inbound.js'\n`)
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.downloads = 0; this.dispatched = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'], adminUsers: [] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  // 和真的一样：@ 判定之后才 buildBody，然后交给 dispatchFollowup
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; const body = await this.buildBody(m.text, m.media, m.chatId); await this.dispatchFollowup(m.chatId, body, 'member', m.nickname) }",
  '  async dispatchFollowup (chatId, text) { this.dispatched.push({ chatId, text }) }',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  // 和真的 InboundPipeline.buildBody 一样：逐个 ref 换第一个占位
  "  async buildBody (text, media) { let out = text; for (const r of media) { if (r.kind !== 'image') continue; this.downloads += 1; const i = out.indexOf('[图片]'); if (i >= 0 && r.file !== 'broken') out = out.slice(0, i) + '[图片:" + FAKE_DIR + "' + (r.file ?? 'mface') + ']' + out.slice(i + 4) } return out }",
  '  async sendSegments (chatId, segments) { this.segs = (this.segs ?? []).concat([{ chatId, segments }]); return 1 }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), '{}')
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40, 7)])
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 9)])
writeFileSync(join(MEDIA, 'media_1.gif'), GIF)
writeFileSync(join(MEDIA, 'media_2.jpg'), PNG) // 扩展名和内容不符：onebot 真的会这样存
writeFileSync(join(MEDIA, 'note.txt'), 'not an image')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const fetched = []
const stubFetch = async (input) => { fetched.push(String(input?.url ?? input)); return new Response('real', { status: 200 }) }
globalThis.fetch = stubFetch

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { normalizeOneBot11 } = await import(`${realLib}/inbound.js`)
const b = new ChatBridge(); b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const other = { session: { id: 'other', header: { cwd: join(tmp, 'elsewhere') } } }

let mid = 100
const T0 = Math.floor(Date.now() / 1000)
const groupEv = (uid, nick, message) => ({ post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 123456789, group_id: 987654321, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, card: nick } })
const privateEv = (uid, message) => ({ post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: 123456789, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: '私聊的人' } })
const num = (file) => ({ type: 'image', data: { file, url: 'http://q/' + file, sub_type: 1 } })
const str = (file) => ({ type: 'image', data: { file, url: 'http://q/' + file, sub_type: '1' } })
const plain = (file) => ({ type: 'image', data: { file, url: 'http://q/' + file, sub_type: 0 } })
const mface = { type: 'mface', data: { url: 'http://q/m.gif', summary: '[喵喵]', emoji_id: '1' } }
const at = { type: 'at', data: { qq: '123456789' } }
const text = (t) => ({ type: 'text', data: { text: t } })
const say = async (uid, nick, message) => { const m = normalizeOneBot11(groupEv(uid, nick, message)); if (m === null) throw new Error('真的 normalize 返回 null'); await b.processInbound(m) }
const latest = () => prompts.at(-1)?.content?.[0]?.text ?? ''

// 这是修之前的根因；哪天上游修了这条会变，到时候看 b1
const raw = normalizeOneBot11(groupEv(111, '甲', [num('s0.gif')]))
console.log(`  (真的 onebot：数字 sub_type 归一化成 text=${raw.text} media=${raw.media.length})`)

// a. 没 @ 她的群消息：只下载一份、标成表情包
await say(111, '甲', [num('s1.gif')])
await say(222, '乙', [plain('p1.jpg')])
await say(333, '丙', [str('s2.gif')])
b.downloads = 0
await say(444, '丁', [at, text(' 看')])
let st = latest()
ok(st.includes('甲：[表情包:' + FAKE_DIR + 's1.gif]'), 'a) 数字 sub_type 的群表情包标成「[表情包:路径]」')
ok(st.includes('乙：[图片:' + FAKE_DIR + 'p1.jpg]'), 'a2) 普通图还是「[图片:路径]」')
ok(st.includes('丙：[表情包:' + FAKE_DIR + 's2.gif]'), 'a3) 字符串 sub_type 的也一样')
ok(b.downloads === 3, `a4) 三张图只下载三次，表情包不再下两份（${b.downloads}）`)

// b. 顺序：图、表情包、字混着
await say(111, '甲', [text('前'), plain('p2.jpg'), num('s3.gif'), text('后'), plain('p3.jpg')])
await say(444, '丁', [at, text(' 再看')])
st = latest()
ok(st.includes('甲：前[图片:' + FAKE_DIR + 'p2.jpg][表情包:' + FAKE_DIR + 's3.gif]后[图片:' + FAKE_DIR + 'p3.jpg]'), 'b) 图和表情包混着发：各归各的位置')

// c. 商城表情
await say(555, '戊', [mface])
await say(444, '丁', [at, text(' 三看')])
st = latest()
ok(st.includes('戊：[表情包:' + FAKE_DIR + 'mface]'), 'c) 商城表情下载好、标成表情包')

// d. @ 她的那条、私聊
b.dispatched.length = 0; prompts.length = 0
await say(444, '丁', [at, text(' 这个'), num('s4.gif')])
let body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[表情包:') && body.includes('s4.gif') && !body.includes('[图片:' + FAKE_DIR + 's4.gif'), 'd) @ 她的那条里的表情包也标对')
prompts.length = 0; b.dispatched.length = 0
await say(444, '丁', [at, text(' 这个'), mface])
body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[表情包:') && !body.includes('[mface]'), 'd2) @ 她的那条里的商城表情也有图')
prompts.length = 0; b.dispatched.length = 0
await b.processInbound(normalizeOneBot11(privateEv(111111111, [num('s5.gif'), text(' 嘿')])))
body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[表情包:') && body.includes('s5.gif'), 'd3) 私聊的表情包也标对')
prompts.length = 0; b.dispatched.length = 0
await b.processInbound(normalizeOneBot11(privateEv(111111111, [plain('p9.jpg')])))
body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[图片:') && body.includes('p9.jpg') && !body.includes('[表情包'), 'd4) 私聊的普通图不动')

prompts.length = 0; b.dispatched.length = 0
await say(444, '丁', [at, text(' 这个'), num('broken'), plain('p8.jpg')])
body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[表情包][图片:' + FAKE_DIR + 'p8.jpg]'), 'd5) 表情包下载失败、普通图成功：标签不错位')
prompts.length = 0; b.dispatched.length = 0
await say(444, '丁', [at, text(' [图片:abc] '), num('s7.gif')])
body = latest() + JSON.stringify(b.dispatched)
ok(body.includes('[图片:abc]') && body.includes('[表情包:' + FAKE_DIR + 's7.gif]'), 'd6) 有人打字打了「[图片:xxx]」：真表情包还是标对')

// e. 占位对不上（有人打字打了 [图片]）、下载失败
await say(111, '甲', [text('[图片]'), num('s6.gif')])
await say(111, '甲', [num('broken')])
await say(444, '丁', [at, text(' 四看')])
st = latest()
ok(st.includes('甲：') && !/undefined/.test(st), 'e) 有人打字打了「[图片]」不出错')
ok(st.includes('甲：[表情包]'), 'e2) 下载失败的表情包留「[表情包]」')
await say(111, '甲', [text('[图片]'), mface])
await say(444, '丁', [at, text(' 五看')])
st = latest()
ok(st.includes('甲：[图片][表情包:' + FAKE_DIR + 'mface]'), 'e3) 占位对不上时商城表情的图不丢')
// 只有链接的表情包（0.9.17 的文字就是这条链接）
await say(555, '链接', [{ type: 'image', data: { url: 'http://q/urlonly.gif?rkey=secret', sub_type: 1 } }])
await say(444, '丁', [at, text(' 六看')])
st = latest()
ok(!st.includes('rkey=secret'), 'm1) 链接不进她的上下文')
ok(new RegExp(String.raw`链接：\[表情包:` + FAKE_DIR + String.raw`[^\]]+\]`).test(st), 'm1b) 下载好，标成表情包')
// 别人打的「[表情包:abc]」不算占位
await say(556, '打字的', [text('[表情包:abc] '), num('m2.gif')])
await say(444, '丁', [at, text(' 七看')])
st = latest()
ok(st.includes('打字的：[表情包] [表情包:' + FAKE_DIR + 'm2.gif]'), 'm2) 打字的不算占位，真的表情包标对')
// 商城表情和普通图一起
await say(557, '商城', [mface, plain('m3.jpg')])
await say(444, '丁', [at, text(' 八看')])
st = latest()
ok(st.includes('商城：[表情包:' + FAKE_DIR + 'mface][图片:' + FAKE_DIR + 'm3.jpg]'), 'm3) 商城表情和普通图：各归各的位置')
// 商城表情没链接
await say(558, '无链接', [{ type: 'mface', data: { summary: '[开心]' } }])
await say(444, '丁', [at, text(' 九看')])
st = latest()
ok(st.includes('无链接：[表情包'), 'm4) 商城表情没链接：标成表情包，不崩')
// 引用里的表情包：上游写在归一化之后，桥只能在送她之前换
writeFileSync(join(MEDIA, 'media_keep.gif'), 'x')
await say(444, '丁', [at, text(' 引用 [表情包:QQFILE.jpg] [表情包:https://q/x?rkey=quoted] [表情包:media_keep.gif]')])
st = latest()
ok(!st.includes('QQFILE') && !st.includes('rkey=quoted'), 'm6) 引用里 QQ 的文件名和链接不给她')
ok(st.includes('[表情包:media_keep.gif]'), 'm6b) 本机真有的文件名留着')
// 同一条连着发两张一样的
await say(559, '两张', [num('m5.gif'), num('m5.gif')])
await say(444, '丁', [at, text(' 十看')])
st = latest()
ok(new RegExp(String.raw`两张：\[表情包:` + FAKE_DIR + String.raw`m5\.gif\]\[表情包:` + FAKE_DIR + String.raw`m5\.gif\]`).test(st), 'm5) 同名的两张都认')

// f. learn_meme：填文件名
const pre = l['tools/pre-execute'][0]
const argsOf = async (imageUrl) => { const exec = { name: 'learn_meme', arguments: Object.freeze({ imageUrl }), agent: main }; await pre(exec, async () => 'next'); return exec.arguments.imageUrl }
const LOCAL = 'http://local-bridge.invalid/meme/'
ok(await argsOf('media_1.gif') === LOCAL + 'media_1.gif', 'f) 只填文件名：换成本地地址')
ok(await argsOf('[表情包:media_1.gif]') === LOCAL + 'media_1.gif', 'f2) 带「[表情包:…]」外壳也行')
ok(await argsOf('[图片:media_2.jpg]') === LOCAL + 'media_2.jpg', 'f3) 带「[图片:…]」外壳也行')
ok(await argsOf(join(MEDIA, 'media_1.gif')) === LOCAL + 'media_1.gif', 'f4) 完整路径也行')
ok(await argsOf('https://example.com/a.png') === 'https://example.com/a.png', 'f5) 本来就是链接的不动')
ok(await argsOf('nosuch.gif') === 'nosuch.gif', 'f6) 哪儿都没有的不动，让 learn_meme 自己报')
const readArg = async (file_path) => { const exec = { name: 'read_image', arguments: Object.freeze({ file_path }), agent: main }; await pre(exec, async () => 'next'); return exec.arguments.file_path }
ok(await readArg('media_1.gif') === join(MEDIA, 'media_1.gif'), 'f7) read_image 只给文件名：补成完整路径（参数是冻结的）')
ok(await readArg(join(MEDIA, 'media_1.gif')) === join(MEDIA, 'media_1.gif'), 'f8) read_image 给完整路径的不动')
ok((await readArg(join(MEDIA, 'media_2.jpg'))) === join(MEDIA, 'media_2.jpg'), 'f9) read_image 扩展名不对：不再换副本路径（第 47 条，onebot 0.9.19 起下载后自己改扩展名），原样交下去')
{
  const frozen = { name: 'learn_meme', arguments: Object.freeze({ imageUrl: 'media_1.gif' }), agent: main }
  Object.freeze(frozen)
  await pre(frozen, async () => 'next')
  ok(frozen.arguments.imageUrl === 'media_1.gif', 'f10) 宿主要是连 exec 也冻结了：不抛错，留原样（status.execArgFailed 会记）')
}

// g. 接住本地地址的 fetch：dsh-meme 用的就是这几步
let res = await fetch(LOCAL + 'media_1.gif', { signal: AbortSignal.timeout(15000), redirect: 'follow' })
let bytes = Buffer.from(await res.arrayBuffer())
ok(res.ok && res.headers.get('content-type') === 'image/gif' && bytes.equals(GIF), 'g) 读得到本地的图，字节和类型都对')
res = await fetch(LOCAL + 'media_2.jpg')
ok(res.ok && res.headers.get('content-type') === 'image/png', 'g2) 扩展名不对的按内容给类型')
ok((await fetch(LOCAL + 'note.txt')).status === 404, 'g3) 不是图片的不给')
ok((await fetch(LOCAL + encodeURIComponent('../../secret.png'))).status === 404, 'g4) 媒体目录外的不给')
ok((await fetch(LOCAL + 'nosuch.gif')).status === 404, 'g5) 不存在的 404')
fetched.length = 0
res = await fetch('https://example.com/x.png')
ok(fetched[0] === 'https://example.com/x.png' && await res.text() === 'real', 'g6) 别的地址原样走原来的 fetch')
res = await fetch(new URL('https://example.com/y.png'))
ok(fetched[1] === 'https://example.com/y.png', 'g7) URL 对象也原样走')

// h. send_meme 的结果
const post = l['tools/post-execute'][0]
const hits = [{ caption: '早上好挥手', path: 'C:\\a\\z.jpg', absPath: 'C:\\a\\z.jpg', library: 'x' }, { caption: '抱枕头睡觉', path: 'C:\\a\\s.jpg', absPath: 'C:\\a\\s.jpg', library: 'x' }]
const msg = '情绪 daily 随机 2 张。看 caption 贴就发;不满意再 search 同一 tag 换一批(可加大 limit)。发图:把下面某一行的 [表情: ...] 整段原样写进回复(描述抄候选原文)。\n1. [表情: 早上好挥手]\n2. [表情: 抱枕头睡觉]'
const runPost = (name, agent, value, extra = {}) => post({ name, agent, arguments: extra.args ?? {} }, { value, content: [{ type: 'text', text: String(value?.message ?? '') }], isError: extra.isError }, async () => extra.decision ?? { kind: 'accept' })
let d = await runPost('send_meme', main, { ok: true, hits, message: msg })
const text0 = d.content?.[0]?.text ?? ''
ok(text0.startsWith('情绪 daily 随机 2 张。') && text0.includes('1. 早上好挥手 | absPath: C:\\a\\z.jpg') && text0.includes('2. 抱枕头睡觉 | absPath: C:\\a\\s.jpg') && text0.includes('qqbot_send_file'), 'h) 她的 send_meme 结果带上 absPath')
ok(!text0.includes('[表情:') && !text0.includes('贴就发'), 'h2) 不再讲网页聊天的写法')
d = await runPost('send_meme', other, { ok: true, hits, message: msg })
ok(d.content === undefined, 'h3) 别的会话不动')
d = await runPost('send_meme', main, { ok: true, hits, message: '主动发图档位为「关闭」:不要主动发。' + msg })
ok(d.content === undefined, 'h4) 面板里关了主动发：用插件原文')
d = await runPost('send_meme', main, { ok: true, hits, message: '情绪 x 随机 2 张。当前发送方式是「图片」:挑好图就必须真的发出去。发图:x' })
ok(d.content === undefined, 'h4b) 面板设了图片模式：用插件原文')
d = await runPost('send_meme', main, { ok: true, hits: [{ tag: 'x', caption: 'y', library: 'z' }], message: '发图:当前发送方式是「纯文字」' })
ok(d.content === undefined, 'h5) 纯文字模式没有路径：用插件原文')
d = await runPost('send_meme', main, { ok: false, message: '没找到' })
ok(d.content === undefined, 'h6) 没找到的原样')
d = await runPost('send_meme', main, { ok: true, hits, message: msg }, { decision: { kind: 'block', feedback: [] } })
ok(d.kind === 'block', 'h7) 别的钩子拦了就不动')
d = await runPost('send_meme', main, { ok: true, hits, message: '关键词「x」没找到图(caption/关键词里没有这几个词)。下面按情绪抽:' + msg })
ok((d.content?.[0]?.text ?? '').startsWith('关键词「x」没找到图'), 'h8) 退回情绪抽的那句留着')

// i. learn_meme 的结果
const status = () => JSON.parse(readFileSync(join(dirname(pluginPath), 'local-bridge.status.json'), 'utf8'))
d = await runPost('learn_meme', main, { ok: true, message: '已收录: [happy] 一张图' }, { args: { imageUrl: LOCAL + 'media_1.gif' } })
ok(d.content === undefined, 'i) 收好了：原样')
d = await runPost('learn_meme', main, { ok: false, message: 'imageUrl 必须是 http(s) 链接' }, { args: { imageUrl: 'nosuch.gif' } })
ok((d.content?.[0]?.text ?? '').includes('没找到这张图：nosuch.gif'), 'i2) 找不到图时说人话')
d = await runPost('learn_meme', main, { ok: false, message: '下载失败: HTTP 404' }, { args: { imageUrl: 'https://x/y.png' } })
ok(d.content === undefined, 'i3) 给的是链接时原样报错')
d = await runPost('read_image', main, { ok: true }, {})
ok(d.kind === 'accept', 'i4) 别的工具不受影响')

// j. 说明：工具说明在 case-fish090（走 llm/stream），这里只看 companion 段
const assemble = async (agent, sections = []) => l['system-prompt/assemble'][0](null, { agent }, async () => ({ sections, contexts: [], variables: {} }))
const companion = { name: 'dsh-expression:companion', text: '斗图规则:氛围合适就主动发一张表情包,不用等用户开口;对方说正事时克制。\n- 先调 send_meme 拿候选,[表情: 描述] 必须抄候选原文,别自己编;\n- QQ 官方机器人(工具表里有 qqbot_send_file):不要写标记,把候选 absPath 原样传给 file_path;\n- 发完简短,让图自己说话,不啰嗦不复述。' }
let asm = await assemble(main, [companion])
const cs = asm.sections.find((s) => s.name === 'dsh-expression:companion')
ok(cs.text.includes('absPath') && !cs.text.includes('规则') && !cs.text.includes('[表情:'), 'j5) 默认的斗图提示换成实话')
asm = await assemble(main, [{ name: 'dsh-expression:companion', text: '我自己写的提示词' }])
ok(asm.sections.find((s) => s.name === 'dsh-expression:companion').text === '我自己写的提示词', 'j6) 面板里自定义过的不动')
asm = await assemble(main, [{ name: 'dsh-expression:companion', text: companion.text + '\n\n发送方式设置为「纯文字」:不要发图片。' }])
ok(asm.sections.find((s) => s.name === 'dsh-expression:companion').text.includes('纯文字'), 'j6b) 面板设了纯文字的不动')
asm = await assemble(other, [companion])
ok(asm.sections.find((s) => s.name === 'dsh-expression:companion').text.startsWith('斗图规则'), 'j7) 别的会话不动')

// k. 发图回执
mkdirSync(join(tmp, '.dsh', 'meme-packs', 'happy'), { recursive: true }); writeFileSync(join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), PNG)
const ms = await registered.get('qqbot_send_file').execute({ file_path: join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok && ms.message === '已作为 QQ 图片发出。', 'k) 主会话发图的回执不再提「回复正文」')

// l. 状态和卸下
await sleep(40)
for (const t of l['status/flush'] ?? []) t()
for (const d2 of effects) if (typeof d2 === 'function') d2()
await sleep(20)
ok(globalThis.fetch === stubFetch, 'l) 插件卸下后 fetch 还原')
const again = new ChatBridge()
const restored = await again.buildBody('[图片]', [{ kind: 'image', file: 'x.gif', sticker: true }])
ok(restored === '[图片:' + FAKE_DIR + 'x.gif]', 'l2) 插件卸下后 buildBody 还原')
const s = status()
ok(s.memeLearned === 1 && s.memeLearnFailed === 2 && String(s.memeLearnError).includes('下载失败') && s.memeResults >= 2, `l3) 状态记了收图和结果（${s.memeLearned}/${s.memeLearnFailed}/${s.memeResults}）`)
process.exit()
