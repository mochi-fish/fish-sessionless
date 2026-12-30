// 插件自由组合的检查：单装、两两一起、少装一个、全装，每一种都照用户的装法（dsh plugin add）装进一个全新的家，
// 除了假模型什么都不配，看宿主起不起得来、每个插件在不在跑、页面打不打得开、普通会话和她各能不能聊完一轮、该给她的工具到没到她手上。
// 用法见 tools/README.md。不碰真的 DSH_HOME；除了 npm 不连外网。
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const TOOLS = dirname(fileURLToPath(import.meta.url))
const PACKAGES = resolve(TOOLS, '..', 'packages')
const win = process.platform === 'win32'

// 短名 → 从哪儿装。tools：该到她手上的工具，everyone 的普通会话也该有；door：该打得开的页面或接口；
// needs：缺了就只能待着的那几个，这时要在日志里说出来，不能一声不吭
const ALL = {
  fish: { from: '@ssamurias/dsh-fish@latest', door: '/dsh-fish/whoami' },
  trillion: { from: '@mochi-fish/trillion-context@latest', tools: ['compress'], everyone: true },
  live: { from: '@mochi-fish/fish-live@latest', door: '/fish-live/panel/' },
  bridge: { from: join(PACKAGES, 'fish-bridge'), tools: ['im_send'] },
  ledger: { from: join(PACKAGES, 'fish-ledger') },
  telegram: { from: join(PACKAGES, 'fish-telegram'), needs: ['bridge'], door: '/api/fish-telegram/state' },
  subagent: { from: join(PACKAGES, 'fish-subagent'), needs: ['fish'], tools: ['subagent'] },
  skills: { from: join(PACKAGES, 'fish-skills'), tools: ['skill'], everyone: true, door: '/fish-skills/state' },
}
const IDS = Object.keys(ALL)
const HELLO = 'combo-check-hello'
const REFUSED = /做不到|不能用这个|这一下在这一轮不开|unknown tool/

const { values: opt } = parseArgs({ options: {
  dsh: { type: 'string' }, host: { type: 'string' }, from: { type: 'string', multiple: true }, only: { type: 'string', multiple: true },
  every: { type: 'boolean' }, jobs: { type: 'string', default: '3' }, report: { type: 'string' }, keep: { type: 'boolean' }, help: { type: 'boolean' },
} })
if (opt.help || !opt.dsh) {
  console.log('node tools/combo-check.mjs --dsh <DSH 版本> [--only fish+live]… [--every] [--from live=<目录、压缩包或 npm 包>]… [--jobs 3] [--host 已装好 DSH 的目录] [--report 文件] [--keep]')
  process.exit(opt.help ? 0 : 2)
}
for (const s of opt.from ?? []) {
  const [id, ...rest] = s.split('=')
  if (!ALL[id] || !rest.length) { console.log('认不出：' + s); process.exit(2) }
  ALL[id].from = rest.join('=')
}

const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'fish-combo-')))
const hostDir = resolve(opt.host ?? join(work, 'host'))
const bin = join(hostDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }
const sleep = ms => new Promise(r => setTimeout(r, ms))

function run(cmd, args, { cwd, env, shell = false } = {}) {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { cwd, env, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    p.stdout.on('data', d => { out += d })
    p.stderr.on('data', d => { out += d })
    p.on('error', fail)
    p.on('close', code => code === 0 ? done(out) : fail(new Error(`${args.slice(0, 5).join(' ')} 失败：${out.slice(-1500)}`)))
  })
}
const npm = (cwd, ...args) => run(win ? 'npm.cmd' : 'npm', [...args, '--no-audit', '--no-fund'], { cwd, shell: win })
// Windows 上这一项叫 Path；照原来的名字改，免得同时有两份
const PATH = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'
let path = process.env[PATH]

/** 假模型：听到招呼，就把手上我们关心的工具各叫一次，再答一句 */
const wanted = new Set(IDS.flatMap(id => ALL[id].tools ?? []))
const ARGS = { compress: {}, subagent: { description: '看看', prompt: '看看这里有什么' }, skill: { name: 'my-skills', skill: 'my-skills' } }
let calls = 0
const heard = new Map() // 哪一组、谁 → { tools, called: [{ id, name }], results: [{ id, text }] }
const model = createServer(async (req, res) => {
  let text = ''
  for await (const c of req) text += c
  const body = JSON.parse(text || '{}')
  const messages = body.messages ?? []
  const key = new RegExp(`${HELLO}-(\\w+-\\w+)`).exec(JSON.stringify(messages.filter(m => m.role === 'user')))?.[1]
  const tools = (body.tools ?? []).map(t => t.function?.name)
  const results = messages.filter(m => m.role === 'tool').map(m => ({ id: m.tool_call_id, text: JSON.stringify(m.content) }))
  let picks = []
  // 起标题的那种请求也带着这句话，但一个工具也没有，不算
  if (key && tools.length) {
    const was = heard.get(key)
    if (!was) picks = tools.filter(n => wanted.has(n)).map(name => ({ id: 'call-' + ++calls, name }))
    if (!was || results.length) heard.set(key, { tools: was?.tools ?? tools, called: was?.called ?? picks, results })
  }
  const chunk = (delta, finish_reason = null) => ({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'mock', choices: [{ index: 0, delta, finish_reason }] })
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const delta = picks.length ? { tool_calls: picks.map(({ id, name }, index) => ({ index, id, type: 'function', function: { name, arguments: JSON.stringify(ARGS[name] ?? {}) } })) } : { content: '好。' }
  for (const e of [chunk({ role: 'assistant' }), chunk(delta), { ...chunk({}, picks.length ? 'tool_calls' : 'stop'), usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 } }]) res.write('data: ' + JSON.stringify(e) + '\n\n')
  res.end('data: [DONE]\n\n')
})

/** 探针：报每一条的状态，等 tools 都登记了，再开一条普通会话说句话 */
const probe = (out, dir, hello, tools) => `
import { writeFileSync } from 'node:fs'
export const name = 'combo-probe'
export function apply(ctx) {
  const report = {}
  const save = () => writeFileSync(${JSON.stringify(out)}, JSON.stringify(report))
  let last = '', same = 0
  const timer = setInterval(() => {
    const rows = [...ctx.loader.entries()].map(e => ({ id: e.options.id, name: e.options.name, state: e.fiber?.state, error: String(e.fiber?._error ?? '').slice(0, 300) }))
    const now = JSON.stringify(rows)
    same = now === last ? same + 1 : 0
    last = now
    if (same === 8) { clearInterval(timer); report.rows = rows; save() }
  }, 250)
  ctx.effect(() => () => clearInterval(timer))
  ctx.inject(['sessionController', 'workspaceRegistry', 'tools'], async inner => {
    try {
      const sc = inner.get('sessionController'), reg = inner.get('workspaceRegistry')
      for (let i = 0; !report.rows && i < 200; i++) await new Promise(r => setTimeout(r, 200))
      // 压缩代理是另一个进程，机器忙时起得慢；插件自己只等两秒就先算装好，工具晚一点才登记。一直不来的，照样往下走，由后面报
      const here = n => { try { return inner.tools.get(n) !== undefined } catch { return false } }
      for (let i = 0; !${JSON.stringify(tools)}.every(here) && i < 150; i++) await new Promise(r => setTimeout(r, 200))
      const id = crypto.randomUUID()
      inner.on('session/event', (s, e) => {
        if (String(s?.id ?? '') !== id || e.type !== 'turn/end') return
        report.plain = e.data?.reason?.kind ?? 'unknown'
        report.plainError = JSON.stringify(e.data?.reason ?? {}).slice(0, 400)
        save()
      })
      const ws = await reg.create(${JSON.stringify(dir)}, 'combo')
      await sc.create({ workspaceId: ws.id, sessionId: id })
      await sc.prompt({ requestId: crypto.randomUUID(), sessionId: id, mode: 'queue', content: [{ type: 'text', text: ${JSON.stringify(hello)} }] }, AbortSignal.timeout(60000))
    } catch (err) { report.plain = 'error'; report.plainError = String(err?.stack ?? err).slice(0, 600); save() }
  })
}
`

const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
/** 压缩代理是单独的进程，只认这个临时家里它自己登记的 */
function proxies(dir, found = []) {
  for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    const p = join(dir, e.name)
    if (e.isDirectory()) proxies(p, found)
    else { const pid = readJson(p)?.pid; if (Number.isInteger(pid) && pid > 1) found.push(pid) }
  }
  return found
}

async function check(ids, specs, overrides) {
  const label = ids.join('+')
  const tag = ids.map(i => i[0] + i.at(-1)).join('')
  const problems = []
  const dir = join(work, tag)
  const home = join(dir, 'home')
  const dshHome = join(home, '.dsh')
  const profile = join(dshHome, 'profiles', 'web')
  const seat = join(dir, 'workspace')
  for (const d of [home, seat]) mkdirSync(d, { recursive: true })
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) =>
      !/KEY|TOKEN|SECRET|CREDENTIAL|PASSWORD|^(DSH|FISH|BILI|ACP|TRILLION|XDG|NODE)_/i.test(k) || k === 'NODE_EXTRA_CA_CERTS')),
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    DSH_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost', npm_config_store_dir: join(work, 'store'), [PATH]: path,
  }
  const logFile = join(dir, 'host.log')
  let host
  const log = () => existsSync(logFile) ? readFileSync(logFile, 'utf8').replace(/\u001b\[[0-9;]*m/g, '').replace(/token=\S+/g, 'token=…') : ''
  const until = async (what, fn, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
      const v = await fn()
      if (v) return v
      if (host.exitCode !== null) throw new Error(`等「${what}」时 DSH 自己退出了，退出码 ${host.exitCode}`)
    }
    throw new Error(`等「${what}」超时`)
  }
  try {
    // 先空装一次，好放上自家还没发的依赖
    await run(process.execPath, [bin, 'plugin', '--profile', 'web', 'list'], { cwd: home, env }).catch(() => {})
    if (Object.keys(overrides).length) writeFileSync(join(profile, 'pnpm-workspace.yaml'), readFileSync(join(profile, 'pnpm-workspace.yaml'), 'utf8') + '\noverrides: ' + JSON.stringify(overrides) + '\n')
    for (const id of ids) await run(process.execPath, [bin, 'plugin', '--profile', 'web', 'add', specs[id]], { cwd: home, env })
    // 本体不会自己放行，照 README 说的做：1.4.6 和更早的全靠手填；新的打开「自动放行」，派活的 subagent 还是要手填
    const [major, minor, patch] = readJson(join(profile, 'node_modules', '@ssamurias', 'dsh-fish', 'package.json'))?.version.split('.').map(Number) ?? []
    if (major !== undefined) {
      const old = major === 1 && (minor < 4 || (minor === 4 && patch < 7))
      mkdirSync(join(home, '.dsh-fish'), { recursive: true })
      writeFileSync(join(home, '.dsh-fish', 'config.json'), JSON.stringify({ tools: { fromPlugins: true, allow: ids.flatMap(id => ALL[id].tools ?? []).filter(n => old || n === 'subagent') } }))
    }
    const patchFile = join(profile, 'cordis.patch.yml')
    writeFileSync(join(dir, 'probe.mjs'), probe(join(dir, 'probe.json'), seat, `${HELLO}-${tag}-plain`, ids.flatMap(id => ALL[id].everyone ? ALL[id].tools : [])))
    writeFileSync(patchFile, JSON.stringify([
      { insert: [{ id: 'combo-probe', name: pathToFileURL(join(dir, 'probe.mjs')).href }] },
      { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { mock: { api: 'openai-completions', baseURL: `http://127.0.0.1:${model.address().port}/v1`,
        headers: { Authorization: 'Bearer mock' }, models: [{ id: 'mock', name: 'mock', contextWindow: 128000, maxTokens: 4096, reasoningEfforts: false }] } } } },
      { id: 'agent-default-model', config: { provider: 'mock', model: 'mock' } },
    ]))
    const fd = openSync(logFile, 'w')
    host = spawn(process.execPath, [bin, '--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: home, env, stdio: ['ignore', fd, fd], windowsHide: true })
    const url = await until('网页起来', () => /http:\/\/\S+\?token=\S+/.exec(readFileSync(logFile, 'utf8'))?.[0])
    const { rows } = await until('插件装完', () => readJson(join(dir, 'probe.json')))
    for (const id of ids) {
      const { name } = specs.manifests[id]
      const mine = rows.filter(r => r.name === name || r.name.startsWith(name + '/'))
      const bad = mine.filter(r => r.state !== 2)
      if (!mine.length) problems.push(`${id} 没跑：装上了，宿主没有加载它`)
      else if (bad.length) problems.push(`${id} 没跑起来：${bad.map(b => `${b.id} 状态 ${b.state} ${b.error}`).join('；')}`)
    }
    const { plain, plainError } = await until('普通会话答完', () => { const p = readJson(join(dir, 'probe.json')); return p?.plain && p }, 60_000)
    if (plain !== 'completed') problems.push(`普通会话没答完：${plainError}`)
    const see = who => heard.get(`${tag}-${who}`)
    const reach = (who, of) => {
      for (const id of of) for (const tool of ALL[id].tools ?? []) {
        const got = see(who)
        const at = who === 'her' ? '她' : '普通会话'
        if (!got?.tools.includes(tool)) { problems.push(`${id} 的 ${tool} 没到${at}手上`); continue }
        const call = got.called.find(c => c.name === tool)
        const answer = got.results.find(r => r.id === call?.id)?.text
        if (answer === undefined) problems.push(`${id} 的 ${tool}，${at}叫了没有下文`)
        else if (REFUSED.test(answer)) problems.push(`${id} 的 ${tool} ${at}看得见用不了：${answer.slice(0, 160)}`)
      }
    }
    reach('plain', ids.filter(id => ALL[id].everyone))
    const r = await fetch(url, { redirect: 'manual' })
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
    const get = (path, body) => fetch(new URL(url).origin + path, { signal: AbortSignal.timeout(120_000), headers: { cookie, ...(body && { 'content-type': 'application/json', 'x-fish-webui': '1' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
    // 路由在启动的最后才登记，比「在跑」晚一点
    for (const id of ids) if (ALL[id].door) {
      let status
      await until(ALL[id].door, async () => { status = (await get(ALL[id].door)).status; return status === 200 }, 20_000).catch(() => problems.push(`${id} 的 ${ALL[id].door} 打不开：${status}`))
    }
    if (ids.includes('fish')) {
      const said = await (await get('/dsh-fish/say', { text: `${HELLO}-${tag}-her` })).json()
      if (!said.ok) problems.push('她没收到话：' + JSON.stringify(said).slice(0, 300))
      const called = () => { const h = see('her'); return h && (!h.called.length || h.results.length >= h.called.length) }
      await until('她答完', called, 40_000).catch(() => problems.push('她没答完：' + JSON.stringify(see('her') ?? '问句没到模型').slice(0, 200)))
      reach('her', ids)
    }
    // 缺东西的要自己说出来
    for (const id of ids) {
      const lack = (ALL[id].needs ?? []).filter(n => !ids.includes(n))
      const short = specs.manifests[id].name.split('/').at(-1)
      if (lack.length && !log().split('\n').some(l => l.includes(short) && /没装|没有|找不到|要先装|先装/.test(l))) problems.push(`${id} 缺 ${lack.join('、')}，日志里没说`)
    }
    for (const l of log().split('\n')) if (/unhandled|uncaught|TypeError|ReferenceError/i.test(l)) { problems.push('日志里有错：' + l.trim().slice(0, 240)); break }
  } catch (err) { problems.push(err.message) } finally {
    const pids = [...host && host.exitCode === null ? [host.pid] : [], ...proxies(join(home, '.local', 'state', 'trillion-context', 'instances'))]
    for (const pid of pids) try { process.kill(pid) } catch { /* 已经退了 */ }
    for (let i = 0; i < 40 && pids.some(alive); i++) await sleep(200)
    for (const pid of pids.filter(alive)) try { process.kill(pid, 'SIGKILL') } catch { /* 同上 */ }
  }
  const tools = { plain: heard.get(`${tag}-plain`)?.tools, her: heard.get(`${tag}-her`)?.tools }
  const result = { combo: label, ok: !problems.length, problems, tools, results: { plain: heard.get(`${tag}-plain`)?.results, her: heard.get(`${tag}-her`)?.results }, log: log().slice(-6000) }
  console.log(`${result.ok ? '✓' : '✗'} ${label}${problems.map(p => '\n    ' + p).join('')}`)
  if (!opt.keep) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  return result
}

/** 单装、两两、少一个、全装；--every 是全部子集 */
function combos() {
  if (opt.only) return opt.only.map(s => s.split('+').map(x => { if (!ALL[x]) { console.log('认不出：' + x); process.exit(2) } return x }))
  const subsets = Array.from({ length: 2 ** IDS.length - 1 }, (_, n) => IDS.filter((_, i) => (n + 1) >> i & 1))
  return subsets.filter(s => opt.every || s.length <= 2 || s.length >= IDS.length - 1).sort((a, b) => a.length - b.length)
}

const results = []
try {
  const list = combos()
  const used = [...new Set(list.flat())]
  // dsh plugin add 靠 pnpm。没装的机器（CI）给它装一份最新的，用户现在装到的也是这个
  if (!await run('pnpm', ['--version'], { shell: win }).catch(() => false)) {
    mkdirSync(join(work, 'pnpm'))
    writeFileSync(join(work, 'pnpm', 'package.json'), '{"private":true}')
    await npm(join(work, 'pnpm'), 'install', '--ignore-scripts', 'pnpm@latest')
    path = join(work, 'pnpm', 'node_modules', '.bin') + delimiter + path
  }
  if (!opt.host) {
    mkdirSync(hostDir, { recursive: true })
    writeFileSync(join(hostDir, 'package.json'), '{"private":true}')
    await npm(hostDir, 'install', '--ignore-scripts', `@deepseek-ai/dsh@${opt.dsh}`)
  }
  console.log(`DSH ${readJson(join(hostDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))?.version}，Node ${process.version}，${process.platform}，${list.length} 种组合`)
  // 目录先打成包，和用户从 npm 装到的一样；自家还没发的依赖也换成仓库里的
  const specs = { manifests: {} }
  const overrides = {}
  const packed = async (cwd, ...args) => JSON.parse((await npm(cwd, 'pack', ...args, '--json', '--pack-destination', work)).replace(/^[^]*?(?=^\[\s*\{)/m, '').replace(/\]\s*[^\]]*$/, ']'))[0]
  const pack = async dir => join(work, (await packed(dir)).filename)
  const own = async manifest => {
    for (const [name, version] of Object.entries(manifest?.dependencies ?? {})) {
      const dir = join(PACKAGES, name.split('/').at(-1))
      const m = readJson(join(dir, 'package.json'))
      if (overrides[name] || m?.name !== name || m.version !== version) continue
      overrides[name] = 'file:' + (await pack(dir)).replaceAll('\\', '/')
      await own(m)
    }
  }
  for (const id of used) {
    const { from } = ALL[id]
    if (existsSync(join(from, 'package.json'))) {
      specs.manifests[id] = readJson(join(from, 'package.json'))
      await own(specs.manifests[id])
      specs[id] = await pack(from)
    } else {
      // 新的 pnpm 遇上刚发的版本会改装上一版，所以查出版本号写明了装，和 docs/zh/plugins.md 说的一样
      const file = existsSync(from) && resolve(from)
      const { name, version } = specs.manifests[id] = await packed(work, file || from, '--dry-run')
      specs[id] = file || `${name}@${version}`
    }
  }
  await new Promise(r => model.listen(0, '127.0.0.1', r))
  const queue = [...list]
  await Promise.all(Array.from({ length: Number(opt.jobs) }, async () => { while (queue.length) results.push(await check(queue.shift(), specs, overrides)) }))
} finally {
  model.closeAllConnections()
  model.close()
  if (opt.report) writeFileSync(opt.report, JSON.stringify(results, null, 1) + '\n')
  if (opt.keep) console.log('临时目录留着：' + work)
  else rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
const bad = results.filter(r => !r.ok)
console.log(`${results.length} 种组合，${bad.length ? bad.length + ' 种有问题' : '都行'}`)
process.exitCode = results.length && !bad.length ? 0 : 1
