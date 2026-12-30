// 整套旧测试（test/case-*.mjs）的入口，不带参数：构建一份 dist、拷进系统临时目录，逐个用例带参数跑（每个一个子进程、一个自己的家目录），汇总退出码。
// npm test（test/run.mjs）会自动跑到它；也能单独跑：FISH_BRIDGE_TEST=1 node test/test-bridge-suite.mjs
//
// 用例分三层（test/T2.md 有清单和理由）：
//   T0 不碰任何上游包：每次都跑。
//   T1 要上游包的公开版本（test/package.json 钉的版本，npm ci --ignore-scripts --legacy-peer-deps 装进 test/node_modules）：装了就跑，没装就跳过并说一声。
//   T2 要本地补丁版、或者上游根本不在 npm 上的包：只在维护者本机跑（FISH_BRIDGE_T2=1，再给对应的环境变量），缺省不跑。
//
// 护栏：
//   - 环境变量 FISH_BRIDGE_TEST=1 不在就不跑：测试一开头会删桥旁边的状态文件，防止有人拿装好的包当测试对象；
//   - 只拿拷贝跑：要测的桥（缺省现构建，FISH_BRIDGE_FILE 可以换一份）拷进系统临时目录下面新建的目录里才交给用例；
//     桥文件、临时目录在家目录的 .dsh / .dsh-* 下面、在任何 node_modules 下面（装好的包、DSH 的 profile）的，一律拒；
//   - 每个用例的家目录（HOME / USERPROFILE / LOCALAPPDATA）、TEMP 都指到它自己的临时目录，读不到真的 DSH、她的文件；
//   - 预加载 _lib/offline.mjs（只放行回环地址）、_lib/clock.mjs（今天本地正午起走的钟）、_resolve.mjs（@mochi-fish/* 的解析）；
//   - git 不签名（用例自己建临时仓库提交时不碰谁的签名工具）。
//
// 环境变量：
//   FISH_BRIDGE_FILE=<桥>        不构建，拿这一份（只读，拷一份再测）
//   FISH_IDENTITY_FILE_SUITE=<身份配置>  换一份身份配置（缺省 test/_lib/identity.json，假号、主人叫「兔」）
//   FISH_BRIDGE_SUITE_ONLY=<名字,…>  只跑这几个用例（case-<名字>.mjs）；FISH_BRIDGE_SUITE_SKIP=<名字,…> 不跑这几个
//   FISH_BRIDGE_ONEBOT=0.11.2|0.11.0|0.10.0|all  T1 里要真 onebot 的用例拿哪一版跑（缺省 0.11.2；all = 三版各跑一遍）
//   FISH_BRIDGE_T2=1              也跑 T2（要的包由 NOWLEDGE_DIR、DOUBAO_PAINTER_DIR、MEMEWIKI_DIR、DSH_LLM_LIB 给，缺哪个跳哪个）
//   FISH_BRIDGE_SUITE_KEEP=1      跑完留着临时目录
//   FISH_BRIDGE_SUITE_NODE_MODULES=<目录>  T1 的上游包不在 test/node_modules 时，给装着它们的 node_modules
//   FISH_BRIDGE_SUITE_VERBOSE=1   每个用例的 PASS / FAIL 行全打出来
//   FISH_BRIDGE_SUITE_JOBS=<n>    同时跑几个（缺省 1；用到固定端口的用例一律单独跑）
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const WIN = process.platform === 'win32'

// ---- 用例表 ----
// args：std = <桥副本> <临时目录>；bridge = 只给桥副本。extra：再加的参数。
// needs：fish（dsh-fish）、onebot（dsh-onebot-qq）→ T1；nowledge、painter、memewiki、dshHost → T2。
// solo：用了固定端口或很吃机器，单独跑。timeout 秒。
// features：这个用例的身份配置在缺省那份上再开 / 关的功能（比如第 33 条要 vrc）。
// ledgerPlugin：找得到证据账插件 @mochi-fish/fish-ledger（FISH_DEPS_DIR 或仓库里的 packages/fish-ledger）时，经 FISH_LEDGER_PLUGIN 交给用例，多跑「插件 + 桥」那一遍。
// env：这个用例另给的环境变量（比如第 33 条拿日志文件的时间和进程的启动时间比，要真钟：FISH_TEST_CLOCK=real）。
export const CASES = [
  { name: 'bilingual' }, { name: 'toolflat', needs: ['dshHost'] }, { name: 'fish092', needs: ['fish'] }, { name: 'qzone-write', needs: ['onebot', 'fish'] },
  { name: 'qqcard', needs: ['onebot'] }, { name: 'cards' }, { name: 'sticker', needs: ['onebot'] }, { name: 'fish090', needs: ['fish'] },
  { name: 'qzone', needs: ['onebot', 'fish'] }, { name: 'fish-gate' }, { name: 'desk-label' }, { name: 'anthropic-merge' }, { name: 'desk' },
  { name: 'switch' }, { name: 'switch', tag: 'switch-on', extra: ['name-on'] }, { name: 'fish-surface' }, { name: 'group' },
  { name: 'group', tag: 'group-on', extra: ['name-on'] }, { name: 'helper' }, { name: 'hide' }, { name: 'look-brief', needs: ['fish'] }, { name: 'mc', solo: true },
  { name: 'night' }, { name: 'poke' }, { name: 'replier' }, { name: 'racy-stamp' }, { name: 'router' }, { name: 'trim' }, { name: 'sts' }, { name: 'after' },
  { name: 'junk' }, { name: 'qqhist', needs: ['onebot'] }, { name: 'split', args: 'bridge' }, { name: 'persona-drop', args: 'bridge' },
  { name: 'mem-recall', needs: ['nowledge'] }, { name: 'retry' }, { name: 'host-hooks-misc' },
  { name: 'host-hooks-misc', tag: 'host-hooks-misc-peek', extra: ['peek-on'] }, { name: 'onebot-real', needs: ['onebot'] }, { name: 'missed', needs: ['onebot'] }, { name: 'patch-gate-mem-recall', needs: ['fish', 'nowledge'] },
  { name: 'owner-mark-labels' }, { name: 'retry-steer-refusals', needs: ['onebot', 'nowledge'] }, { name: 'nickname-and-limits', needs: ['onebot'], timeout: 900 }, { name: 'wake-digest', needs: ['fish'] }, { name: 'wake-now', needs: ['fish'] }, { name: 'recall-cols', needs: ['fish'] }, { name: 'know-growth', needs: ['fish'] }, { name: 'tool-owner', needs: ['fish'] },
  { name: 'pronoun-fish-notes', needs: ['fish'] }, { name: 'quote-image', needs: ['onebot'] }, { name: 'doubao', needs: ['onebot', 'painter'] },
  { name: 'sysprefix', needs: ['fish'] }, { name: 'seen', needs: ['fish'] }, { name: 'wincu-look' }, { name: 'fish100', needs: ['fish'] },
  { name: 'heard-gate', needs: ['fish', 'onebot'], timeout: 900 }, { name: 'heard-write', needs: ['fish', 'onebot'], timeout: 900 },
  { name: 'teach' }, { name: 'im-send-errors' }, { name: 'teach-night' }, { name: 'watch-gate' }, { name: 'watch-path-guards' },
  { name: 'memewiki-bridge', needs: ['memewiki'] }, { name: 'helper-plugin' }, { name: 'ambient-text' }, { name: 'wait-wake' },
  { name: 'vrc', features: { vrc: true }, solo: true, env: { FISH_TEST_CLOCK: 'real' } },
  { name: 'vrc-public', ledgerPlugin: true, env: { FISH_LEDGER_TEST: '1' } },
]
const T1_NEEDS = new Set(['fish', 'onebot'])
export const tierOf = (c) => ((c.needs ?? []).length === 0 ? 'T0' : (c.needs ?? []).every((n) => T1_NEEDS.has(n)) ? 'T1' : 'T2')

// ---- 护栏 ----
const norm = (p) => { let s = resolve(p); try { s = realpathSync.native(s) } catch { /* 还不在 */ } s = s.replaceAll('\\', '/'); return WIN ? s.toLowerCase() : s }
const HOME = norm(homedir())
function refuse (p, what) {
  const n = norm(p)
  const rel = n.startsWith(HOME + '/') ? n.slice(HOME.length + 1) : null
  if (rel !== null && /^\.dsh(?:[-_.][^/]*)?(?:\/|$)/.test(rel)) return `${what}在家目录的 .dsh* 下面`
  if (/(^|\/)node_modules(\/|$)/.test(n)) return `${what}在 node_modules 下面`
  if (/(^|\/)\.dsh\/(local-plugins|profiles)(\/|$)/.test(n)) return `${what}像是 DSH 的数据目录`
  return null
}
const die = (msg) => { console.error(`test-bridge-suite：${msg}`); process.exit(2) }
if (process.env.FISH_BRIDGE_TEST !== '1') die('要带 FISH_BRIDGE_TEST=1 才跑（测试一开头会删桥旁边的状态文件；别拿装好的包当测试对象）')

// ---- 上游包 ----
const NM = resolve(process.env.FISH_BRIDGE_SUITE_NODE_MODULES ?? join(HERE, 'node_modules')) // 上游包装在别处时给这个
// test/package.json 钉的三版：0.11.2 是缺省（带平常话格式 promptStyle 'plain'），0.11.0、0.10.0 做对照
const ONEBOT_VERS = { '0.11.2': join(NM, 'dsh-onebot-qq', 'lib'), '0.11.0': join(NM, 'dsh-onebot-qq-0.11.0', 'lib'), '0.10.0': join(NM, 'dsh-onebot-qq-0.10.0', 'lib') }
const ONEBOT_DEFAULT = '0.11.2'
const fishDir = join(NM, 'dsh-fish')
const LEDGER_PLUGIN = [process.env.FISH_DEPS_DIR, join(PKG, '..')].filter((x) => typeof x === 'string' && x !== '')
  .map((root) => join(resolve(root), 'fish-ledger', 'index.mjs')).find((p) => existsSync(p)) ?? null
const have = {
  fish: existsSync(join(fishDir, 'lib', 'persona.js')),
  onebot: existsSync(join(ONEBOT_VERS[ONEBOT_DEFAULT], 'inbound.js')),
  nowledge: process.env.FISH_BRIDGE_T2 === '1' && typeof process.env.NOWLEDGE_DIR === 'string' && existsSync(join(process.env.NOWLEDGE_DIR, 'src', 'recall.js')),
  painter: process.env.FISH_BRIDGE_T2 === '1' && typeof process.env.DOUBAO_PAINTER_DIR === 'string' && existsSync(process.env.DOUBAO_PAINTER_DIR),
  memewiki: process.env.FISH_BRIDGE_T2 === '1' && typeof process.env.MEMEWIKI_DIR === 'string' && existsSync(process.env.MEMEWIKI_DIR),
  dshHost: process.env.FISH_BRIDGE_T2 === '1' && typeof process.env.DSH_LLM_LIB === 'string' && existsSync(process.env.DSH_LLM_LIB),
}
const obPick = process.env.FISH_BRIDGE_ONEBOT ?? ONEBOT_DEFAULT
const obList = obPick === 'all' ? Object.keys(ONEBOT_VERS) : [obPick]
for (const v of obList) if (!(v in ONEBOT_VERS)) die(`FISH_BRIDGE_ONEBOT 只认 ${Object.keys(ONEBOT_VERS).join('、')}、all`)

// ---- 桥：构建或拿给的那份，拷进临时目录 ----
const RUN = mkdtempSync(join(tmpdir(), 'fish-bridge-suite-'))
{ const why = refuse(RUN, '临时目录'); if (why !== null) die(why) }
const keep = process.env.FISH_BRIDGE_SUITE_KEEP === '1'
const cleanup = () => { if (!keep) { try { rmSync(RUN, { recursive: true, force: true }) } catch { /* 留着也无妨 */ } } }
let BRIDGE = join(RUN, 'bridge', 'fish-bridge.mjs')
mkdirSync(dirname(BRIDGE), { recursive: true })
if (process.env.FISH_BRIDGE_FILE) {
  const src = resolve(process.env.FISH_BRIDGE_FILE)
  const why = refuse(src, '要测的桥')
  if (why !== null) die(why)
  copyFileSync(src, BRIDGE)
} else {
  const r = spawnSync(process.execPath, [join(PKG, 'scripts', 'build.mjs'), join(PKG, 'src', 'manifest.json'), '--out', BRIDGE, '--verify', '--node-check'], { encoding: 'utf8' })
  if (r.status !== 0) { cleanup(); die(`构建没过（退出码 ${r.status}）：\n${r.stdout}${r.stderr}`) }
}
const idSrc = resolve(process.env.FISH_IDENTITY_FILE_SUITE ?? join(HERE, '_lib', 'identity.json'))
const IDENTITY = join(RUN, 'identity.json')
copyFileSync(idSrc, IDENTITY)

// ---- 跑 ----
const imp = (f) => `--import=${pathToFileURL(f).href}`
const PRELOAD = [imp(join(HERE, '_resolve.mjs')), imp(join(HERE, '_lib', 'offline.mjs')), imp(join(HERE, '_lib', 'clock.mjs'))].join(' ')
const DROP = ['DSH_HOME', 'DSH_FISH_HOME', 'DSH_FISH_HOMES', 'DSH_PROFILE', 'DSH_MEME_HOME', 'FISH_LEDGER_DIR', 'FISH_LEDGER_CORE', 'FISH_LEDGER_TEST',
  'FISH_IDENTITY_FILE', 'ONEBOT_LIB', 'ONEBOT_LIBS', 'FISH_DIR', 'NOWLEDGE_DIR', 'FISH_TOMBSTONES_DIR', 'FISH_LEDGER_PLUGIN']
const only = new Set(String(process.env.FISH_BRIDGE_SUITE_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean))
const skip = new Set(String(process.env.FISH_BRIDGE_SUITE_SKIP ?? '').split(',').map((s) => s.trim()).filter(Boolean))

const runs = []
for (const c of CASES) {
  const tag = c.tag ?? c.name
  if (only.size > 0 && !only.has(c.name) && !only.has(tag)) continue
  if (skip.has(c.name) || skip.has(tag)) continue
  const tier = tierOf(c)
  const missing = (c.needs ?? []).filter((n) => !have[n])
  const vers = (c.needs ?? []).includes('onebot') ? obList : [null]
  for (const ob of vers) runs.push({ c, tag: ob !== null && obList.length > 1 ? `${tag}@onebot-${ob}` : tag, tier, missing, ob })
}

function runOne (r) {
  return new Promise((done) => {
    const { c } = r
    const base = join(RUN, 'cases', r.tag.replace(/[^a-z0-9.@-]/gi, '_'))
    const copyDir = join(base, 'copy')
    const tmp = join(base, 'tmp')
    const home = join(base, 'home')
    for (const d of [copyDir, tmp, join(home, 'AppData', 'Local'), join(home, 'AppData', 'Roaming')]) mkdirSync(d, { recursive: true })
    const P = join(copyDir, 'local-bridge.mjs')
    copyFileSync(BRIDGE, P)
    const file = join(HERE, `case-${c.name}.mjs`)
    const args = c.args === 'bridge' ? [P] : [P, join(tmp, 'x')]
    let idFile = IDENTITY
    if (c.features) {
      const id = JSON.parse(readFileSync(IDENTITY, 'utf8'))
      id.bridge = { ...id.bridge, features: { ...(id.bridge?.features ?? {}), ...c.features } }
      idFile = join(base, 'identity.json')
      writeFileSync(idFile, JSON.stringify(id, null, 2))
    }
    const env = { ...process.env }
    for (const k of DROP) delete env[k]
    Object.assign(env, {
      FISH_BRIDGE_TEST: '1',
      FISH_IDENTITY_FILE: idFile,
      HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData', 'Local'), APPDATA: join(home, 'AppData', 'Roaming'),
      TEMP: tmp, TMP: tmp, TMPDIR: tmp,
      GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'tag.gpgsign', GIT_CONFIG_VALUE_1: 'false',
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} ${PRELOAD}`.trim(),
    })
    if (have.fish) env.FISH_DIR = fishDir
    if (r.ob !== null) env.ONEBOT_LIB = ONEBOT_VERS[r.ob]
    else if (have.onebot) env.ONEBOT_LIB = ONEBOT_VERS[ONEBOT_DEFAULT]
    if (have.nowledge) env.NOWLEDGE_DIR = process.env.NOWLEDGE_DIR
    if (c.ledgerPlugin && LEDGER_PLUGIN !== null) env.FISH_LEDGER_PLUGIN = LEDGER_PLUGIN
    if (c.env) Object.assign(env, c.env)
    const t0 = Date.now()
    const child = spawn(process.execPath, [file, ...args, ...(c.extra ?? [])], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (b) => { out += b })
    child.stderr.on('data', (b) => { out += b })
    const timer = setTimeout(() => { out += `\n（${c.timeout ?? 600} 秒还没跑完，杀掉）\n`; child.kill('SIGKILL') }, (c.timeout ?? 600) * 1000)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const lines = out.split(/\r?\n/)
      const pass = lines.filter((l) => l.startsWith('PASS')).length
      const fail = lines.filter((l) => l.startsWith('FAIL')).length
      const crashed = code !== 0 && fail === 0
      done({ ...r, pass, fail, code, signal, crashed, ms: Date.now() - t0, out, lines })
    })
  })
}

const results = []
const todo = runs.filter((r) => r.tier !== 'T2' || process.env.FISH_BRIDGE_T2 === '1')
const pending = todo.filter((r) => r.missing.length === 0)
const jobs = Math.max(1, Number(process.env.FISH_BRIDGE_SUITE_JOBS ?? 1) || 1)
const solo = pending.filter((r) => r.c.solo)
const pool = pending.filter((r) => !r.c.solo)
const report = (x) => {
  const bad = x.fail > 0 || x.code !== 0
  console.log(`${bad ? 'FAIL' : 'ok  '} [${x.tier}] ${x.tag}: pass ${x.pass} fail ${x.fail}${x.code !== 0 ? `（退出码 ${x.code ?? x.signal}）` : ''}  ${(x.ms / 1000).toFixed(1)} s`)
  if (bad || process.env.FISH_BRIDGE_SUITE_VERBOSE === '1') {
    for (const l of x.lines) if (/^FAIL|Error|错误/.test(l) || process.env.FISH_BRIDGE_SUITE_VERBOSE === '1') console.log('    ' + l)
    if (x.crashed) console.log(`    FAIL ${x.tag} 没跑完：退出码 ${x.code ?? x.signal}（崩了或超时），上面的 pass 数不作数`)
  }
}
let next = 0
const worker = async () => { while (next < pool.length) { const r = pool[next++]; const x = await runOne(r); results.push(x); report(x) } }
await Promise.all(Array.from({ length: Math.min(jobs, pool.length) }, worker))
for (const r of solo) { const x = await runOne(r); results.push(x); report(x) }

for (const r of runs) {
  if (r.tier === 'T2' && process.env.FISH_BRIDGE_T2 !== '1') console.log(`skip [T2] ${r.tag}（只在维护者本机跑，见 test/T2.md）`)
  else if (r.missing.length > 0) console.log(`skip [${r.tier}] ${r.tag}（没装：${r.missing.join('、')}${r.tier === 'T1' ? '；在 test/ 里 npm ci --ignore-scripts --legacy-peer-deps' : ''}）`)
}
const bad = results.filter((x) => x.fail > 0 || x.code !== 0)
const sum = (k) => results.reduce((a, x) => a + x[k], 0)
const byTier = {}
for (const x of results) { const t = (byTier[x.tier] ??= { files: 0, pass: 0, fail: 0 }); t.files++; t.pass += x.pass; t.fail += x.fail }
console.log(`-- 跑了 ${results.length} 个（${Object.entries(byTier).map(([t, v]) => `${t}：${v.files} 个、pass ${v.pass}、fail ${v.fail}`).join('；')}），没过 ${bad.length} 个；跳过 ${runs.length - results.length} 个；pass ${sum('pass')} fail ${sum('fail')} --`)
cleanup()
process.exit(bad.length === 0 && results.length > 0 ? 0 : 1)
