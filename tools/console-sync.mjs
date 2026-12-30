// 把 console/console.js 抄进各插件的网页脚本（两行记号之间）。DSH 一个插件只给网页送一个文件，所以只能各带一份。
// node tools/console-sync.mjs          抄一遍
// node tools/console-sync.mjs --check  只看抄的那份和原件一不一样，不一样就退出 1，CI 用
// 后面还能跟别的仓库里的文件，比如 ../fish-live/ui/client.js ../dsh-fish/lib/client/00-zconsole.js
import { readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const others = process.argv.slice(2).filter(a => !a.startsWith('--')).map(a => resolve(a))
const HOSTS = [...['packages/fish-skills/ui/client.js', 'packages/fish-telegram/ui/client.js'].map(f => fileURLToPath(new URL(f, root))), ...others]
const [START, END] = ['// ---- 控制台外壳，从 console/console.js 抄来，别在这里改 ----\n', '// ---- 控制台外壳完 ----\n']

const source = readFileSync(new URL('console/console.js', root), 'utf8')
const check = process.argv.includes('--check')
let stale = 0
for (const at of HOSTS) {
  const host = relative(process.cwd(), at)
  const text = readFileSync(at, 'utf8')
  const [from, to] = [text.indexOf(START), text.indexOf(END)]
  if (from < 0 || to < from) throw new Error(`${host} 里没有那两行记号。`)
  const next = text.slice(0, from + START.length) + source + text.slice(to)
  if (next === text) continue
  stale++
  if (check) console.error(`${host} 里的控制台外壳和 console/console.js 不一样，跑一遍 node ${relative(process.cwd(), fileURLToPath(import.meta.url))}。`)
  else { writeFileSync(at, next); console.log('抄好了：' + host) }
}
if (check && stale) process.exit(1)
