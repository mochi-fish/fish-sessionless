// 群里两个「没人叫她也送」的开关（local-bridge.group-name.json 的 on / peek）四种组合：给她的那句说明和状态各是什么。
// 开关在桥加载时读，所以每种组合重新 import 一次桥副本。
// 用法：node test-ambient-text.mjs <local-bridge 副本> <临时目录>   （只拿副本跑）
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node test-ambient-text.mjs <bridge copy> <tmp dir>')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
const OPT = join(PDIR, 'local-bridge.group-name.json')
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs') rmSync(join(PDIR, f), { force: true }) }
process.on('exit', () => { try { rmSync(OPT, { force: true }) } catch { /* 无所谓 */ } })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true }); mkdirSync(FISH, { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), JSON.stringify({ 'private:111111111': 'y' }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
let n = 0
const load = async (opt) => {
  clean()
  if (opt !== undefined) writeFileSync(OPT, typeof opt === 'string' ? opt : JSON.stringify(opt))
  const l = {}
  const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
  const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => fn(), logger: { warn: () => {}, info: () => {} } }
  const mod = await import(pathToFileURL(pluginPath).href + '?ambient=' + (n += 1) + '-' + Date.now())
  mod.apply(ctx)
  await new Promise((r) => setTimeout(r, 60))
  const asm = await l['system-prompt/assemble'][0](null, { agent: { session: { id: 'session-main', header: { cwd: FISH } } } }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))
  const im = asm.sections.find((s) => s.name === 'local-bridge:im')?.text ?? ''
  let st = {}
  try { st = JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).groups ?? {} } catch { /* 还没写 */ }
  return { im, st }
}
const line = (im) => im.split('\n').find((x) => x.startsWith('群里没叫你的话平时不送来')) ?? ''
const TAIL = '接不接话由你。'
const CASES = [
  ['没有开关文件（上线的样子）', undefined, false, false, '你刚在群里说过话的那几分钟，大家接着聊的也会送来给你看一眼。'],
  ['{"on": true, "peek": true}（11-11 以前的样子）', { on: true, peek: true }, true, true, '你刚说过话、有人提到你、或者群里正热闹的时候，偶尔也会让你看一眼。'],
  ['只开「有人提到她」', { on: true }, true, false, '你刚说过话、或者有人提到你的时候，偶尔也会让你看一眼。'],
  ['只开「热闹时瞄一眼」（11-11 00:26 到这次之间的样子）', { peek: true }, false, true, '你刚说过话、或者群里正热闹的时候，偶尔也会让你看一眼。'],
  ['写成字符串 "true" 不算开', { on: 'true', peek: 1 }, false, false, '你刚在群里说过话的那几分钟，大家接着聊的也会送来给你看一眼。'],
  ['文件坏了当成没有', '{not json', false, false, '你刚在群里说过话的那几分钟，大家接着聊的也会送来给你看一眼。'],
  ['文件里是个数组', '[1,2]', false, false, '你刚在群里说过话的那几分钟，大家接着聊的也会送来给你看一眼。'],
]
for (const [what, opt, name, peek, want] of CASES) {
  const { im, st } = await load(opt)
  const got = line(im)
  ok(got.endsWith(want + TAIL) && got.includes('「被叫到之前大家在聊的：」'), `${what}：说明是「${want}」`)
  ok(st.nameTrigger === name && st.peekTrigger === peek, `${what}：状态 nameTrigger ${name}、peekTrigger ${peek}`)
}
process.exit()
