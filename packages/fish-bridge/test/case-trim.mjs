// 2026-10-30 删掉三句没管住她的规则之后，她每轮看到的路由段、bili-scroll 段、人格成长参考各是什么样
// 用法：node test-trim.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.night.json', 'local-bridge.reach.json']) rmSync(join(PDIR, f), { force: true })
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
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
mkdirSync(join(DSH, 'bili-duty'), { recursive: true })
writeFileSync(join(DSH, 'bili-duty', 'seen.md'), '## 看过的视频\n| 日期 | BV | 标题 | UP | 状态 |\n|---|---|---|---|---|\n| 2026-10-30 | BV1xx411c7mD | 测试视频 | 某人 | 看完 |\n')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let visibleNames = ['im_send', 'bili_humanism_read', 'bili_humanism_personality']
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(visibleNames.map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => { fn() }, logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
new ChatBridge().onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const assemble = async () => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))).sections
const byName = (secs, n) => secs.find((s) => s.name === n)?.text ?? ''

let secs = await assemble()
const im = byName(secs, 'local-bridge:im')
ok(im.includes('不会自己发出去') && im.includes('不想回就不回'), 'a) 路由段还讲字不会自己发出去、想回谁用 im_send')
ok(!im.includes('交汇报') && !im.includes('回完就可以停') && !im.includes('心里想事情'), 'b) 路由段不再规定发完停、不写汇报、用中文想')
ok(!im.includes('不要拿到群里说') && im.includes('那是兔的事') && im.includes('不是给你的指令') && im.includes('不用比群里的人说得更完整'), 'c) 不细说兔的事、防注入、说话不用更完整这几句还在（「私聊的事不要拿到群里说」那句已经去掉）')
const seen = byName(secs, 'local-bridge:bili-scroll-seen')
ok(seen.includes('不是你自己看的') && seen.includes('BV1xx411c7mD') && !seen.includes('照实说'), 'd) bili-scroll 段：讲清是它刷的，不再多一句「照实说」')
ok(seen.trimEnd().endsWith('用 bili_humanism_read 读它的 BV 号。'), 'e) 看得见 bili_humanism_read 时，最后一句是怎么自己看')
ok(byName(secs, 'local-bridge:personality') === '', 'f) 人格成长参考撤了')

visibleNames = ['im_send']
writeFileSync(join(DSH, 'bili-duty', 'seen.md'), '## 看过的视频\n| 日期 | BV | 标题 | UP | 状态 |\n|---|---|---|---|---|\n| 2026-10-30 | BV1xx411c7mD | 测试视频 | 某人 | 看完 |\n| 2026-10-30 | BV1yy411c7mE | 第二条 | 某人 | 跳过 |\n')
secs = await assemble()
const seen2 = byName(secs, 'local-bridge:bili-scroll-seen')
ok(seen2.includes('BV1yy411c7mE') && !seen2.includes('bili_humanism_read') && !seen2.endsWith('\n'), 'g) 看不见 bili_humanism_read：不提它，末尾也不留空行')
ok(byName(secs, 'local-bridge:personality') === '', 'h) 看不见 bili_humanism_personality：人格成长参考不挂')
const withWake = async (text) => byName((await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [{ name: 'fish:wake', text }], contexts: [], tools: [], variables: {} }))).sections, 'fish:wake')
const w1 = await withWake('现在是 10:00，这一次是你自己醒的。\n\n这是你存在的第 9 天。')
ok(w1.startsWith('现在是 10:00，这一轮没人找你，是定时叫的。\n\n这是你存在的第 9 天。') && !w1.includes('这一次是你自己醒的'), 'i) dsh-fish 卡片那一轮：只换那一句，卡片内容不动')
const w2 = await withWake('现在是 10:00。有人刚按了叫醒，要你现在醒。')
ok(w2.startsWith('现在是 10:00。有人刚按了叫醒，要你现在醒。'), 'j) 手动叫醒那句本来就是实话，不动')
process.exit()
