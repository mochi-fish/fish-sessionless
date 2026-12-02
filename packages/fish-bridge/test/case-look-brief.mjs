// 打开「上网」后：dsh-fish 渲染的身份里那段 bili_look 说明，经桥副本改写成 bili_humanism_*（功能开关 biliHumanismOnly 开着时）
// 用法：node case-look-brief.mjs <桥副本> <临时目录>（环境变量 FISH_DIR 指到装好的 dsh-fish 包目录）
// 身份用一份空事件流 + 只开了 browse 的配置现渲染（以前拿真的事件流拷贝渲染；那一段和事件流无关）
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { need } from './_lib/upstream.mjs'
const [pluginPath, tmp] = process.argv.slice(2)
const fishLib = need('FISH_DIR')
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })

// 1) 空事件流、上网打开，渲染一份身份
writeFileSync(join(FISHROOT, 'events.jsonl'), '')
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ browse: { enabled: true } }))
const { writeSelfDoc } = await import(pathToFileURL(join(fishLib, 'lib', 'selfdoc.js')).href)
await writeSelfDoc(FISHROOT)
const identity = readFileSync(join(FISH, '她的身份.md'), 'utf8')
ok(identity.includes('你还有一个工具 bili_look') && identity.includes('## 上网'), 'a) 上网打开后 dsh-fish 的身份里确实有 bili_look 那段')

// 2) 桥副本改写
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
globalThis.setInterval = () => 0
const HUMANISM = ['bili_humanism_read', 'bili_humanism_source', 'bili_humanism_candidates', 'bili_humanism_frames', 'bili_humanism_visual']
let visibleNow = new Set(['her_recall', 'growth_commit', ...HUMANISM])
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map([...visibleNow].map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: () => {}, logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const agent = { session: { id: 'session-x', header: { cwd: FISH } }, ctx: { tools, on: () => {} } }
const run = async () => {
  const asm = await l['system-prompt/assemble'][0](null, { agent }, async () => ({ sections: [{ name: 'fish:identity', text: identity }], contexts: [], tools: [], variables: {} }))
  return asm.sections.find((s) => s.name === 'fish:identity').text
}
let out = await run()
ok(!out.includes('bili_look'), 'b) 改写后不再提 bili_look')
ok(out.includes('bili_humanism_read 读它的 BV 号') && out.includes('bili_humanism_source') && out.includes('bili_humanism_candidates'), 'c) 换成她看得见的 humanism 工具')
ok(out.includes('说"必须看""帮我看""一定要看"') && out.includes('问一句不丢人。') && !out.includes('就在那一条下面说'), 'd) 看不看由她的那段留着，叫她去视频下面留言的两句去掉')
visibleNow = new Set(['her_recall', 'growth_commit'])
out = await run()
ok(!out.includes('bili_look') && !out.includes('bili_humanism_read'), 'e) humanism 关掉时整段不写，也不提不存在的工具')
process.exit()
