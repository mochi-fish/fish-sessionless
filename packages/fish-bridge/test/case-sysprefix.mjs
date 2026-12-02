// 桥送进会话的 requestId 都带 sys-，装着的 dsh-fish 把它们判成插件消息，不记「他来过」「他说」（上游 mochi-fish/dsh-fish#96）
// 用法：node case-sysprefix.mjs <local-bridge 副本> <临时目录> [<dsh-fish 目录>]   （第三个参数不给就用环境变量 FISH_DIR）
// 只把桥副本当文本读，不 import 它；dsh-fish 只 import lib/turns.js，import 之前 HOME 等都指到临时目录
import { need } from './_lib/upstream.mjs'
import { readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

const [bridge, tmp, fishArg] = process.argv.slice(2)
const realHome = homedir()
mkdirSync(tmp, { recursive: true })
for (const k of ['HOME', 'USERPROFILE', 'DSH_FISH_HOME', 'DSH_FISH_HOMES']) process.env[k] = tmp
let pass = 0
let fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('PASS ' + m) } else { fail++; console.log('FAIL ' + m) } }

const { renderFish1 } = await import(new URL('./_lib/render.mjs', import.meta.url).href) // 第 54 条的写法先算成值（_lib/render.mjs）
const src = renderFish1(readFileSync(bridge, 'utf8'))
const tpls = [...src.matchAll(/requestId(?::|\s*=)\s*`([^`]*)`/g)].map((m) => m[1])
ok(tpls.length === 8, `a) 生成 requestId 的地方有 8 处（${tpls.length}）`) // 第 55 条多一处（证据账给攒下的每条分类用的 sys-im-qq-…，不发给宿主）；转卡 P4 关掉时那条 sys-card-p4-off-… 又多一处
for (const t of tpls) ok(t.startsWith('sys-'), `b) 带 sys-：${t}`)
ok(!/triggerRoles\.set\(`(?!sys-)/.test(src), 'c) triggerRoles 登记的 id 也带 sys-')

// 约定到期那一段：卡片标签只给引号里她约的那件事开例外（dsh-fish 0.9.5 起才有这一段）
const am = /const FISH_APPOINT_MARK = \/(.+)\/\n/.exec(src)
ok(am !== null, 'g) 找到约定的认法')
const appointRe = am !== null ? new RegExp(am[1]) : /$^/
ok(appointRe.test('（桌上压着一张）\n现在是 11-11 20:00\n\n你跟他约好的日子就是今天（2026-11-11），约的是：「一起看电影」。现在先说这件事：你自己做到没有，他有没有来。'), 'g1) 认得出到期当天那一段')
ok(appointRe.test('你跟他约好的日子已经过了 2 天（2026-11-11），约的是：「x」。'), 'g2) 认得出过期的那一段')
ok(!appointRe.test('你跟他约好的那件事，到今天该有结果了。'), 'g3) 不误中事件卡 plan_due')
ok(!appointRe.test('- 她以前写过：你跟他约好的日子就是今天（2026-11-11），约的是：「x」'), 'g4) 不在行首的不算')
ok(src.includes("${FISH_APPOINT_MARK.test(wakeText) ? FISH_APPOINT_LABEL : ''}"), 'g5) 标签后面按这个认法接例外')

// 到期便条那几行：0.9.3「（桌上压着N张）」，0.9.6 起「（压着N张便条）」
const nm0 = /const FISH_NOTE_MARK = \/(.+)\/\n/.exec(src)
ok(nm0 !== null, 'n) 找到便条的认法')
const noteRe = nm0 !== null ? new RegExp(nm0[1]) : /$^/
ok(noteRe.test('（桌上压着一张）\n11-11 x，就是今天。'), 'n1) 认得出 0.9.3 的写法')
ok(noteRe.test('（压着三张便条）\n11-11 x，就是今天。'), 'n2) 认得出 0.9.6 的写法')
ok(!noteRe.test('你现在有一句话想说。他说过「（压着一张便条）」。'), 'n3) 不在行首的不算')
ok(src.includes("${FISH_NOTE_MARK.test(wakeText) ? FISH_NOTE_LABEL : ''}"), 'n4) 标签后面按这个认法接便条例外')

const fishDir = fishArg || need('FISH_DIR')
ok(fishDir !== undefined, `d) 找到 dsh-fish：${fishDir}`)
if (fishDir !== undefined) {
  const pkg = JSON.parse(readFileSync(join(fishDir, 'package.json'), 'utf8'))
  const { classifyMessage } = await import(pathToFileURL(join(fishDir, 'lib', 'turns.js')).href)
  const fill = (t) => t.replace(/\$\{channel\}/g, 'qq').replace(/\$\{[^}]*\}/g, '1')
  for (const t of tpls) {
    const rpcId = fill(t)
    const cls = classifyMessage({ role: 'user', content: [{ type: 'text', text: '（QQ 群 · qq:group:1）\n甲：在吗' }], source: { kind: 'user', rpcId } })
    ok(cls === 'plugin', `e) dsh-fish ${pkg.version} 把 ${rpcId} 判成插件消息（${cls}）`)
  }
  ok(classifyMessage({ source: { kind: 'user', rpcId: 'b1f0c2d3-0000-4000-8000-000000000000', clientTimeZone: 'Asia/Tokyo' } }) === 'human', 'f) 兔在桌面上打的字（带时区）照旧算人')
  // 拿这一版真的便条文字对一遍认法（上游改了措辞，这里会先报出来）
  {
    const { renderNotes } = await import(pathToFileURL(join(fishDir, 'lib', 'note.js')).href)
    const one = renderNotes([{ id: 'n1', status: 'open', due: '2026-11-11', text: 'x', created: '2026-11-01T00:00:00Z' }], new Date('2026-11-11T03:00:00Z'))
    const many = renderNotes([1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: 'n' + i, status: 'open', due: '2026-11-0' + i, text: 'x' + i, created: '2026-11-01T00:00:00Z' })), new Date('2026-11-11T03:00:00Z'))
    ok(noteRe.test('前面一行\n' + one), `n5) dsh-fish ${pkg.version} 的一张到期便条认得出（${one.split('\n')[0]}）`)
    ok(noteRe.test(many), `n6) dsh-fish ${pkg.version} 的多张到期便条认得出（${many.split('\n')[0]}）`)
  }
  // 这一版有预约簿的话，拿它真的到期文字对一遍认法（上游改了措辞，这里会先报出来）
  if (existsSync(join(fishDir, 'lib', 'appoint.js'))) {
    const { appointPrompt } = await import(pathToFileURL(join(fishDir, 'lib', 'appoint.js')).href)
    const due = '2026-11-11'
    ok(appointRe.test('前面一行\n' + appointPrompt({ due, what: '一起看电影' }, Date.parse('2026-11-11T12:00:00+09:00'))), `h1) dsh-fish ${pkg.version} 到期当天的约定文字认得出`)
    ok(appointRe.test(appointPrompt({ due, what: '一起看电影' }, Date.parse('2026-11-14T12:00:00+09:00'))), `h2) dsh-fish ${pkg.version} 过期的约定文字认得出`)
  } else {
    console.log(`INFO dsh-fish ${pkg.version} 没有预约簿（lib/appoint.js），h 跳过`)
  }
  // 不带 sys- 的老 id 在这一版里怎么判：只打印，不断言（0.9.3 是 unknown，0.9.5 起是 human）
  console.log(`INFO dsh-fish ${pkg.version}：老 id im-qq-1-1-m → ${classifyMessage({ source: { kind: 'user', rpcId: 'im-qq-1-1-m' } })}`)
}
rmSync(tmp, { recursive: true, force: true })
console.log(`${pass} pass, ${fail} fail`)
process.exitCode = fail > 0 ? 1 : 0
