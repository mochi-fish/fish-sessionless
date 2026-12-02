#!/usr/bin/env node
// golden-request / golden：把一份桥的 run-one 输出存成「黄金请求」，以后改了桥拿它比。
//
// 用法：
//   node golden.mjs write <桥文件> --golden <文件> [--update] [--identity <身份配置>] [--allow-installed]
//   node golden.mjs check <桥文件> --golden <文件> [--identity <身份配置>] [--allow-installed]
//   write  跑一遍 run-one，结果存到 --golden；文件已经在时要带 --update 才换。
//   check  跑一遍 run-one（结果只在临时目录里），和 --golden 逐字节比；不同就按消息列出差在哪。
// run-one 的钟是拨死的、临时目录换成 <TMP>，同一份桥两次的输出逐字节相同，所以这里比的是字节。
// 只比请求本身：bridge（文件名）和 sha256 两行不算（同一份桥换个名字、改一行注释，请求一样就算一样）。
//
// 退出码：0 一样（或写好了）；1 不一样；2 参数错、黄金文件不在、run-one 跑不起来。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeScratch } from '../_lib/scratch.mjs'
import { diffMessages, diffTools, groupLines } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const USAGE = '用法：node golden.mjs write|check <桥文件> --golden <文件> [--update] [--identity <身份配置>] [--allow-installed]'
const argv = process.argv.slice(2)
const mode = argv[0]
if (mode === '-h' || mode === '--help') { console.log(USAGE); process.exit(0) }
if (mode !== 'write' && mode !== 'check') { console.error(USAGE); process.exit(2) }
const pass = []
const positional = []
let golden = null
let update = false
for (let k = 1; k < argv.length; k++) {
  const a = argv[k]
  if (a === '--golden' || a === '--identity') {
    if (k + 1 >= argv.length) { console.error(USAGE); process.exit(2) }
    const v = resolve(argv[++k])
    if (a === '--golden') golden = v; else pass.push(a, v)
  } else if (a === '--update') update = true
  else if (a === '--allow-installed') pass.push(a)
  else if (a.startsWith('--')) { console.error(`不认识的参数 ${a}\n${USAGE}`); process.exit(2) } else positional.push(a)
}
if (positional.length !== 1 || golden === null) { console.error(USAGE); process.exit(2) }
if (mode === 'check' && update) { console.error('--update 只给 write 用'); process.exit(2) }
if (mode === 'check' && !existsSync(golden)) { console.error(`黄金文件不在：${golden}（先 write 一份）`); process.exit(2) }
if (mode === 'write' && existsSync(golden) && !update) { console.error(`黄金文件已经在了：${golden}（要换就带 --update）`); process.exit(2) }

const { dir, cleanup } = makeScratch('fish-bridge-golden-out-')
let code = 2
try {
  const fresh = join(dir, 'request.json')
  const r = spawnSync(process.execPath, [...process.execArgv, join(HERE, 'run-one.mjs'), resolve(positional[0]), fresh, ...pass], { encoding: 'utf8', timeout: 180_000 })
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr)
    console.error(`run-one 退出码 ${r.status}`)
  } else if (mode === 'write') {
    const tmpOut = golden + '.tmp'
    writeFileSync(tmpOut, readFileSync(fresh))
    renameSync(tmpOut, golden)
    console.log(`写好了：${golden}`)
    code = 0
  } else {
    // bridge / sha256 两行不比
    const body = (text) => { const j = JSON.parse(text); delete j.bridge; delete j.sha256; return j }
    const want = body(readFileSync(golden, 'utf8'))
    const got = body(readFileSync(fresh, 'utf8'))
    if (JSON.stringify(want) === JSON.stringify(got)) {
      console.log(`一样：${golden}`)
      code = 0
    } else {
      code = 1
      console.log(`不一样：${golden}`)
      for (const sc of new Set([...Object.keys(want.scenarios ?? {}), ...Object.keys(got.scenarios ?? {})])) {
        const a = want.scenarios?.[sc], b = got.scenarios?.[sc]
        if (JSON.stringify(a) === JSON.stringify(b)) continue
        if (a === undefined || b === undefined) { console.log(`-- ${sc}：${a === undefined ? '黄金里没有' : '这次没有'}`); continue }
        const d = diffMessages(a.messages, b.messages)
        const t = diffTools(a.tools, b.tools)
        console.log(`-- ${sc}：消息不同 ${d.rows.length} 条（先后${d.orderSame ? '一致' : '不一致'}），工具说明不同 ${t.length} 个${a.passedThrough !== b.passedThrough ? `，原样放行 ${a.passedThrough} → ${b.passedThrough}` : ''}`)
        for (const line of groupLines(d.rows, '   ')) console.log(line)
        for (const x of t) console.log(`   工具 ${x.name}：${x.what}`)
      }
      for (const k of ['identity', 'input', 'memPreStep', 'stray', 'fetchBlocked']) {
        if (JSON.stringify(want[k]) !== JSON.stringify(got[k])) console.log(`-- ${k} 不同`)
      }
    }
  }
} finally {
  if (!cleanup()) console.error(`临时目录没删掉：${dir}`)
}
process.exit(code)
