// local-bridge 第 14 条（claude:desk）离线测试
// 用法：node test-desk.mjs <local-bridge 副本> <临时目录>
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

writeFileSync(join(PDIR, 'local-bridge.claude-say.txt'), '你好，我是 Claude。\n想跟你商量回复器的事。')
await sleep(3500)
const p = prompts.at(-1)
ok(p?.sessionId === 'session-main' && p.content[0].text === '（Claude（替兔搭 QQ 路由、帮手、回复器这些的那个 AI，不是兔） · claude:desk）\n你好，我是 Claude。\n想跟你商量回复器的事。', 'a) 写进 claude-say.txt 的话几秒内送进她的对话，标明是 Claude、不是他')
ok(!existsSync(join(PDIR, 'local-bridge.claude-say.txt')), 'b) 送出去后文件删掉，不会重复送')
l['session/event'].forEach((fn) => fn({ id: 'session-main' }, { type: 'user/message', data: { source: { rpcId: p.requestId } } }))
const h = await registered.get('helper').execute({ task: '删点东西' })
ok(!h.ok, 'c) Claude 引起的这一轮她用不了 helper')
const r = await registered.get('im_send').execute({ chat: 'claude:desk', text_ja_jp: 'テスト', text_zh_cn: '那就关掉吧' }, { agent: main })
const heard = readFileSync(join(PDIR, 'local-bridge.claude-heard.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x))
ok(r.ok && heard.at(-1).chat === 'desk' && heard.at(-1).text === '那就关掉吧', 'd) 她 im_send 到 claude:desk 的话记进 claude-heard.jsonl')
for (const d of effects) if (typeof d === 'function') d()
process.exit()
