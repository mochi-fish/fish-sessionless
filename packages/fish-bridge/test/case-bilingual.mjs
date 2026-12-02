// local-bridge 第 32 条（im_send 两种语言）离线测试
// 用法：node case-bilingual.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.claude-say.txt', 'local-bridge.claude-heard.jsonl', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.groups.json', 'local-bridge.replier.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'bridge.js'), "export class ChatBridge { onSessionEvent () {} prefixTurn (c, t) { return t } async dispatchFollowup () {} steerMessage () { return false } async sendToChat () { return [1] } }\n")
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) }, create: async () => ({ sessionId: 'h1' }) }
const reg = { create: async () => ({ id: 'ws' }), get: () => ({ sessionIds: [] }), archivedSessionIds: [] }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))

const send = (args) => registered.get('im_send').execute(args, { agent: main })
const heard = () => existsSync(join(PDIR, 'local-bridge.claude-heard.jsonl')) ? readFileSync(join(PDIR, 'local-bridge.claude-heard.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : []
const tool = registered.get('im_send')
const props = Object.keys(tool.parameters.properties)
ok(props.indexOf('text_ja_jp') >= 0 && props.indexOf('text_ja_jp') < props.indexOf('text_zh_cn') && !props.includes('text'), 'a) 参数是 text_ja_jp、text_zh_cn，日语在前，没有旧的 text')
ok(tool.parameters.required.includes('chat') && tool.description.includes('text_ja_jp 和 text_zh_cn 都要填'), 'b) chat 必填；两句话说明里写着都要填（只发合并转发时可以都不填，执行时核）')
ok(/text_ja_jp 和 text_zh_cn 都要填/.test(tool.description) && /发出去的只有 text_zh_cn/.test(tool.description) && !/[^_]text 里|「\[戳一戳\]」/.test(tool.description.replace('text_zh_cn 只写「[戳一戳]」', '')), 'c) 说明里讲清两个都填、只发中文，旧的 text 说法没了')
let r = await send(Object.freeze({ chat: 'claude:desk', text_ja_jp: 'じゃあ消そう', text_zh_cn: '那就关掉吧' }))
ok(r.ok && heard().at(-1).text === '那就关掉吧', 'd) 发出去的是中文那句')
ok(!JSON.stringify(heard()).includes('じゃあ'), 'e) 日语那句没发出去')
const n = heard().length
r = await send({ chat: 'claude:desk', text: '只有旧参数' })
ok(!r.ok && /只填了 text/.test(r.message) && /text_ja_jp/.test(r.message) && heard().length === n, 'f) 只填旧的 text：没发，告诉她要两个都填')
r = await send({ chat: 'claude:desk', text_zh_cn: '只有中文' })
ok(!r.ok && heard().length === n, 'g) 缺日语：没发')
r = await send({ chat: 'claude:desk', text_ja_jp: '日本語だけ' })
ok(!r.ok && heard().length === n, 'h) 缺中文：没发')
r = await send({ chat: 'claude:desk', text_ja_jp: '  ', text_zh_cn: '有中文' })
ok(!r.ok && heard().length === n, 'i) 日语只有空白也算没填')
r = await send({ chat: 'nowhere:1', text_ja_jp: 'テスト', text_zh_cn: '发不出去' })
ok(!r.ok && /没有接上 nowhere/.test(r.message), 'j) 没接的渠道照旧说清楚')
for (const d of effects) if (typeof d === 'function') d()
process.exit()
