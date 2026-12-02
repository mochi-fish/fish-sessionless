#!/usr/bin/env node
// golden-request / dist-golden：拿包里构建出来的 dist/fish-bridge.mjs 写、核正式的黄金请求 golden/dist-request.json。
//
// 一条命令：
//   node tools/golden-request/dist-golden.mjs write   重出：dist 变了、请求期改写确实该变时跑（覆盖旧的那份）
//   node tools/golden-request/dist-golden.mjs check   （缺省）比一遍：0 一样；1 不一样，按场景、按消息列出差在哪；2 出错
// 选项：--bridge <文件> 换一份桥（缺省 ../../dist/fish-bridge.mjs）；--golden <文件> 换黄金文件（缺省 ./golden/dist-request.json）。
//
// 用的是 run-one 缺省那份编的身份配置（config 0.2.0：主人 10001 叫「兔」、全名「兔兔」，她 20000，群 20000001，功能全关）。
// 源文件只读，跑的是拷进系统临时目录的那份；桥 import 的 @mochi-fish/* 在仓库里从兄弟目录 packages/ 找，别处跑设 FISH_DEPS_DIR。
// 只比请求本身：黄金文件里的 bridge、sha256 两行（记着是从哪一份 dist 出的）不比。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const USAGE = '用法：node dist-golden.mjs [check|write] [--bridge <桥文件>] [--golden <文件>]'
const argv = process.argv.slice(2)
let mode = 'check'
let bridge = join(HERE, '..', '..', 'dist', 'fish-bridge.mjs')
let golden = join(HERE, 'golden', 'dist-request.json')
for (let k = 0; k < argv.length; k++) {
  const a = argv[k]
  if (a === 'check' || a === 'write') mode = a
  else if (a === '--bridge' || a === '--golden') {
    if (k + 1 >= argv.length) { console.error(USAGE); process.exit(2) }
    const v = resolve(argv[++k])
    if (a === '--bridge') bridge = v; else golden = v
  } else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) } else { console.error(`不认识的参数 ${a}\n${USAGE}`); process.exit(2) }
}
bridge = resolve(bridge)
golden = resolve(golden)
if (!existsSync(bridge)) { console.error(`桥文件不在：${bridge}（先构建 dist：在包目录里 npm run build）`); process.exit(2) }
if (mode === 'write') mkdirSync(dirname(golden), { recursive: true })

const sha = createHash('sha256').update(readFileSync(bridge)).digest('hex')
console.log(`${mode}：桥 ${sha.slice(0, 16)}…`)
const args = [join(HERE, 'golden.mjs'), mode, bridge, '--golden', golden, ...(mode === 'write' && existsSync(golden) ? ['--update'] : [])]
const r = spawnSync(process.execPath, [...process.execArgv, ...args], { stdio: 'inherit', timeout: 300_000 })
if (r.status === 0 && mode === 'check') {
  try {
    const was = JSON.parse(readFileSync(golden, 'utf8')).sha256
    if (was !== sha) console.log(`（黄金文件是从另一份桥出的：${String(was).slice(0, 16)}…；请求一样，不用重出）`)
  } catch { /* 读不出就不说 */ }
}
process.exit(r.status ?? 2)
