// local-bridge 第 7 条：鱼工作区的会话去掉 DSH 身份/场景段，其他会话不动
// 用法：node case-persona-drop.mjs <local-bridge 副本>
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
const mod = await import(pathToFileURL(process.argv[2]).href + '?t=' + Date.now())
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
mod.apply({ tools, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: () => {}, logger: { warn: (m) => console.log('WARN', m) } })
const FISH = join(homedir(), '.dsh-fish', 'home')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + m) }
const mk = (id, cwd) => { const a = { session: { id, header: { cwd } } }; a.ctx = { tools, on: () => {} }; return a }
const base = () => ({
  sections: ['harness:identity', 'deployment:persona-prefix', 'dsh-onebot:platform', 'tool:read', 'fish:identity', 'harness:source', 'app:web-surface', 'deployment:persona-suffix'].map((name) => ({ name, text: name + ' text' })),
  contexts: ['working-directory', 'harness:source', 'app:web-surface'].map((name) => ({ name, text: name })), tools: [], variables: {},
})
for (const [label, agent] of [['fish QQ', mk('onebot-private-x', FISH)], ['fish her dir', mk('session-her', join(FISH, 'her'))], ['fish upper-case path', mk('session-up', FISH.toUpperCase())], ['other workspace', mk('session-other', 'C:/Users/someone/Documents/GitHub/wetware-502')], ['.dsh-fish root (not workspace)', mk('session-root', join(homedir(), '.dsh-fish'))]]) {
  const out = await l['system-prompt/assemble'][0](null, { agent }, async () => base())
  console.log(label.padEnd(32), '| sections:', out.sections.map((s) => s.name).filter((n) => !n.startsWith('local-bridge:')).join(','), '| contexts:', out.contexts.map((c) => c.name).join(','))
  const all = base(), secs = out.sections.map((s) => s.name).filter((n) => !n.startsWith('local-bridge:')).join(','), ctxs = out.contexts.map((c) => c.name).join(',')
  // 她工作区里（不含 her 子目录）的会话去掉 DSH 的身份、场景段；别处原样
  const drop = label === 'fish QQ' || (label === 'fish upper-case path' && process.platform === 'win32') // Linux 上大小写不同就是别的目录：不算她的工作区，原样
  ok(drop ? secs === 'dsh-onebot:platform,tool:read,fish:identity' && ctxs === 'working-directory' : secs === all.sections.map((s) => s.name).join(',') && ctxs === all.contexts.map((c) => c.name).join(','), label + (drop ? '：去掉 DSH 的身份、场景段，只留平台、工具、fish:identity' : '：原样不动'))
}
console.log('-- pass ' + pass + ' fail ' + fail + ' --')
process.exit(fail === 0 && pass === 5 ? 0 : 1)
