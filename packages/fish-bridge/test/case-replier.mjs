// local-bridge 第 13 条（回复器）离线测试：假的 OpenAI 兼容接口（像 vLLM）+ 假 onebot
// 用法：node test-replier.mjs <local-bridge 副本> <临时目录>
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.replier.json', 'local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json']) rmSync(join(PDIR, f), { force: true })
// 2026-11-12 起兔的记号是「（兔）」；以前存下的群记录（groups.json，重启读回）里还是「（他）」，@ 兔、戳一戳那几句的正文里也有
const seedAt = Date.now() - 10 * 60_000
writeFileSync(join(PDIR, 'local-bridge.groups.json'), JSON.stringify({ groups: { 987654321: { seq: 3, lastShown: 3, lines: [
  { seq: 1, id: 'old1', at: seedAt, uid: '111111111', who: 'Usagi（他）', text: '旧的一句' },
  { seq: 2, id: 'old2', at: seedAt + 1000, uid: '10987654', who: '微光', text: '@Usagi（他） 你在吗', reply: 'Usagi（他）' },
  { seq: 3, at: seedAt + 2000, uid: '10987654', who: '微光', text: '（戳了戳Usagi（他））' },
] } } }))
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; await this.dispatchFollowup(m.chatId, m.text, 'member', m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '  async guardedConnectionCall () { return { messages: [] } }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const ME = '大肥鱼' // 假身份里她的名字

// 假 vLLM：记下每个请求，按 mode 回话
const reqs = []; let mode = 'ok'; let auth = null
const llm = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c
  auth = req.headers.authorization ?? null
  reqs.push({ url: req.url, body: JSON.parse(body) })
  if (mode === 'error') { res.writeHead(500); return res.end('{}') }
  if (mode === 'slow') await sleep(1000)
  const content = mode === 'long' ? '啊'.repeat(300) : mode === 'messy' ? '<think>\n\n</think>\n\n大肥鱼：「mc 我玩得很菜的」'
    : mode === 'drift' ? '我说的是真正的可爱' : mode === 'flip' ? '不会玩' : '会玩，但是玩得很菜'
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
}).listen(28200, '127.0.0.1')
await sleep(50)

const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const sc = { prompt: async () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(50)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const send = (chat, text) => registered.get('im_send').execute({ chat, text_ja_jp: 'テスト', text_zh_cn: text }, { agent: main })
let mid = 1
const say = (uid, nick, text) => b.processInbound({ kind: 'group', userId: String(uid), groupId: '987654321', chatId: 'group:987654321', text, media: [], messageId: String(++mid), nickname: nick })
const assemble = () => l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))

// 没配：原话照发，不碰回复器
let r = await send('qq:group:987654321', '没配的时候')
ok(r.ok && b.sent.at(-1).text === '没配的时候' && reqs.length === 0 && !r.message.includes('回复器'), 'a) 没有配置文件：原话照发')
ok(!((await assemble()).sections.find((s) => s.name === 'local-bridge:im')?.text ?? '').includes('回复器'), 'a2) 没配时系统提示里不提回复器')
ok(!registered.get('im_send').description.includes('润'), 'a3) 没配时 im_send 的说明里也不提「润：」')

writeFileSync(join(PDIR, 'local-bridge.replier.json'), JSON.stringify({ url: 'http://127.0.0.1:28200/v1', timeoutMs: 400, always: true }))
await say(10987654, '微光', '大肥鱼会玩 mc 吗')
await say(111111111, 'Usagi', '@123456789 你说呢')
r = await send('qq:group:987654321', '会玩，但是玩得很差，昨晚被苦力怕炸死了两次。')
const q = reqs.at(-1)?.body
ok(reqs.length === 1 && reqs[0].url === '/v1/chat/completions' && q.model === 'replier-9b-v2p1', 'b) 配上之后发到群里先问回复器（模型名是 LoRA 的名字）')
ok(q.temperature === 0.7 && q.top_p === 0.95 && q.repetition_penalty === 1.15 && q.chat_template_kwargs?.enable_thinking === false && q.messages.length === 2 && auth === null, 'c) 采样参数照模型卡；enable_thinking=false；单轮 system + user；没配 key 就不带')
const [sys, user] = q.messages.map((m) => m.content)
ok(sys.startsWith('你的名字是大肥鱼，也有人叫你鱼鱼、肥鱼。\n住在兔电脑里的一条鱼') && sys.includes('\n\n你正在一个 QQ 群里，需要以这个角色的身份参与群聊。请严格遵守以下要求：\n1. 回复要短') && sys.endsWith('7. 输出只能是这个角色说的下一句话，不要任何额外解释'), 'd) system：人设 + 卡上的通用模板')
ok(user.startsWith('你正在qq群里聊天，下面是群里正在聊的内容\n其中标注 大肥鱼(你) 的发言是你自己的发言，请注意区分:\n当前时间：') && /当前时间：\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\n\n/.test(user), 'e) user 开头和时间行照卡上的格式')
ok(user.includes('\n大肥鱼(你)：没配的时候\n微光：大肥鱼会玩 mc 吗\nUsagi：@大肥鱼 你说呢\n') && !user.includes('（他）') && !user.includes('（兔）'), 'f) 群里最近的话：她自己的标「大肥鱼(你)」，@你 换成 @大肥鱼，不带「（兔）」也不带「（他）」')
ok(user.includes('\nUsagi：旧的一句\n微光：@Usagi 你在吗\n微光：（戳了戳Usagi）\n大肥鱼(你)：没配的时候\n'), 'f2) 以前存下的旧记号「（他）」也剥掉：说话的人、正文里的 @ 和戳一戳')
ok(user.includes('\n\n现在Usagi说的：@大肥鱼 你说呢。引起了你的注意。\n\n【回复信息参考】\n回复指引：\n回应Usagi，按大肥鱼想说的意思来，用你自己平时的说法，短一点，别照抄，也别加她没说的事。\n\n关键信息参考：\n' + ME + '想说的是：会玩，但是玩得很差，昨晚被苦力怕炸死了两次。\n\n根据以上对话和指引，以大肥鱼的身份说一句话。不要超过50字。现在，你说：'), 'g) 目标行、【回复信息参考】照 MaiBot 写成回复指引 + 关键信息参考、结尾指令')
ok(b.sent.at(-1).text === '会玩，但是玩得很菜' && r.message.includes('发出去的是：「会玩，但是玩得很菜」') && !r.message.includes('没别的要发就停'), 'h) 发出去的是回复器那句，结果里告诉她原话')

mode = 'messy'
await send('qq:group:987654321', '我玩得很菜的')
ok(b.sent.at(-1).text === 'mc 我玩得很菜的', 'i) 清掉空 think 块、「大肥鱼：」前缀和引号')
ok(reqs.at(-1).body.messages[1].content.includes('大肥鱼(你)：会玩，但是玩得很菜'), 'j) 群里记下的是实际发出去的那句')

// 守意思：线上那三次的样子
mode = 'drift'
r = await send('qq:group:987654321', '阿周说得对，我非得等到要下雨的时候才收衣服，这不算勤快。')
ok(r.ok && b.sent.at(-1).text === '阿周说得对，我非得等到要下雨的时候才收衣服，这不算勤快。' && r.message.includes('离你的意思太远'), 'i2) 回复器把意思换掉了（线上那句「我说的是真正的可爱」）：不用，按原话发，告诉她')
mode = 'flip'
await send('qq:group:987654321', '会玩，但是玩得很差，昨晚被苦力怕炸死了两次。')
ok(b.sent.at(-1).text === '会玩，但是玩得很差，昨晚被苦力怕炸死了两次。', 'i3) 多出她没说的否定（「不会玩」）：不用，按原话发')
mode = 'ok'
await say(111111111, 'Usagi', '@123456789 [图片]')
const beforeImage = reqs.length
await send('qq:group:987654321', '这段是那种味的天花板')
ok(reqs.length === beforeImage && b.sent.at(-1).text === '这段是那种味的天花板', 'i4) 她回的是一张图（回复器看不到）：不问回复器，原样发')
await say(10987654, '微光', '那你玩得怎么样')

mode = 'ok'
const n = reqs.length
await send('qq:group:987654321', '在这里 https://b23.tv/abc')
await send('qq:group:987654321', '我在 86 70 0')
ok(reqs.length === n && b.sent.at(-1).text === '我在 86 70 0', 'k) 链接、坐标原样发，不交给回复器')
await send('qq:private:111111111', '私聊一句')
ok(reqs.length === n && b.sent.at(-1).text === '私聊一句', 'l) 私聊默认不管（模型只练过群聊）')

mode = 'error'
r = await send('qq:group:987654321', '服务挂了的时候')
ok(r.ok && b.sent.at(-1).text === '服务挂了的时候' && r.message.includes('回复器没连上'), 'm) 回复器报错：按原话发，告诉她')
mode = 'slow'
r = await send('qq:group:987654321', '慢的时候')
ok(r.ok && b.sent.at(-1).text === '慢的时候', 'n) 回复器超时：按原话发')
mode = 'long'
r = await send('qq:group:987654321', '跑偏的时候')
ok(b.sent.at(-1).text === '跑偏的时候', 'o) 回复器给了一大段：不用，按原话发')

writeFileSync(join(PDIR, 'local-bridge.replier.json'), JSON.stringify({ url: 'http://127.0.0.1:28200/v1', apiKey: 'test-key', chats: ['qq:group:*', 'qq:private:111111111'], always: true }))
mode = 'ok'
await send('qq:private:111111111', '会玩，但是玩得很差')
ok(b.sent.at(-1).text === '会玩，但是玩得很菜' && auth === 'Bearer test-key', 'p) 配置改了不用重启：私聊也加进来、带上 key')
const im = (await assemble()).sections.find((s) => s.name === 'local-bridge:im')?.text ?? ''
ok(!im.includes('回复器') && registered.get('im_send').description.includes('「润：」'), 'q) 回复器的用法写在 im_send 的说明里，不进系统提示')
// 她定的默认：只有开头写「润：」的那一条交给回复器
writeFileSync(join(PDIR, 'local-bridge.replier.json'), JSON.stringify({ url: 'http://127.0.0.1:28200/v1', timeoutMs: 400 }))
mode = 'ok'
await say(10987654, '微光', '你玩 mc 吗')
const nOpt = reqs.length
r = await send('qq:group:987654321', '会玩，但是玩得很差')
ok(reqs.length === nOpt && b.sent.at(-1).text === '会玩，但是玩得很差' && !r.message.includes('回复器'), 'r) 默认：群里的话照原话发，不问回复器')
r = await send('qq:group:987654321', '润：会玩，但是玩得很差')
ok(reqs.length === nOpt + 1 && reqs.at(-1).body.messages[1].content.includes('大肥鱼想说的是：会玩，但是玩得很差\n') && b.sent.at(-1).text === '会玩，但是玩得很菜' && r.message.includes('发出去的是'), 's) 开头写「润：」：去掉标记、只这一条交给回复器')
r = await send('qq:group:987654321', '润:  嗯')
ok(b.sent.at(-1).text === '嗯', 's2) 半角冒号也认；回复器改远了照样发原话（不带标记）')
// 新记号：群友 @ 兔换出来的是「@Usagi（兔）」（groupNames 里存的带记号），交给回复器前也剥掉
await say(10987654, '微光', '@111111111 你也玩吗')
r = await send('qq:group:987654321', '润：会玩，但是玩得很差')
const u3 = reqs.at(-1).body.messages[1].content
ok(u3.includes('\n微光：@Usagi 你也玩吗\n') && u3.includes('现在微光说的：@Usagi 你也玩吗。') && !u3.includes('（兔）') && !u3.includes('（他）'), 'f3) 新记号「（兔）」：@ 兔换出来的那个也剥掉；回复器的 prompt 里两种记号都没有')
const imOpt = (await assemble()).sections.find((x) => x.name === 'local-bridge:im')?.text ?? ''
ok(!imOpt.includes('润') && registered.get('im_send').description.includes('开头写「润：」的那条会交给回复器'), 't) 「润：」的用法在 im_send 的说明里')
writeFileSync(join(PDIR, 'local-bridge.replier.json'), JSON.stringify({ url: '' }))
r = await send('qq:group:987654321', '润：没开的时候')
ok(b.sent.at(-1).text === '没开的时候' && r.message.includes('回复器现在没开'), 'u) 回复器关着时「润：」也去掉再发，告诉她')
ok(!registered.get('im_send').description.includes('润') && registered.get('im_send').description.includes('[戳一戳]'), 'u2) 回复器关了：说明里不再提「润：」，其余照旧')
r = await send('qq:group:987654321', '润：')
ok(!r.ok, 'v) 只有「润：」没有话：不发')

for (const d of effects) if (typeof d === 'function') d()
llm.close()
process.exit()
