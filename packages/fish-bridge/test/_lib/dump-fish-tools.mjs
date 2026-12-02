// 让 dsh-fish 按某个代称把自己的工具注册一遍，把宿主会交给模型的样子（name、description、parameters）写成 json。
// 给 case-tool-owner.mjs 用（每个代称一个子进程：dsh-fish 注册时按 config 的 owner.pronoun 填 {T}，同一个进程里换不了）。
// 用法：node dump-fish-tools.mjs <dsh-fish 包目录> <临时 root> <他|她|TA> <输出 json>
// 只读包；root 和 DSH_FISH_HOMES 都指到临时目录，假宿主不出网、不起会话。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [fishDir, root, pronoun, outFile] = process.argv.slice(2)
if (!fishDir || !root || !pronoun || !outFile) { console.error('usage: dump-fish-tools.mjs <fishDir> <root> <pronoun> <out>'); process.exit(2) }
process.env.DSH_FISH_HOMES = join(root, 'homes.json')
await mkdir(root, { recursive: true })
await writeFile(join(root, 'config.json'), JSON.stringify({ owner: { pronoun } }, null, 2))

const idx = await import(pathToFileURL(join(fishDir, 'lib', 'index.js')).href)
const tools = new Map()
const cleanups = []
const ctx = {
  tools: { register: (spec) => { tools.set(spec.name, spec); return () => tools.delete(spec.name) } },
  webServer: { register: () => () => {} },
  connection: { requestRejection: () => ({ status: 403, message: 'blocked' }) },
  sessionController: { async create () {}, async prompt () {}, async resolveAgent () { return { agent: { followup () {} } } } },
  logger: { info () {}, warn () {}, error () {} },
  on () {},
  effect (fn) { try { cleanups.push(fn()) } catch { /* 假宿主 */ } },
  get (key) { return ctx[key] },
}
idx.apply(ctx, { root })
// 有几个工具是异步注册的：个数连着两拍不变就算齐了（最多等 8 秒）
const t0 = Date.now()
let last = -1
while (Date.now() - t0 < 8000) {
  await new Promise((r) => setTimeout(r, 200))
  if (tools.size === last && tools.size > 0) break
  last = tools.size
}
const specs = [...tools.values()].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ name: s.name, description: s.description, parameters: s.parameters }))
await writeFile(outFile, JSON.stringify({ pronoun, tools: specs }))
console.log(`tools=${specs.length}`)
for (const c of cleanups) { try { if (typeof c === 'function') c() } catch { /* 尽力 */ } }
process.exit(0)
