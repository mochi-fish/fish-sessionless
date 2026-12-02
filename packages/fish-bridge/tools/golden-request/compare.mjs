#!/usr/bin/env node
// golden-request / compare：几份桥各跑一遍 run-one（各起一个进程），再逐条比送出去的请求。
//
// 用法：node compare.mjs <输出目录> <名字>=<桥文件> <名字>=<桥文件> [...] [--identity <身份配置>] [--allow-installed]
//   第一份是基准（一般是线上那份），后面每一份都和它比。名字只许字母、数字、- 和 _。
//   <输出目录> 要么不在、要么是空的：里面写 <名字>.json（每份桥送出去的请求）、report.txt（这份报告）、summary.json。
//
// 规矩：换桥之前，同一份编的历史在线上那份和候选那份上各跑一遍，宿主存下来的历史消息送出去时必须逐字相同。
// 桥在请求期现贴、现认的字（桌面打字的抬头、旧局面的标记、认「像不像她的会话」的正则……）改一个字，
// 历史里所有这类消息送出去的字就跟着变；上下文管理按内容编 id 的话，缓存失效一次，盖着它们的折叠块也盖不住。
// 落盘时写进历史的字（route() 的抬头）和系统提示、工具说明里的字改了不影响旧消息，这里只列出来，不算违规。
//
// 退出码：0 每份候选和基准在 S1 / S5 / S8 的历史消息逐字相同，而且每份自己 S1 = S2；1 有不同；2 参数错或 run-one 跑不起来。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { byId, clip, diffMessages, diffTools, groupLines, HISTORY_SCENARIOS } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const USAGE = '用法：node compare.mjs <输出目录> <名字>=<桥文件> <名字>=<桥文件> [...] [--identity <身份配置>] [--allow-installed]'
const argv = process.argv.slice(2)
const pass = []
const positional = []
for (let k = 0; k < argv.length; k++) {
  const a = argv[k]
  if (a === '--identity') { if (k + 1 >= argv.length) { console.error(USAGE); process.exit(2) } pass.push(a, resolve(argv[++k])) } else if (a === '--allow-installed') pass.push(a)
  else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) } else if (a.startsWith('--')) { console.error(`不认识的参数 ${a}\n${USAGE}`); process.exit(2) } else positional.push(a)
}
if (positional.length < 3) { console.error(USAGE); process.exit(2) }
const OUTDIR = resolve(positional[0])
const bridges = []
for (const p of positional.slice(1)) {
  const m = /^([A-Za-z0-9_-]{1,40})=(.+)$/.exec(p)
  if (m === null) { console.error(`要写成 名字=桥文件：${p}\n${USAGE}`); process.exit(2) }
  if (bridges.some((b) => b.name === m[1])) { console.error(`名字重复：${m[1]}`); process.exit(2) }
  bridges.push({ name: m[1], file: resolve(m[2]) })
}
if (existsSync(OUTDIR) && readdirSync(OUTDIR).length > 0) { console.error(`输出目录不是空的：${OUTDIR}`); process.exit(2) }
mkdirSync(OUTDIR, { recursive: true })

const data = {}
for (const b of bridges) {
  const outFile = join(OUTDIR, b.name + '.json')
  const r = spawnSync(process.execPath, [...process.execArgv, join(HERE, 'run-one.mjs'), b.file, outFile, ...pass], { encoding: 'utf8', timeout: 180_000 })
  if (r.status !== 0) { console.error(r.stdout, r.stderr); console.error(`run-one ${b.name} 退出码 ${r.status}`); process.exit(2) }
  data[b.name] = JSON.parse(readFileSync(outFile, 'utf8'))
}

const lines = []
const say = (s = '') => { lines.push(s) }
const sayAll = (arr) => { for (const s of arr) say(s) }
const relabel = (rows, left = '这次没了', right = '多出') => rows.map((r) => (r.kind === 'only-left' ? { ...r, kind: left } : r.kind === 'only-right' ? { ...r, kind: right } : r))
const summary = { base: bridges[0].name, pairs: {}, withinVersion: {}, stray: {}, ok: true }
const NAMES = bridges.map((b) => b.name)

say(`基准：${NAMES[0]}（${data[NAMES[0]].bridge}，sha256 ${data[NAMES[0]].sha256.slice(0, 16)}…）`)
for (const n of NAMES.slice(1)) say(`候选：${n}（${data[n].bridge}，sha256 ${data[n].sha256.slice(0, 16)}…）`)
say()

// ---- 0. 每份桥对输入动了什么（S1：她的会话，deepseek-account）----
say('== 0. 每份桥在请求期对宿主存下来的历史动了什么（S1-base：输入 → 送出去的） ==')
for (const n of NAMES) {
  const S1 = data[n].scenarios['S1-base']
  const d = diffMessages(data[n].input.base, S1.messages)
  say(`-- ${n}：输入 ${data[n].input.base.length} 条，送出去 ${S1.messages.length} 条`)
  sayAll(groupLines(relabel(d.rows, '拿掉', '多出')))
  const t = diffTools(data[n].input.tools, S1.tools)
  say(`  工具说明（options.tools）换了 ${t.length} 个：${t.map((x) => x.name).join('、') || '-'}`)
  const th = S1.toolHistory
  if (th) say(`  toolHistory：基线 ${th.tools.length} 个、updates ${th.updates.length} 条`)
}
say()

// ---- 1. 基准和每份候选：同一份历史，送出去的差在哪 ----
for (const sc of HISTORY_SCENARIOS) {
  say(`== 1. 和基准比：${sc} ==`)
  for (const y of NAMES.slice(1)) {
    const x = NAMES[0]
    const d = diffMessages(data[x].scenarios[sc].messages, data[y].scenarios[sc].messages)
    say(`-- ${x} → ${y}：消息不同 ${d.rows.length} 条（留下的消息先后${d.orderSame ? '一致' : '不一致'}）`)
    sayAll(groupLines(d.rows))
    const t = diffTools(data[x].scenarios[sc].tools, data[y].scenarios[sc].tools)
    if (data[x].scenarios[sc].tools) {
      const th = diffTools(data[x].scenarios[sc].toolHistory?.tools ?? null, data[y].scenarios[sc].toolHistory?.tools ?? null)
      say(`   工具说明不同 ${t.length} 个（options.tools）、${th.length} 个（toolHistory.tools）：只影响系统一侧，不算违规`)
      for (const r of t) say(`     ${r.name}：${r.what}`)
    }
    const bad = d.rows.length > 0 || !d.orderSame
    if (bad) summary.ok = false
    summary.pairs[`${sc}:${x}->${y}`] = { messagesChanged: d.rows.length, orderSame: d.orderSame, ids: d.rows.map((r) => `${r.id}:${r.kind}`), toolsChanged: t.map((r) => r.name) }
  }
  say()
}

// ---- 2. 同一份桥里：两次请求之间旧消息会不会变 ----
say('== 2. 同一份桥里，两次请求之间（旧消息的字变不变） ==')
for (const n of NAMES) {
  const S = data[n].scenarios
  say(`-- ${n}`)
  const w = {}
  w.sameTwice = JSON.stringify(S['S1-base']) === JSON.stringify(S['S2-base-again'])
  if (!w.sameTwice) summary.ok = false
  say(`  S1 = S2（同一份历史发两次）：${w.sameTwice ? '逐字相同' : '不同！'}`)
  const g = diffMessages(S['S1-base'].messages, S['S3-grown'].messages).rows.filter((r) => r.kind !== 'only-right')
  say(`  S1 → S3（历史长了一轮）：原来就在的消息里变了 / 没了 ${g.length} 条`)
  sayAll(groupLines(relabel(g), '    '))
  w.grown = g.map((r) => `${r.id}:${r.kind}`)
  const j = diffMessages(S['S3b-junk-is-last'].messages, S['S3c-junk-no-longer-last'].messages).rows.filter((r) => r.kind !== 'only-right')
  say(`  S3b → S3c（收尾假调用先是最后一条 assistant，下一次请求后面多了一条）：原来在的消息变了 / 没了 ${j.length} 条`)
  sayAll(groupLines(relabel(j), '    '))
  w.junkTail = j.map((r) => `${r.id}:${r.kind}`)
  const h = diffMessages(S['S1-base'].messages, S['S4-hide-file'].messages)
  say(`  S1 → S4（状态目录里放了 context-hide.json，写 3 个 id）：${h.rows.length} 条不同`)
  sayAll(groupLines(relabel(h.rows), '    '))
  say(`  S4b（文件删掉）回到 S1：${JSON.stringify(S['S1-base'].messages) === JSON.stringify(S['S4b-hide-file-removed'].messages)}`)
  w.hide = h.rows.map((r) => `${r.id}:${r.kind}`)
  const a = diffMessages(S['S1-base'].messages, S['S5-anthropic'].messages)
  say(`  S1 → S5（provider 换成 anthropic）：${a.rows.length} 条不同`)
  sayAll(groupLines(relabel(a.rows), '    '))
  w.anthropic = a.rows.map((r) => `${r.id}:${r.kind}`)
  const ag = diffMessages(S['S5-anthropic'].messages, S['S5b-anthropic-grown'].messages).rows.filter((r) => r.kind !== 'only-right')
  say(`  S5 → S5b（anthropic，历史长了一轮、又来一份系统提示）：原来在的消息变了 / 没了 ${ag.length} 条`)
  sayAll(groupLines(relabel(ag), '    '))
  w.anthropicGrown = ag.map((r) => `${r.id}:${r.kind}`)
  const txt = (sc, id) => byId(S[sc].messages).get(id)?.blocks.map((b) => b.text ?? `[${b.type}]`).join(' | ')
  say(`  S6a 短历史（4 条）里的桌面打字：${S['S6a-short-history'].passedThrough ? '原样放行' : '「' + clip(txt('S6a-short-history', 'short-desk-1')) + '」'}`)
  say(`  S6b 24 条、没有一条带路由抬头：${S['S6b-long-no-routed-label'].passedThrough ? '原样放行' : '「' + clip(txt('S6b-long-no-routed-label', 'nl-desk-0')) + '」'}`)
  const f = diffMessages(S['S6b-long-no-routed-label'].messages, S['S6c-same-plus-first-routed'].messages).rows.filter((r) => r.kind === 'changed')
  say(`  S6b → S6c（同一份历史后面来了第一条带抬头的 QQ）：原来的消息变了 ${f.length} 条${f.length ? '，例「' + clip(txt('S6c-same-plus-first-routed', 'nl-desk-0')) + '」' : ''}`)
  w.hersFlip = f.length
  const blocksOf = (sc) => byId(S[sc].messages).get('qq-recall-1')?.blocks.length ?? 0
  w.recallBlocks = [blocksOf('S7a-recall-during-turn'), blocksOf('S7b-recall-during-turn-again'), blocksOf('S7c-recall-after-turn-end')]
  say(`  S7 Mem 回忆：pre-step 之后留下 [${data[n].memPreStep.kept.join(', ')}]；那句话送出去时的块数：同一轮 ${w.recallBlocks[0]}、同一轮第二次 ${w.recallBlocks[1]}、turn/end 之后 ${w.recallBlocks[2]}`)
  summary.withinVersion[n] = w
  summary.stray[n] = data[n].stray
  if (data[n].stray.length) say(`  （跑的时候假宿主里冒出来的错：${data[n].stray.join(' / ')}）`)
  say(`  桥想 fetch 的地址（全部挡掉，连回环也不放）：${data[n].fetchBlocked.length === 0 ? '没有' : [...new Set(data[n].fetchBlocked)].join('、')}`)
}
say()
say(summary.ok ? '结论：历史消息逐字相同。' : '结论：有不同，见上面。换桥之前先想清楚代价。')

writeFileSync(join(OUTDIR, 'report.txt'), lines.join('\n') + '\n')
writeFileSync(join(OUTDIR, 'summary.json'), JSON.stringify(summary, null, 1) + '\n')
console.log(lines.join('\n'))
process.exit(summary.ok ? 0 : 1)
