// 第 55 条：戳一戳、表情包消息一进来马上看她收到的那一轮。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 16 条：戳一戳 + 群里的表情包 + 发表情包的提示
// 用法：node case-poke.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
// 假下载的图放的目录要像这台系统的绝对路径：Linux 上「C:/」开头的不算绝对路径，桥（shortMedia）会当它不是本机的图，表情包只留「[表情包]」
const FAKE_DIR = process.platform === 'win32' ? 'C:/fake/' : '/fake/'
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), [
  'export class OneBotConnection {',
  '  constructor () { this.seen = [] }',
  "  onFrame (data) { const f = JSON.parse(String(data)); if (f.post_type === 'notice') return 'ignored'; this.seen.push(f); return 'handled' }",
  '}',
].join('\n'))
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.calls = []; this.downloads = 0; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; await this.dispatchFollowup(m.chatId, m.text, 'member', m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  "  async buildBody (text, media) { this.downloads += media.length; let i = 0; return text.split('[图片]').map((p, k) => (k === 0 ? '' : '[图片:" + FAKE_DIR + "' + (media[i++].file ?? 'mface') + ']') + p).join('') }",
  '  async sendSegments (chatId, segments) { this.segs = (this.segs ?? []).concat([{ chatId, segments }]); return 1 }',
  "  async guardedConnectionCall (action, params) { this.calls.push({ action, params }); if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
mkdirSync(join(tmp, '.dsh', 'meme-packs', 'happy'), { recursive: true }); writeFileSync(join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const ghead = (why) => '（QQ 群 987654321 · ' + why + ' · qq:group:987654321）' // 桥给群消息写的抬头

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached(lib) // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const conn = new OneBotConnection()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const send = (chat, text) => registered.get('im_send').execute({ chat, text_ja_jp: 'テスト', text_zh_cn: text }, { agent: main })
let mid = 1
const say = (uid, nick, text, extra = {}) => b.processInbound({ kind: 'group', userId: String(uid), groupId: '987654321', chatId: 'group:987654321', text, media: [], messageId: String(++mid), nickname: nick, ...extra })
const poke = (from, target, group = '987654321', raw = []) => conn.onFrame(JSON.stringify({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 123456789, user_id: Number(from), target_id: Number(target), ...(group ? { group_id: Number(group) } : {}), raw_info: raw }))

await say(10987654, '百叶', '在吗')
// 桥第 40 条：截下的戳一戳不再交给原来的 onFrame（onebot 0.10.0 会把它变成「[戳一戳]」伪消息，和桥这条叠成两条）
ok(poke(10987654, 123456789, '987654321', [{ type: 'qq', uid: 'x' }, { type: 'nor', txt: '捏了捏' }, { type: 'qq', uid: 'y' }, { type: 'nor', txt: '的肉垫' }]) === undefined, 'a0) 戳一戳截下就不再交给原来的 onFrame')
ok(conn.onFrame(JSON.stringify({ post_type: 'notice', notice_type: 'group_increase', self_id: 123456789 })) === 'ignored', 'a0b) 别的 notice 照常交给原来的 onFrame')
await sleep(80)
const pk = prompts.at(-1)?.content[0].text ?? ''
ok(pk.startsWith(ghead('有人戳了你一下')) && pk.includes('百叶：（捏了捏你的肉垫）') && pk.includes('百叶：在吗'), 'a) 有人戳她：带上前面几句叫她一下，动作照 QQ 的原话')
const n1 = prompts.length
poke(10987654, 123456789)
await sleep(80)
ok(prompts.length === n1, 'b) 2 分钟内再戳不重复叫')
poke(10987654, 222222)
await say(10987654, '百叶', '@123456789 刚才那个')
ok((prompts.at(-1)?.content[0].text ?? '').includes('百叶：（戳了戳222222）'), 'c) 别人之间互戳只记成一句，她下次看群时能看到')
const early = await send('qq:private:111111111', '[戳一戳]')
ok(!early.ok && early.message.includes('QQ 戳一戳通知') && early.message.includes('没发文字') &&
  !b.calls.some((x) => x.action.endsWith('_poke')) && !b.sent.length, 'c2) 群里的戳不能拿到私聊用，失败时说清没戳也没发文字')
const n2 = prompts.length
poke(111111111, 123456789, null)
await sleep(30)
const pv = prompts.at(-1)
ok(prompts.length === n2 + 1 && pv.content[0].text === '（QQ 私聊 · 兔 · qq:private:111111111）\n（兔戳了戳你）', 'd) 他私聊戳她，送进她的对话')
let r = await send('qq:group:987654321', '[戳一戳]')
ok(r.ok && b.calls.at(-1).action === 'group_poke' && b.calls.at(-1).params.user_id === 10987654 && b.calls.at(-1).params.group_id === 987654321 && b.sent.every((x) => x.text !== '[戳一戳]'), 'e) text 只写「[戳一戳]」就戳回最近戳她的人，不发字')
r = await send('qq:private:111111111', '[戳一戳]')
ok(r.ok && b.calls.at(-1).action === 'friend_poke' && b.calls.at(-1).params.user_id === 111111111, 'e2) 私聊也能戳回去')

// 群里的表情包：原始消息段里拿图，给她看时下载成「[表情包:路径]」
await say(10987654, '百叶', '[表情包]', { segments: [{ type: 'image', data: { sub_type: '1', file: 'kaomoji.gif', url: 'https://multimedia.qq/kaomoji' } }] })
await say(333333, 'momo', '[mface]', { segments: [{ type: 'mface', data: { url: 'https://gxh.vip.qq.com/mface.gif', summary: '[喵喵]' } }] })
await say(10987654, '百叶', '@123456789 这个表情包怎么样')
const st = prompts.at(-1)?.content[0].text ?? ''
ok(st.includes('百叶：[表情包:' + FAKE_DIR + 'kaomoji.gif]') && st.includes('momo：[表情包:' + FAKE_DIR + 'mface]'), 'f) QQ 表情包和商城表情都下载好、写成「[表情包:路径]」给她')
const pre = l['tools/pre-execute'][0]
const exec = { name: 'learn_meme', arguments: Object.freeze({ imageUrl: '[表情包:' + FAKE_DIR + 'kaomoji.gif]' }), agent: main }
await pre(exec, async () => 'next')
ok(exec.arguments.imageUrl === 'https://multimedia.qq/kaomoji', 'g) 她 learn_meme 填路径：换成那张表情包原来的 QQ 链接')
const exec2 = { name: 'learn_meme', arguments: Object.freeze({ imageUrl: 'https://example.com/a.png' }), agent: main }
await pre(exec2, async () => 'next')
ok(exec2.arguments.imageUrl === 'https://example.com/a.png', 'g2) 本来就是链接的不动')

// 主会话里没有 onebot 的 qq_send_image：表情包直接读成 base64 交给 sendSegments
const meme = registered.get('qqbot_send_file')
const ms = await meme.execute({ file_path: join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), chat: 'qq:group:987654321' }, { agent: main })
ok(ms.ok && b.segs?.at(-1)?.chatId === 'group:987654321' && b.segs.at(-1).segments[0].type === 'image' && b.segs.at(-1).segments[0].data.file.startsWith('base64://iVBORw'), 'k) 她的主会话发表情包：不再报「没加载」，读成 base64 直接发到那个群')
const nochat = await meme.execute({ file_path: join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png') }, { agent: main })
ok(!nochat.ok && nochat.message.includes('chat 要填'), 'k2) 没填 chat：说清楚要填哪个聊天')
r = await send('qq:group:987654321', '好')
ok(!r.message.includes('表情包') && !r.message.includes('没别的要发就停'), 'h) im_send 的结果不带要她怎么做的话')
const asm = await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))
const im = asm.sections.find((s) => s.name === 'local-bridge:im')?.text ?? ''
ok(!im.includes('absPath') && !im.includes('[戳一戳]') && registered.get('qqbot_send_file').description.includes('send_meme') && registered.get('qqbot_send_file').description.includes('absPath') && registered.get('im_send').description.includes('[戳一戳]'), 'i) 怎么发表情包、怎么戳回去写在工具自己的说明里，不进系统提示')
for (const d of effects) if (typeof d === 'function') d()
ok(conn.onFrame(JSON.stringify({ post_type: 'message', x: 1 })) === 'handled', 'j) 插件卸下后 onFrame 还原')
process.exit()
