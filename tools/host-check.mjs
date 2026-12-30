// 装一个真的 DSH（npm 上的公开版本），把鱼类插件一起装进临时 profile，用假模型跑完一整轮，看每个插件是不是真的能用。
// 用法和返回值见 tools/README.md。不读、不写真的 DSH_HOME、会话和账本；模型是本机假的，除了 npm 不连外网。
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const TOOLS = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(TOOLS, '..')
const win = process.platform === 'win32'
const FISH = '@ssamurias/dsh-fish'
const TC = '@mochi-fish/trillion-context'
const LIVE = '@mochi-fish/fish-live' // 在自己的仓库 mochi-fish/fish-live，那边的 CI 也用这个脚本
const SUB = '@mochi-fish/fish-subagent'
const SKILLS = '@mochi-fish/fish-skills'
const BRIDGE = '@mochi-fish/fish-bridge'
const TELEGRAM = '@mochi-fish/fish-telegram'
// 每个插件自己的页面或接口。条目「在跑」不等于能用：等着某个宿主服务的也是「在跑」，所以再敲一下门
const DOORS = { [FISH]: '/dsh-fish/whoami', [LIVE]: '/fish-live/panel/', [SKILLS]: '/fish-skills/state', [TELEGRAM]: '/api/fish-telegram/state' }
const NOTE = 'host-check-note'
const ASK = 'host-check-ask'
const SEND = 'host-check-subagent' // 看见这句就一次派两个跑腿的，各读一个文件
const PAGE = 'host-check-page'
const PRIVATE = 'host-check-private' // 记忆插件递的主人资料，分出去的不该看到
const CRAFT = 'host-check-craft' // 技能的名字：草稿一份，直接放进 DSH 技能文件夹一份
const LINES = { '【导播】': '大家好，开播检查。', '【直播间】': '看到弹幕了，检查。' }
// 另开会话播时，两条会话之间递的：现场去问、问到的答案、本体收到的问题和场记
const APART = { '【导播】已经下播': '做了什么：检查。', '【想起来了】': '想起来了，检查。', ...LINES }
const HOME = { '写给那边的自己': '开播单检查。', '来问你': '答案检查。', '下面是场记': '场记收到了。' }

const { values: opt } = parseArgs({ options: {
  dsh: { type: 'string' }, plugin: { type: 'string', multiple: true }, 'beyond-range': { type: 'boolean' },
  host: { type: 'string' }, report: { type: 'string' }, keep: { type: 'boolean' }, help: { type: 'boolean' },
} })
if (opt.help || !opt.dsh) {
  console.log('node tools/host-check.mjs --dsh <DSH 版本> [--plugin <目录、压缩包或 npm 包>]… [--beyond-range] [--host 已装好 DSH 的目录] [--report 文件] [--keep]')
  process.exit(opt.help ? 0 : 2)
}
const plugins = opt.plugin ?? [
  `${FISH}@latest`, `${TC}@latest`, `${LIVE}@latest`,
  ...['fish-bridge', 'fish-ledger', 'fish-telegram'].map(n => join(REPO, 'packages', n)),
]

const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'fish-host-check-')))
const home = join(work, 'home')
const dshHome = join(home, '.dsh')
const profile = join(dshHome, 'profiles', 'host-check')
const fishRoot = join(home, '.dsh-fish')
const ledgerRoot = join(home, '.dsh-fish-ledger')
const identityFile = join(home, 'identity.json')
const probeOut = join(work, 'probe.json')
const hostDir = resolve(opt.host ?? join(work, 'host'))
const dshPackage = join(hostDir, 'node_modules', '@deepseek-ai', 'dsh')
for (const d of [join(work, 'host'), profile, fishRoot]) mkdirSync(d, { recursive: true })

const report = { dsh: opt.dsh, node: process.version, platform: process.platform, plugins: {}, checks: [], ok: false }
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`)
}
/** 装了 name，而且版本比 a.b.c 旧 */
const before = (name, ...than) => {
  const v = report.plugins[name]?.version.split(/[.-]/).map(Number)
  const i = v ? than.findIndex((n, k) => v[k] !== n) : -1
  return i >= 0 && v[i] < than[i]
}
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(what, fn, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const v = await fn()
    if (v) return v
    if (host && host.exitCode !== null) throw new Error(`等「${what}」时 DSH 自己退出了，退出码 ${host.exitCode}`)
  }
  throw new Error(`等「${what}」超时`)
}

// 不把本机的凭据、代理和 DSH 设置带进去；所有「家目录」都指到临时目录
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !/KEY|TOKEN|SECRET|CREDENTIAL|PASSWORD|PROXY|^(DSH|FISH|BILI|ACP|TRILLION|XDG|NODE)_/i.test(k))),
  HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
  DSH_HOME: dshHome, DSH_FISH_HOME: fishRoot, FISH_IDENTITY_FILE: identityFile, FISH_LEDGER_DIR: ledgerRoot,
  DSH_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost',
}
function npm(cwd, ...args) {
  const r = spawnSync(win ? 'npm.cmd' : 'npm', [...args, '--no-audit', '--no-fund'],
    { cwd, encoding: 'utf8', shell: win, maxBuffer: 1 << 26 })
  if (r.status !== 0) throw new Error('npm 失败：' + String(r.stderr || r.error).slice(-1500))
  return r.stdout
}

// 假模型：看见问句就先叫她记一张便条，便条的结果回来以后再答一句；直播递来的话就叫她念一句
let calls = 0
/** 分活那一套：她派两个，分出去的各读一个文件，再把结果交回来。不是这一套的返回 undefined */
function delegate(body, tools, has, since) {
  const words = JSON.stringify(body.messages ?? [])
  const page = new RegExp(`读 ${PAGE}-(\\d)`).exec(words)?.[1]
  if (page && !words.includes(SEND)) {
    const back = (body.messages ?? []).findLast(m => m.role === 'tool')
    if (!back) {
      seen.children.push({ tools, words })
      return { call: [['read', { file_path: join(fishRoot, 'home', `${PAGE}-${page}.txt`) }]] }
    }
    if (!has('tool', 'line of page')) seen.childError = JSON.stringify(back.content).slice(0, 300)
    return { say: seen.childError ? '没读成' : `第 ${page} 份读完了` }
  }
  const last = JSON.stringify(since)
  for (const m of last.matchAll(/第 (\d) 份读完了/g)) {
    seen.reports.add(m[1])
    seen.marked &&= last.includes('转述给你听的')
  }
  if (tools.includes('subagent') && last.includes(SEND) && !last.includes('started subagent')) {
    return { call: [1, 2].map(n => ['subagent', { description: '读第 ' + n + ' 份', prompt: `读 ${PAGE}-${n}` }]) }
  }
}
const seen = { children: [], reports: new Set(), marked: true, home: new Set(), sheet: false, asked: false, toolBack: false, tools: [], lastTool: '' }
const model = createServer(async (req, res) => {
  let text = ''
  for await (const c of req) text += c
  const body = JSON.parse(text || '{}')
  const has = (role, s) => (body.messages ?? []).some(m => m.role === role && JSON.stringify(m.content).includes(s))
  const tools = (body.tools ?? []).map(t => t.function?.name)
  seen.catalog = JSON.stringify((body.messages ?? []).findLast(m => m.role === 'user' && JSON.stringify(m.content).includes('<available_skills>')) ?? '')
  const asked = has('user', ASK)
  const back = has('tool', NOTE)
  // 工具报错时回来的不是便条原文；留着它，检查不过时好知道为什么
  if (asked) seen.lastTool = JSON.stringify((body.messages ?? []).findLast(m => m.role === 'tool')?.content ?? '').slice(0, 400)
  if (asked) Object.assign(seen, { asked: true, tools, toolBack: seen.toolBack || back })
  // 宿主会在末尾再补一条时间提醒，所以看的是她上次说话以后的全部，不只最后一条
  const since = (body.messages ?? []).slice((body.messages ?? []).findLastIndex(m => m.role === 'assistant') + 1)
  const live = tools.includes('live_say') && Object.keys(LINES).find(k => since.some(m => m.role === 'user' && JSON.stringify(m.content).includes(k)))
  seen.crowd ||= since.some(m => m.role === 'user' && JSON.stringify(m.content).includes('检查一下弹幕'))
  const pick = lines => Object.keys(lines).find(k => since.some(m => m.role === 'user' && JSON.stringify(m.content).includes(k)))
  const stage = tools.includes('ask_myself') ? pick(APART) : undefined
  const home = tools.includes('ask_myself') ? undefined : pick(HOME)
  if (home) seen.home.add(home)
  if (stage) seen.sheet ||= has('system', HOME['写给那边的自己'])
  const job = delegate(body, tools, has, since)
  const say = job?.say ?? (stage ? APART[stage] : home ? HOME[home] : '好。')
  const call = job ? job.call : home ? undefined : stage === '【直播间】' ? ['ask_myself', { say: '', question: '检查' }] : live ? ['live_say', { text: LINES[live] }] : asked && !back && tools.includes('her_note') ? ['her_note', { action: 'add', text: NOTE }] : undefined
  const chunk = (delta, finish_reason = null) => ({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'mock', choices: [{ index: 0, delta, finish_reason }] })
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const e of [chunk({ role: 'assistant' }),
    ...stage && call ? [chunk({ content: say })] : [],
    chunk(call ? { tool_calls: (job ? call : [call]).map(([name, args], index) => ({ index, id: 'call-' + ++calls, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } : { content: say }),
    { ...chunk({}, call ? 'tool_calls' : 'stop'), usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 } }]) {
    res.write('data: ' + JSON.stringify(e) + '\n\n')
  }
  res.end('data: [DONE]\n\n')
})

let host
let logFile
function start(label) {
  rmSync(probeOut, { force: true })
  logFile = join(work, label + '.log')
  const fd = openSync(logFile, 'w')
  host = spawn(process.execPath, [join(dshPackage, 'lib', 'bin.js'),
    '--profile', 'host-check', '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: home, env, stdio: ['ignore', fd, fd], windowsHide: true })
}
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
async function stop() {
  const pids = []
  if (host && host.exitCode === null) { pids.push(host.pid); host.kill() }
  // 压缩代理是单独的进程，宿主退了它还在。只认这次临时家目录里它自己登记的进程号
  const walk = dir => { for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else { const pid = readJson(p)?.pid; if (Number.isInteger(pid) && pid > 1) pids.push(pid) }
  } }
  walk(join(home, '.local', 'state', 'trillion-context', 'instances'))
  for (const pid of pids) try { process.kill(pid) } catch { /* 已经退了 */ }
  for (let i = 0; i < 40 && pids.some(alive); i++) await sleep(200)
  for (const pid of pids.filter(alive)) try { process.kill(pid, 'SIGKILL') } catch { /* 同上 */ }
  host = undefined
}

/** 起宿主、登录，等探针报完每个插件的状态。 */
async function boot(label) {
  start(label)
  const url = await until('网页起来', () => /http:\/\/\S+\?token=\S+/.exec(readFileSync(logFile, 'utf8'))?.[0])
  const r = await fetch(url, { redirect: 'manual' })
  const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const origin = new URL(url).origin
  const rows = await until('插件装完', () => readJson(probeOut))
  const get = (path, body) => fetch(origin + path, { signal: AbortSignal.timeout(180_000), headers: { cookie, ...(body && { 'content-type': 'application/json', 'x-fish-webui': '1' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }) })
  const refused = readFileSync(logFile, 'utf8').split('\n').filter(l => /skipping profile bundle|disabling profile plugin/.test(l))
  for (const [name, p] of Object.entries(report.plugins)) {
    const no = refused.some(l => l.includes(p.id) || l.includes(name))
    const mine = rows.filter(row => row.name === name || row.name.startsWith(name + '/'))
    const bad = mine.filter(row => row.state !== 2)
    check(`${label}：${name} 装上并跑起来`, !no && mine.length && !bad.length,
      no ? `被宿主跳过，声明的是 ${p.range}` : !mine.length ? '没有这一条' : bad.map(b => `${b.id} 状态 ${b.state} ${b.error}`).join('；'))
  }
  for (const [name, door] of Object.entries(DOORS)) if (report.plugins[name]) {
    let status
    await until(door, async () => { status = (await get(door)).status; return status === 200 }, 30_000).catch(() => {})
    check(`${label}：${name} 的 ${door} 打得开`, status === 200, String(status))
  }
  return get
}

/** 开一场：连上舞台页，开播，递一条弹幕，看她两次都出声。apart：另开会话播，再看开播单、问本体、场记都递到了。alone：没有本体，只有公开交接单。 */
async function show(get, apart = false, alone = false) { // 缺省是另开会话，要写明白
  const at = name => (alone ? '没有本体也能播：' : apart ? '另开会话播：' : '') + name
  const page = await get('/fish-live/panel/')
  check(at('直播控制台打得开'), page.status === 200, String(page.status))
  if (page.status !== 200) return
  const state = async () => (await get('/fish-live/panel/state')).json()
  const said = line => until('念出来', async () => (await state()).recent.some(r => r.type === 'say' && line.startsWith(r.text)), 40_000).then(() => true, () => false)
  const { key } = await state()
  const stage = await get(`/fish-live/stage/${key}/events`) // 开着不读，就算舞台页连上了
  const started = await get('/fish-live/panel/start', alone ? { handoff: '检查', confirm: true } : { apart })
  if ((apart || alone) && /^0\.2\.[0-2]\b/.test(report.dsh)) {
    // 0.2.2 和更早的没有封会话要的接口，应该一开始就说清楚
    const { error = '' } = started.status === 200 ? {} : await started.json()
    check(at('旧 DSH 封不住，开播前就拒绝'), error.includes('太旧'), error)
    await get('/fish-live/panel/stop', {})
    return stage.body.cancel()
  }
  check(at('开播'), started.status === 200, started.status === 200 ? '' : (await started.json()).error)
  check(at('导播的话递给了她，她出了声'), await said(alone ? '好。' : LINES['【导播】']))
  await get('/fish-live/panel/event', { user: '观众', text: '检查一下弹幕' })
  check(at('弹幕递给了她，她出了声'), alone ? await until('答弹幕', () => seen.crowd, 40_000).catch(() => false) : await said(LINES['【直播间】']), (await state()).error ?? '')
  if (apart) check(at('问本体，答案递回来，她接着说'), await said(APART['【想起来了】']), (await state()).error ?? '')
  await get('/fish-live/panel/stop', {})
  await stage.body.cancel()
  if (!apart) return
  await until('场记交回去', async () => !(await state()).recapping).catch(() => {})
  check(at('开播单带进了直播那条会话'), seen.sheet)
  check(at('开播单、问题、场记都到了本体'), seen.home.size === 3, [...seen.home].join('、') + ((await state()).error ?? ''))
}

try {
  console.log(`DSH ${opt.dsh}，Node ${process.version}，${process.platform}`)
  // 目录先打成包（跑它自己的 prepack，桥的 dist 靠这一步生成）再装，和用户从 npm 装到的东西一样
  const pack = dir => join(work, JSON.parse(npm(dir, 'pack', '--json', '--pack-destination', work).replace(/^[^]*?(?=^\[\s*\{)/m, ''))[0].filename)
  // 依赖里版本号和仓库里一样的自家包也用仓库里的：改版本号的 PR 合并前，npm 上还没有那个版本
  const overrides = {}
  const packOwn = manifest => {
    for (const [name, version] of Object.entries(manifest?.dependencies ?? {})) {
      const dir = join(TOOLS, '..', 'packages', name.split('/').at(-1))
      const own = readJson(join(dir, 'package.json'))
      if (overrides[name] || own?.name !== name || own.version !== version) continue
      overrides[name] = 'file:' + pack(dir).replaceAll('\\', '/')
      packOwn(own)
    }
  }
  const specs = plugins.map(p => {
    if (!existsSync(p) || p.endsWith('.tgz')) return p
    packOwn(readJson(join(p, 'package.json')))
    return pack(p)
  })
  if (!opt.host) {
    writeFileSync(join(hostDir, 'package.json'), '{"private":true}')
    npm(hostDir, 'install', '--ignore-scripts', `@deepseek-ai/dsh@${opt.dsh}`)
  }
  const actual = readJson(join(dshPackage, 'package.json'))?.version
  if (!actual || (/^\d/.test(opt.dsh) && actual !== opt.dsh)) throw new Error(`装到的 DSH 是 ${actual}，不是 ${opt.dsh}`)
  if (actual !== opt.dsh) console.log(`${opt.dsh} 现在是 ${actual}`)
  report.dsh = actual
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ name: 'host-check', private: true, overrides }))
  npm(profile, 'install', '--ignore-scripts', '--legacy-peer-deps', ...specs) // 插件的宿主依赖由宿主自己给
  const pkg = readJson(join(profile, 'package.json'))
  const exempt = {}
  for (const name of Object.keys(pkg.dependencies)) {
    const m = readJson(join(profile, 'node_modules', name, 'package.json'))
    report.plugins[name] = { version: m.version, range: m.engines?.dsh ?? '（没写）', id: name.split('/').at(-1) }
    exempt[`${name}@${m.version}`] = [actual]
  }
  const names = Object.keys(report.plugins)
  // 和 dsh plugin add 一样：带补丁的进 bundles。0.3.0 以前的桥没带，要手动插
  const bundled = n => readJson(join(profile, 'node_modules', n, 'package.json'))?.dsh?.bundle?.patch
  pkg.dsh = { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...names.filter(bundled)] } }
  writeFileSync(join(profile, 'package.json'), JSON.stringify(pkg, null, 2))
  if (opt['beyond-range']) writeFileSync(join(profile, 'compatibility.json'), JSON.stringify(exempt))

  await new Promise(r => model.listen(0, '127.0.0.1', r))
  // JSON 也是 YAML
  writeFileSync(join(profile, 'cordis.yml'), '[]\n')
  const patchFile = join(profile, 'cordis.patch.yml')
  const patch = [
    { insert: [...names.filter(n => !bundled(n)).map(n => ({ id: n.split('/').at(-1), name: n })), { id: 'host-check-probe', name: pathToFileURL(join(work, 'probe.mjs')).href },
      { id: 'fish-keeper-recorder', name: pathToFileURL(join(TOOLS, 'keeper', 'recorder.mjs')).href, config: { interval: 500 } }] },
    { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { mock: { api: 'openai-completions', baseURL: `http://127.0.0.1:${model.address().port}/v1`,
      headers: { Authorization: 'Bearer mock' }, models: [{ id: 'mock', name: 'mock', contextWindow: 128000, maxTokens: 4096, reasoningEfforts: false }] } } } },
    { id: 'agent-default-model', config: { provider: 'mock', model: 'mock' } },
  ]
  writeFileSync(patchFile, JSON.stringify(patch))
  writeFileSync(join(work, 'probe.mjs'), `
import { writeFileSync } from 'node:fs'
export const name = 'host-check-probe'
export function apply(ctx) {
  // 等条目的状态连着两秒不变再报；0 等依赖、1 装载中、2 在跑
  let last = '', same = 0
  const timer = setInterval(() => {
    const rows = [...ctx.loader.entries()].map(e => ({ id: e.options.id, name: e.options.name, state: e.fiber?.state, error: String(e.fiber?._error ?? '').slice(0, 300) }))
    const now = JSON.stringify(rows)
    same = now === last ? same + 1 : 0
    last = now
    if (same === 8) { clearInterval(timer); writeFileSync(${JSON.stringify(probeOut)}, now) }
  }, 250)
  ctx.effect(() => () => clearInterval(timer))
  // 学记忆插件：给每个分出去的递一份主人的资料
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    const d = await next()
    if (d.kind === 'reject' || agent.session.header?.origin !== 'subagent') return d
    const add = form => ({ id: 'probe-' + form + '-' + Math.random(), role: 'user', content: [{ type: 'text', text: ${JSON.stringify(PRIVATE)} }],
      source: { kind: 'plugin:host-check', form, ...form === 'snapshot' && { sections: [{ name: 'host-check', text: ${JSON.stringify(PRIVATE)} }] } } })
    return { ...d, messages: [...d.messages, add('snapshot'), add('recall')] }
  }, { prepend: true })
}
`)
  writeFileSync(join(fishRoot, 'config.json'), JSON.stringify({ wakesPerDay: 0, browse: { enabled: false }, diary: { enabled: false }, backup: { enabled: false },
    cloud: { enabled: false }, comment: { enabled: false }, at: { enabled: false }, proactive: { enabled: false },
    // 宿主自己的工具、派活的 subagent 要点名才给她。自家插件的由插件自己报上来，要打开自动放行；1.4.7 以前的本体不问，还得点名
    tools: { fromPlugins: true, allow: ['subagent', 'subagent_fork', 'web_search', 'web_fetch', ...before(FISH, 1, 4, 7) ? ['compress', 'decompress', 'search_context', 'live_say', 'im_send'] : []] } }))
  const identity = readJson(join(REPO, 'packages', 'config', 'example.identity.json'))
  Object.assign(identity, { mainSession: { by: 'fish-home', file: join(fishRoot, 'home.json') }, ledgerRoot })
  if (before(BRIDGE, 0, 3, 0)) identity.bridge.profile = 'host-check' // 以前的桥不问宿主，要写明
  writeFileSync(identityFile, JSON.stringify(identity))
  const made = spawnSync(process.execPath, [join(TOOLS, 'init-ledger.mjs'), identityFile], { env, encoding: 'utf8' })
  if (made.status !== 0) throw new Error('建测试账本失败：' + made.stderr)
  // 门真的挡。0.3.0 以前的桥和账本不认识直播，有观众说话的那几轮，出声要在这里点名
  writeFileSync(join(ledgerRoot, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', ...(before(BRIDGE, 0, 3, 0) || before('@mochi-fish/fish-ledger', 0, 3, 0)) && { allowTools: ['live_say'] } }))

  const get = await boot('第一次启动')
  if (report.plugins[FISH]) {
    // 她的路由在启动的最后才登记，比插件「在跑」晚；慢的机器上直接递话会得到空的 404
    await until('她的接口能用', async () => (await get('/dsh-fish/whoami')).status === 200)
    const said = await (await get('/dsh-fish/say', { text: ASK })).json()
    check('她收到一句话', said.ok, said.ok ? '' : JSON.stringify(said).slice(0, 300))
    await until('她用完工具', () => seen.toolBack).catch(() => {})
    check('完整的一轮：模型叫工具，工具跑完，结果回到模型', seen.toolBack && JSON.stringify(readJson(join(fishRoot, 'notes.json')) ?? '').includes(NOTE),
      !seen.asked ? '问句没到模型' : `模型看见 ${seen.tools.length} 个工具${seen.toolBack ? '' : `，${seen.tools.includes('her_note') ? '有' : '没有'} her_note，最后的工具结果：${seen.lastTool}`}`)
    report.tools = seen.tools
    if (report.plugins[TC]) check('压缩工具交到了模型手里', seen.tools.includes('compress'), '')
    if (report.plugins['@mochi-fish/fish-ledger']) {
      const dir = join(ledgerRoot, 'plugin')
      const wrote = () => existsSync(dir) && readdirSync(dir).some(f => /^ledger-.*\.jsonl$/.test(f) && readFileSync(join(dir, f), 'utf8').trim())
      await until('账本记下这一轮', wrote, 15_000).catch(() => {})
      check('账本记下了这一轮', wrote())
    }
  }
  if (report.plugins[BRIDGE]) {
    const status = readJson(join(dshHome, 'fish-bridge', 'local-bridge.status.json'))
    report.bridge = status
    check('桥写了状态文件', status)
  }
  const running = await until('版本记录', () => readJson(join(dshHome, 'keeper', 'running.json')), 20_000).catch(() => undefined)
  const recorded = name => running?.plugins.some(p => p.package === name && p.version === report.plugins[name].version && p.state === 'active' && p.sha256)
  const unrecorded = names.filter(n => !recorded(n))
  check('版本记录和装的一致', running?.dsh === actual && !running.skipped.length && !unrecorded.length,
    !running ? '没写出来' : `DSH ${running.dsh}${unrecorded.length ? '，没记对：' + unrecorded.join('、') : ''}`)
  // 要试就用 --plugin 点名（只支持 DSH 0.4 起，缺省不装）。0.3.0 以前的桥把 subagent 藏着，她手上没有就不试
  if (report.plugins[SUB] && seen.tools.includes('subagent')) {
    mkdirSync(join(fishRoot, 'home'), { recursive: true })
    for (const n of [1, 2]) writeFileSync(join(fishRoot, 'home', `${PAGE}-${n}.txt`), 'line of page ' + n)
    await get('/dsh-fish/say', { text: SEND })
    await until('两份都交回来', () => seen.reports.size === 2, 60_000).catch(() => {})
    check('一次派两个，各读一份，都交回来了', seen.reports.size === 2, `派了 ${seen.children.length}，回来 ${seen.reports.size} ${seen.childError ?? ''}`)
    check('交回来的写明是转述', seen.reports.size && seen.marked)
    const LOOK = ['read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch']
    const extra = [...new Set(seen.children.flatMap(c => c.tools))].filter(n => !LOOK.includes(n))
    // 上网那两个要等 DSH 查过能不能用才给出来，比别的工具晚
    const lost = LOOK.filter(n => seen.tools.includes(n) && !seen.children.every(c => c.tools.includes(n)))
    check('她有的看的工具，分出去的都有', seen.children.length && !lost.length, lost.length ? '少了 ' + lost.join('、') : seen.children[0]?.tools.join('、'))
    check('别的插件给的主人资料，没到分出去的手里', seen.children.length && seen.children.every(c => !c.words.includes(PRIVATE)))
    check('分出去的只有看的工具，没带上她的身份', seen.children.length && !extra.length && seen.children.every(c => c.words.includes('你是一个跑腿的') && !c.words.includes('大肥鱼')), extra.join('、').slice(0, 600))
  }
  if (report.plugins[SKILLS] && report.plugins[FISH]) {
    const put = (dir, text) => { mkdirSync(join(dir, CRAFT), { recursive: true }); writeFileSync(join(dir, CRAFT, 'SKILL.md'), `---\nname: ${CRAFT}\ndescription: ${text}\n---\n${text}\n`) }
    put(join(dshHome, 'skills'), 'planted')
    put(join(fishRoot, 'home', 'skill-drafts'), 'draft')
    // 每说一句，她这一步看到的技能清单就是最新的
    const listed = async () => { seen.catalog = ''; await get('/dsh-fish/say', { text: '看看技能' }); await until('技能清单', () => seen.catalog, 15_000).catch(() => {}); return seen.catalog.includes(CRAFT) }
    await sleep(1000) // 等 DSH 发现新文件夹
    check('没点头的技能，她看不见', !await listed() && seen.catalog.includes('my-skills'))
    const page = async (action, body) => (await get('/fish-skills/' + action, body)).json()
    const { hash } = (await page('state')).skills.find(s => s.name === CRAFT) ?? {}
    // 她这一轮没完时点不了，等她停下来
    const nod = await until('点头', async () => { const r = await page('approve', { name: CRAFT, hash }); return !r.error && r }, 15_000).catch(e => ({ error: e.message }))
    check('点了头的，她马上看得见，内容是草稿那份', !nod.error && await listed() && /draft/.test(seen.catalog) && !/planted/.test(seen.catalog), nod.error)
  }
  const session = readJson(join(fishRoot, 'home.json'))?.sessionId
  await stop()
  // 直播接在她自己的会话里播，要先知道那条会话的编号，所以放在重启以后查
  if (report.plugins[LIVE] && session) patch.push({ id: 'fish-live', config: { session } })
  writeFileSync(patchFile, JSON.stringify(patch))
  const again = await boot('重启')
  if (report.plugins[LIVE] && session) { await show(again, false); await show(again, true) }
  else if (report.plugins[LIVE]) await show(again, false, true)
  report.ok = report.checks.every(c => c.ok)
} catch (err) {
  check('跑完整套检查', false, err.message)
} finally {
  await stop()
  model.closeAllConnections()
  model.close()
  if (opt.report) writeFileSync(opt.report, JSON.stringify(report, null, 2) + '\n')
  if (!report.ok && logFile && existsSync(logFile)) console.log('\n宿主日志的结尾：\n' + readFileSync(logFile, 'utf8').replace(/token=\S+/g, 'token=…').slice(-3000))
  if (opt.keep) console.log('临时目录留着：' + work)
  else rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
process.exitCode = report.ok ? 0 : 1
