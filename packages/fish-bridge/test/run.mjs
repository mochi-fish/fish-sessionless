// npm test：一个一个跑 test/ 下面（连子目录）的 test-*.mjs，每个一个子进程；带 test/_resolve.mjs（@mochi-fish/* 装不到时到仓库的兄弟包或 FISH_DEPS_DIR 找）。
// 测的是 dist/fish-bridge.mjs（FISH_BRIDGE_FILE 可以换一份）。所有临时文件都在系统临时目录里 fish-bridge-test- 开头的目录下，跑完删掉
//（FISH_BRIDGE_TEST_KEEP=1 留着）。NODE_OPTIONS 照传，可以再加别的 --import（比如断网的护栏）。
// 用法：node test/run.mjs [名字里带的字 …]
import { spawnSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const pick = process.argv.slice(2)
const files = []
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p) } // T1 的上游包装在 test/node_modules：不进去找
    else if (/^test-[a-z0-9-]+\.mjs$/.test(name) && (pick.length === 0 || pick.some((s) => name.includes(s)))) files.push(p)
  }
}
walk(HERE)

const resolveHook = pathToFileURL(join(HERE, '_resolve.mjs')).href
let failed = 0
for (const f of files) {
  const name = relative(HERE, f).replaceAll('\\', '/')
  const t0 = Date.now()
  // 钩子放进 NODE_OPTIONS：测试自己再起的子进程（面板那组）也认得 @mochi-fish/*
  const env = { ...process.env, FISH_BRIDGE_TEST: '1', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${resolveHook}`.trim() }
  // test-bridge-suite.mjs 一个文件里跑五十来个用例（h1 两个、sts 各要半分钟），给它 20 分钟；别的照旧 5 分钟
  const r = spawnSync(process.execPath, [f], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env, timeout: name.endsWith('test-bridge-suite.mjs') ? 1_200_000 : 300_000 })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  const bad = r.status !== 0
  if (bad) failed += 1
  const summary = (out.match(/^-- pass \d+ fail \d+ --$/m) ?? [`exit ${r.status ?? r.signal}`])[0]
  console.log(`${bad ? 'FAIL' : 'ok  '} ${name}  ${summary}  ${Date.now() - t0} ms`)
  if (bad || process.env.FISH_BRIDGE_TEST_VERBOSE === '1') console.log(out.split('\n').filter((l) => !l.startsWith('PASS ')).map((l) => '    ' + l).join('\n'))
}
console.log(`${files.length} 个文件，${failed} 个没过`)
process.exit(failed === 0 && files.length > 0 ? 0 : 1)
