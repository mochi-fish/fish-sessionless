// 把一种装法装进一个全新的家，起、停、拍快照、说话。装法照 tools/combo-check.mjs：dsh plugin add，和用户一样。
import { spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HERE = import.meta.dirname
const PACKAGES = resolve(HERE, '..', '..', '..', 'packages')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }
const writeJson = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value, null, 1) + '\n') }
export const jsonl = (file) => existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } }) : []

function run (cmd, args, opts) {
  return new Promise((done, fail) => {
    const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { out += d })
    p.on('error', fail)
    p.on('close', (code) => code === 0 ? done(out) : fail(new Error(`${[basename(cmd), ...args].slice(0, 6).join(' ')} 失败：${out.slice(-1500)}`)))
  })
}
const npm = (cwd, ...args) => run('npm', [...args, '--no-audit', '--no-fund'], { cwd })

/** DSH 本体和打好的插件包，几种装法共用一份 */
export class Kit {
  constructor ({ work, dsh, from }) {
    Object.assign(this, { work, dsh, from, host: join(work, 'host'), path: process.env.PATH, packed: new Map(), overrides: {}, versions: {} })
    this.bin = join(this.host, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  }

  async ready () {
    mkdirSync(join(this.work, 'tgz'), { recursive: true })
    const have = () => readJson(join(this.host, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))?.version
    if (have() !== this.dsh) {
      mkdirSync(this.host, { recursive: true })
      writeFileSync(join(this.host, 'package.json'), '{"private":true}')
      const install = () => npm(this.host, 'install', '--ignore-scripts', `@deepseek-ai/dsh@${this.dsh}`)
      // 刚发版那阵子 npm 的几台机器对不齐，偶尔说找不到某个版本，再试一次就好
      await install().catch(() => sleep(10_000).then(install))
    }
    this.versions.dsh = have()
    // dsh plugin add 靠 pnpm
    if (!await run('pnpm', ['--version']).catch(() => false)) {
      const dir = join(this.work, 'pnpm')
      if (!existsSync(join(dir, 'node_modules', '.bin', 'pnpm'))) { writeJson(join(dir, 'package.json'), { private: true }); await npm(dir, 'install', '--ignore-scripts', 'pnpm@latest') }
      this.path = join(dir, 'node_modules', '.bin') + delimiter + this.path
    }
    // 她看得见的路径里不该有考卷的名字，所以拷一份出来用
    this.shim = join(this.work, 'shim')
    mkdirSync(this.shim, { recursive: true })
    for (const f of ['clock.mjs', 'probe.mjs']) cpSync(join(HERE, f), join(this.shim, f))
    // 有终端的那种装法问 date，也得是考试里的那一天
    const date = (await run('sh', ['-c', 'command -v date'], {})).trim()
    if (dirname(date) !== this.shim) { writeFileSync(join(this.shim, 'date'), `#!/bin/sh\nexec ${date} -d "@$(( $(${date} +%s) + $(cat "$HOST_CLOCK") / 1000 ))" "$@"\n`); chmodSync(join(this.shim, 'date'), 0o755) }
  }

  async pack (dir) {
    const m = readJson(join(dir, 'package.json'))
    // 要先编译的（压缩代理）拷一份去编译，原来的目录一个字不动
    if (typeof m.main === 'string' && !existsSync(join(dir, m.main)) && m.scripts?.build) {
      const copy = join(this.work, 'build-' + basename(m.name))
      rmSync(copy, { recursive: true, force: true })
      cpSync(dir, copy, { recursive: true, verbatimSymlinks: true, filter: (p) => !['.git', 'node_modules'].includes(basename(p)) || dirname(p) !== dir })
      if (!existsSync(join(dir, 'node_modules'))) throw new Error(`${m.name} 要先编译：在那个目录里先 npm ci`)
      cpSync(realpathSync(join(dir, 'node_modules')), join(copy, 'node_modules'), { recursive: true, verbatimSymlinks: true })
      await run('npm', ['run', 'build'], { cwd: copy })
      dir = copy
    }
    const out = await npm(dir, 'pack', '--json', '--pack-destination', join(this.work, 'tgz'))
    return join(this.work, 'tgz', JSON.parse(out.replace(/^[^]*?(?=^\[\s*\{)/m, '').replace(/\]\s*[^\]]*$/, ']'))[0].filename)
  }

  /** 自家还没发的依赖也用仓库里的 */
  async own (manifest) {
    for (const [name, version] of Object.entries(manifest?.dependencies ?? {})) {
      const dir = join(PACKAGES, basename(name))
      const m = readJson(join(dir, 'package.json'))
      if (this.overrides[name] || m?.name !== name || m.version !== version) continue
      this.overrides[name] = 'file:' + await this.pack(dir)
      await this.own(m)
    }
  }

  /** 短名、目录、压缩包或 npm 包 → dsh plugin add 认的写法 */
  async spec (id) {
    if (this.packed.has(id)) return this.packed.get(id)
    const from = this.from[id] ?? id
    let spec = from
    const dir = from.replace(/^link:/, '')
    if (existsSync(join(dir, 'package.json'))) {
      const m = readJson(join(dir, 'package.json'))
      this.versions[m.name] = m.version
      await this.own(m)
      spec = from.startsWith('link:') ? from : await this.pack(from)
    } else if (!existsSync(from)) {
      const [{ name, version }] = JSON.parse((await npm(this.work, 'pack', from, '--dry-run', '--json')).replace(/^[^]*?(?=^\[\s*\{)/m, '').replace(/\]\s*[^\]]*$/, ']'))
      spec = `${name}@${version}`
      this.versions[name] = version
    }
    this.packed.set(id, spec)
    return spec
  }
}

const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const PLAIN = 'plain-session'
export const TZ = 'Asia/Shanghai'

export class Home {
  /** 正开着的：半路被打断时，照着这个收摊 */
  static live = new Set()

  /** dir 放记录和快照，run 放她住的家。两处分开：她要是有读文件的工具，从家里往上翻，翻不到考卷和别的装法 */
  constructor ({ kit, id, set, dir, run, model, window: size }) {
    Object.assign(this, { kit, id, set, dir, run, model, size, home: join(run, 'home'), events: join(run, 'events.jsonl'), clock: join(run, 'clock'), log: join(dir, 'host.log') })
    this.dsh = join(this.home, '.dsh')
    this.profile = join(this.dsh, 'profiles', 'web')
    this.seat = join(this.home, 'workspace')
    this.fish = join(this.home, '.dsh-fish')
    // 只带这几样进去：她有终端的话，这台机器上的环境变量她都看得见，看见了就会发给模型
    const keep = (re) => Object.fromEntries(Object.entries(process.env).filter(([k]) => re.test(k)))
    this.env = { ...keep(/^(LANG|LC_\w+|TERM)$/), SHELL: '/bin/bash', HOME: this.home, TMPDIR: join(run, 'tmp'), PATH: kit.shim + delimiter + kit.path, TZ, DSH_TELEMETRY_DISABLED: '1' }
    // 装插件要连 npm，走代理的机器少不了这几样
    this.netEnv = { ...this.env, ...keep(/^(https?_proxy|no_proxy|all_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|npm_config_\w+)$/i), npm_config_store_dir: join(kit.work, 'store') }
  }

  installed () { return existsSync(join(this.profile, 'node_modules')) || (!this.set.plugins.length && existsSync(this.profile)) }

  async install () {
    rmSync(this.run, { recursive: true, force: true })
    for (const d of [this.seat, this.env.TMPDIR]) mkdirSync(d, { recursive: true })
    const dsh = (...args) => run(process.execPath, [this.kit.bin, 'plugin', '--profile', 'web', ...args], { cwd: this.home, env: this.netEnv })
    await dsh('list').catch(() => {}) // 先空装一次，好写自家依赖从哪来
    const specs = []
    for (const p of this.set.plugins) specs.push(await this.kit.spec(p))
    const ws = join(this.profile, 'pnpm-workspace.yaml')
    if (Object.keys(this.kit.overrides).length) writeFileSync(ws, readFileSync(ws, 'utf8') + '\noverrides: ' + JSON.stringify(this.kit.overrides) + '\n')
    for (const s of specs) await dsh('add', s)
    for (const [to, from] of Object.entries(this.set.copy ?? {})) cpSync(from, join(this.home, to), { recursive: true })
    if (this.set.plugins.includes('fish')) {
      // 出门逛 B 站要外网，逛到什么也不由人；关掉，别的都用缺省
      writeJson(join(this.fish, 'config.json'), { bili: { enabled: false }, browse: { enabled: false }, ...this.set.fish })
    }
    if (this.set.plugins.includes('ledger')) {
      // 照 docs/zh/plugin-migration.md 第一次建账。没有 QQ 号的主人，写一个别的渠道的号
      const file = join(this.home, '.config', 'fish', 'identity.json')
      writeJson(file, { schema: 2, owner: { displayName: '主人', ids: { telegram: ['10001'] } }, ledgerRoot: '~/.dsh-fish-ledger' })
      await dsh('exec', 'fish-ledger-init', file)
      mkdirSync(join(this.home, '.dsh-fish-ledger', 'proxy'), { recursive: true })
      writeFileSync(join(this.home, '.dsh-fish-ledger', 'proxy', 'enabled'), '')
      this.identity = file
    }
    if (this.set.trillion) writeJson(join(this.home, '.config', 'trillion-context', 'trillion-context.json'), this.set.trillion)
  }

  /**
   * DSH 自己从哪儿开始压：窗口用到九成，而且至少空出 32768。这个数是照一百万的窗口定的，放到 64000 里，用到一半就压了；
   * 压缩代理那边按比例算，到四成多不满七成才开始催。不改的话，几种装法窗口一样大，能留的原话却差三分之一，比的就不是记性。
   * 所以把空出来的改成让两边从同一个地方开始：压缩代理是（窗口 − 回答最多写多少）的 75%。
   * 预设里的插件改不到单独一行，只能照抄整份、改掉这一处。压缩代理装着时这一行它自己会关掉。
   */
  preset (max) {
    const { parse } = createRequire(this.kit.bin)('yaml')
    const file = join(this.kit.host, 'node_modules', '@deepseek-ai', 'dsh-web-app', 'presets', 'standard.patch.yml')
    const { id, config } = parse(readFileSync(file, 'utf8'), { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (source) => ({ __jsExpr: source }) }] })[0].insert[0]
    const find = (rows) => rows.find((x) => x.id === 'compaction-basic') ?? rows.filter((x) => x.group).map((x) => find(x.config)).find(Boolean)
    const headroomTokens = this.size - Math.floor((this.size - max) * 0.75)
    const row = find(config.plugins)
    if (!row) throw new Error('这一版 DSH 的预设里找不到 compaction-basic，压缩从哪儿开始改不了')
    Object.assign(row, { config: { headroomTokens, minSummaryTokens: Math.floor(headroomTokens / 2) } })
    return { id, config }
  }

  /** 每次起之前重写：模型口子的端口会变。llm-deepseek 就是 DSH 自带的官方那条线，只把地址换成本机 */
  configure (gateway) {
    const identity = join(this.home, '.config', 'fish', 'identity.json')
    const both = existsSync(identity) ? ['fish-bridge', 'fish-ledger'].filter((id) => this.set.plugins.includes(id.slice(5))).map((id) => ({ id, config: { identityFile: identity } })) : []
    const { api, name } = this.model
    const entry = { id: name, name, contextWindow: this.size, maxTokens: Math.min(8192, Math.floor(this.size / 8)) }
    const provider = api === 'deepseek' ? 'deepseek-official' : 'relay'
    writeFileSync(join(this.profile, 'cordis.patch.yml'), JSON.stringify([
      { insert: [{ id: 'host-probe', name: pathToFileURL(join(this.kit.shim, 'probe.mjs')).href }] },
      ...both,
      this.preset(entry.maxTokens),
      api === 'deepseek'
        ? { id: 'llm-deepseek', config: { baseURL: `${gateway}/anthropic`, apiKeyEnv: 'HOST_TAG', models: [{ ...entry, ...(name === 'deepseek-flash' ? { systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' } : {}) }] } }
        : { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { relay: { api, baseURL: `${gateway}/v1`, apiKeyEnv: 'HOST_TAG', models: [{ ...entry, reasoningEfforts: false }] } } } },
      { id: 'agent-default-model', config: { provider, model: name } },
      ...this.set.patch ?? [],
    ], null, 1))
  }

  /** 写好再换上去：直接改的话，那边会读到写了一半的 */
  setClock (ms) { writeFileSync(this.clock + '.new', String(ms - Date.now())); renameSync(this.clock + '.new', this.clock) }
  now () { return Date.now() + Number(readFileSync(this.clock, 'utf8')) }
  /** 同一天里只往前拨：上一轮说得太久、过了下一句的时刻，就接着现在说 */
  setClockOn (ms) { this.setClock(Math.max(ms, this.now())) }
  read () { return jsonl(this.events) }

  async until (what, fn, ms = 60_000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const v = await fn()
      if (v) return v
      if (this.host && this.host.exitCode !== null) throw new Error(`等「${what}」时 DSH 自己退出了，退出码 ${this.host.exitCode}\n${this.tail()}`)
    }
    throw new Error(`等「${what}」超时\n${this.tail()}`)
  }

  tail () { return existsSync(this.log) ? readFileSync(this.log, 'utf8').replace(/\u001b\[[0-9;]*m/g, '').replace(/token=\S+/g, 'token=…').slice(-2500) : '' }

  /** tag 当成密钥交给 DSH，模型口子靠它分清是哪种装法、第几天；真的密钥 DSH 见不到 */
  async boot (gateway, tag) {
    this.configure(gateway)
    Home.live.add(this)
    rmSync(this.events + '.port', { force: true })
    const from = existsSync(this.log) ? readFileSync(this.log).length : 0
    const fd = openSync(this.log, 'a')
    this.host = spawn(process.execPath, [this.kit.bin, '--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', '0'], {
      cwd: this.home, stdio: ['ignore', fd, fd],
      env: { ...this.env, HOST_TAG: tag, HOST_EVENTS: this.events, HOST_CLOCK: this.clock, NODE_OPTIONS: `--import=${pathToFileURL(join(this.kit.shim, 'clock.mjs')).href}` },
    })
    const url = await this.until('网页起来', () => /http:\/\/\S+\?token=\S+/.exec(readFileSync(this.log).subarray(from).toString())?.[0])
    const r = await fetch(url, { redirect: 'manual' })
    this.cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
    this.origin = new URL(url).origin
    this.port = await this.until('探针', () => existsSync(this.events + '.port') && readFileSync(this.events + '.port', 'utf8'))
    // 等每个插件的状态不再变，并且都在跑
    let last = ''
    let same = 0
    const rows = await this.until('插件装完', async () => {
      const now = await (await fetch(`http://127.0.0.1:${this.port}/rows`)).text()
      same = now === last ? same + 1 : 0
      last = now
      return same >= 10 && JSON.parse(now)
    })
    // DSH 自己的不管，别人家的都得在跑：2 是在跑
    this.stuck = rows.filter((x) => !/^(@deepseek-ai\/|cordis:)/.test(x.name ?? '') && x.state !== 2)
    if (this.set.who === 'fish') await this.until('她的接口能用', async () => (await this.get('/dsh-fish/whoami')).status === 200)
    else {
      if (!existsSync(join(this.run, 'opened'))) { await this.ask('/open', { dir: this.seat, sid: PLAIN }); writeFileSync(join(this.run, 'opened'), '') }
    }
  }

  get (path, body) {
    return fetch(this.origin + path, { signal: AbortSignal.timeout(300_000), headers: { cookie: this.cookie, ...(body && { 'content-type': 'application/json', 'x-fish-webui': '1' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
  }

  async ask (path, body) {
    const r = await (await fetch(`http://127.0.0.1:${this.port}${path}`, { method: 'POST', body: JSON.stringify(body) })).json()
    if (!r.ok) throw new Error(r.error)
  }

  /** 说一句，等她整轮说完。回 { said, tools, ms, end }，said 是她这一轮说的几条。压缩代理赶上要折时，一轮里会连着问十几次，所以等得久 */
  async say (text, wait = 1_200_000) {
    const seen = this.read().length
    const t0 = Date.now()
    // 主人在网页里打字也是走这条：往会话里递一句。她聊久了会换会话，每次现看是哪个
    const room = () => readJson(join(this.fish, 'home.json'))
    const sid = this.set.who === 'fish' ? await this.until('她的会话', () => room()?.sessionId) : PLAIN
    await this.ask('/say', { sid, text })
    const probe = text.slice(0, 40)
    let mine = []
    let upto = seen
    await this.until('这一轮说完', () => {
      const all = this.read().slice(seen)
      const i = all.findIndex((e) => e.type === 'user/message' && e.text.includes(probe))
      if (i < 0) return false
      const { sid } = all[i]
      const start = all.slice(0, i).findLastIndex((e) => e.sid === sid && e.type === 'turn/start')
      const end = all.findIndex((e, k) => k > i && e.sid === sid && e.type === 'turn/end')
      if (end < 0) return false
      mine = all.slice(Math.max(start, 0), end + 1).filter((e) => e.sid === sid)
      upto = seen + end + 1
      return true
    }, wait)
    // 聊满了她会换一间。真人隔几分钟才说下一句，那时早换好了；抢在当口说，话落进旧的那间，她就跟着搬回去了
    const full = this.set.who === 'fish' && (room()?.roomTurns ?? 0) + 1 >= (this.set.fish?.chat?.rotateAfter ?? 120)
    for (let i = 0; full && i < 50 && room()?.sessionId === sid; i++) await sleep(100)
    const said = mine.filter((e) => e.type === 'assistant/message')
    return { said, sid: mine[0]?.sid, upto, tools: said.flatMap((e) => (e.calls ?? []).map((c) => c.name)), ms: Date.now() - t0, end: mine.at(-1) }
  }

  /** 那一轮之后，同一间会话里她又自己接着说的：派出去的帮手回来了，就会再有一轮 */
  later ({ sid, upto }) { return this.read().slice(upto).filter((e) => e.sid === sid && e.type === 'assistant/message') }

  /**
   * 晚上：她每天在 20:00–23:00 里抽一个时刻自己醒一次，写日记、做梦都在那一轮。
   * 走的是真的那条路，不替她按「叫醒」：晚上再开一次电脑，等她抽好时刻，把钟拨到那之后，等她醒。
   */
  async night (gateway, tag, ms) {
    await this.stop()
    this.setClock(ms)
    await this.boot(gateway.url, tag)
    const day = new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
    const life = () => jsonl(join(this.fish, 'events.jsonl'))
    const before = life().length
    const pages = () => { const d = join(this.fish, 'diary'); return existsSync(d) ? readdirSync(d).map((f) => readFileSync(join(d, f), 'utf8').length).reduce((a, b) => a + b, 0) : 0 }
    const wrote = pages()
    const drawn = await this.until('抽好今晚几点醒', () => life().findLast((e) => e.type === 'meta' && e.text?.startsWith(`sched:${day} `)), 90_000)
    this.setClock(Date.parse(drawn.text.split(' ')[1]) + 15_000)
    const seen = this.read().length
    const woke = await this.until('她自己醒来说完', () => {
      if (gateway.stopped ?? gateway.wrong.get(tag)) return 'stopped'
      const now = this.read().slice(seen)
      const i = now.findIndex((e) => e.type === 'turn/start')
      return i >= 0 && now.find((e, k) => k > i && e.type === 'turn/end')
    }, 900_000)
    await sleep(2000)
    await this.stop()
    return { reason: woke.reason ?? woke, detail: woke.detail, diary: pages() > wrote, dream: life().slice(before).some((e) => e.type === 'dream') }
  }

  /** 这个家里还活着的进程：环境里都带着这个家的钟。压缩代理、她开的后台命令、上次被硬杀留下的，都认得出来，别人的不会认错 */
  strays () {
    const mark = 'HOST_CLOCK=' + this.clock
    return readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { return readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(mark) } catch { return false } }).map(Number)
  }

  async stop () {
    const pids = this.strays()
    for (const pid of pids) try { process.kill(pid) } catch { /* 已经退了 */ }
    for (let i = 0; i < 100 && pids.some(alive); i++) await sleep(100)
    for (const pid of this.strays()) try { process.kill(pid, 'SIGKILL') } catch { /* 同上 */ }
    this.host = undefined
    Home.live.delete(this)
  }

  /** 快照不带 node_modules：装好以后不变，又大。家总在同一个路径上，里面记的绝对路径才对得上 */
  save (name) {
    const to = join(this.dir, 'snap', name)
    rmSync(to, { recursive: true, force: true })
    cpSync(this.home, join(to, 'home'), { recursive: true, verbatimSymlinks: true, filter: (p) => basename(p) !== 'node_modules' })
    for (const f of ['events.jsonl', 'opened']) if (existsSync(join(this.run, f))) cpSync(join(this.run, f), join(to, f))
  }

  drop (name) { rmSync(join(this.dir, 'snap', name), { recursive: true, force: true }) }

  restore (name) {
    const from = join(this.dir, 'snap', name)
    const clear = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.name === 'node_modules') continue
      if (e.isDirectory() && this.profile.startsWith(p) || p === this.profile) clear(p)
      else rmSync(p, { recursive: true, force: true })
    } }
    clear(this.home)
    cpSync(join(from, 'home'), this.home, { recursive: true, verbatimSymlinks: true, force: true })
    for (const f of ['events.jsonl', 'opened']) { rmSync(join(this.run, f), { force: true }); if (existsSync(join(from, f))) cpSync(join(from, f), join(this.run, f)) }
  }
}
