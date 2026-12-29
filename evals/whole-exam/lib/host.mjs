// 把一种装法装进一个全新的家，起、停、拍快照、说话。装法照 tools/combo-check.mjs：dsh plugin add，和用户一样。
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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
/** 压缩代理是单独的进程，只认这个家里它自己登记的 */
function proxies (dir, found = []) {
  for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    const p = join(dir, e.name)
    if (e.isDirectory()) proxies(p, found)
    else { const pid = readJson(p)?.pid; if (Number.isInteger(pid) && pid > 1) found.push(pid) }
  }
  return found
}
const PLAIN = 'exam-plain-session'
export const TZ = 'Asia/Shanghai'

export class Home {
  /** 正开着的：半路被打断时，照着这个收摊 */
  static live = new Set()

  constructor ({ kit, id, set, dir, model, window: size }) {
    Object.assign(this, { kit, id, set, dir, model, size, home: join(dir, 'home'), events: join(dir, 'events.jsonl'), clock: join(dir, 'clock'), log: join(dir, 'host.log') })
    this.dsh = join(this.home, '.dsh')
    this.profile = join(this.dsh, 'profiles', 'web')
    this.seat = join(this.home, 'workspace')
    this.fish = join(this.home, '.dsh-fish')
    // 本机的凭据和 DSH 设置一样都不带进去；NODE_EXTRA_CA_CERTS 留着，npm 走代理的机器要它
    this.env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|CREDENTIAL|PASSWORD|^(DSH|FISH|BILI|ACP|TRILLION|XDG|NODE|DEEPSEEK|EXAM)_/i.test(k) || k === 'NODE_EXTRA_CA_CERTS')),
      HOME: this.home, PATH: kit.path, TZ, DSH_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', npm_config_store_dir: join(kit.work, 'store'),
    }
  }

  async install () {
    for (const d of [this.home, this.seat]) mkdirSync(d, { recursive: true })
    const dsh = (...args) => run(process.execPath, [this.kit.bin, 'plugin', '--profile', 'web', ...args], { cwd: this.home, env: this.env })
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

  /** 每次起之前重写：模型口子的端口会变。llm-deepseek 就是 DSH 自带的官方那条线，只把地址换成本机 */
  configure (gateway) {
    const identity = join(this.home, '.config', 'fish', 'identity.json')
    const both = existsSync(identity) ? ['fish-bridge', 'fish-ledger'].filter((id) => this.set.plugins.includes(id.slice(5))).map((id) => ({ id, config: { identityFile: identity } })) : []
    const { api, name } = this.model
    const entry = { id: name, name, contextWindow: this.size, maxTokens: Math.min(8192, Math.floor(this.size / 8)) }
    const provider = api === 'deepseek' ? 'deepseek-official' : 'exam'
    writeFileSync(join(this.profile, 'cordis.patch.yml'), JSON.stringify([
      { insert: [{ id: 'exam-probe', name: pathToFileURL(join(HERE, 'probe.mjs')).href }] },
      ...both,
      api === 'deepseek'
        ? { id: 'llm-deepseek', config: { baseURL: `${gateway}/anthropic`, apiKeyEnv: 'EXAM_TAG', models: [{ ...entry, ...(name === 'deepseek-flash' ? { systemPromptUpdate: 'in-history', toolUpdate: 'addition-only' } : {}) }] } }
        : { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: { exam: { api, baseURL: `${gateway}/v1`, apiKeyEnv: 'EXAM_TAG', models: [{ ...entry, reasoningEfforts: false }] } } } },
      { id: 'agent-default-model', config: { provider, model: name } },
      ...this.set.patch ?? [],
    ], null, 1))
  }

  /** 写好再换上去：直接改的话，那边会读到写了一半的 */
  setClock (ms) { writeFileSync(this.clock + '.new', String(ms - Date.now())); renameSync(this.clock + '.new', this.clock) }
  now () { return Date.now() + Number(readFileSync(this.clock, 'utf8')) }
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
      env: { ...this.env, EXAM_TAG: tag, EXAM_EVENTS: this.events, EXAM_CLOCK: this.clock, NODE_OPTIONS: `--import=${pathToFileURL(join(HERE, 'clock.mjs')).href}` },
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
    this.stuck = rows.filter((x) => /fish|trillion|memtle|exam/.test(x.name) && x.state !== 2)
    if (this.set.who === 'fish') await this.until('她的接口能用', async () => (await this.get('/dsh-fish/whoami')).status === 200)
    else {
      if (!existsSync(join(this.dir, 'opened'))) { await this.ask('/open', { dir: this.seat, sid: PLAIN }); writeFileSync(join(this.dir, 'opened'), '') }
    }
  }

  get (path, body) {
    return fetch(this.origin + path, { signal: AbortSignal.timeout(300_000), headers: { cookie: this.cookie, ...(body && { 'content-type': 'application/json', 'x-fish-webui': '1' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
  }

  async ask (path, body) {
    const r = await (await fetch(`http://127.0.0.1:${this.port}${path}`, { method: 'POST', body: JSON.stringify(body) })).json()
    if (!r.ok) throw new Error(r.error)
  }

  /** 说一句，等她整轮说完。回 { text, tools, events, ms }。压缩代理赶上要折时，一轮里会连着问十几次，所以等得久 */
  async say (text, wait = 1_200_000) {
    const seen = this.read().length
    const t0 = Date.now()
    // 主人在网页里打字也是走这条：往会话里递一句。她聊久了会换会话，每次现看是哪个
    const room = () => readJson(join(this.fish, 'home.json'))
    const sid = this.set.who === 'fish' ? await this.until('她的会话', () => room()?.sessionId) : PLAIN
    await this.ask('/say', { sid, text })
    const probe = text.slice(0, 40)
    let mine = []
    await this.until('这一轮说完', () => {
      const all = this.read().slice(seen)
      const i = all.findIndex((e) => e.type === 'user/message' && e.text.includes(probe))
      if (i < 0) return false
      const { sid } = all[i]
      const start = all.slice(0, i).findLastIndex((e) => e.sid === sid && e.type === 'turn/start')
      const end = all.findIndex((e, k) => k > i && e.sid === sid && e.type === 'turn/end')
      if (end < 0) return false
      mine = all.slice(Math.max(start, 0), end + 1).filter((e) => e.sid === sid)
      return true
    }, wait)
    // 聊满了她会换一间。真人隔几分钟才说下一句，那时早换好了；抢在当口说，话落进旧的那间，她就跟着搬回去了
    const full = this.set.who === 'fish' && (room()?.roomTurns ?? 0) + 1 >= (this.set.fish?.chat?.rotateAfter ?? 120)
    for (let i = 0; full && i < 50 && room()?.sessionId === sid; i++) await sleep(100)
    const said = mine.filter((e) => e.type === 'assistant/message')
    return { text: said.map((e) => e.text).filter(Boolean).join('\n'), last: said.at(-1)?.text ?? '', tools: said.flatMap((e) => (e.calls ?? []).map((c) => c.name)), events: mine, ms: Date.now() - t0, end: mine.at(-1) }
  }

  /**
   * 晚上：她每天在 20:00–23:00 里抽一个时刻自己醒一次，写日记、做梦都在那一轮。
   * 走的是真的那条路，不替她按「叫醒」：晚上再开一次电脑，等她抽好时刻，把钟拨到那之后，等她醒。
   */
  async night (gateway, tag, ms) {
    await this.stop()
    this.setClock(ms)
    gateway.begin(tag)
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
      if (gateway.stopped) return 'stopped'
      const now = this.read().slice(seen)
      const i = now.findIndex((e) => e.type === 'turn/start')
      return i >= 0 && now.find((e, k) => k > i && e.type === 'turn/end')
    }, 600_000).catch((err) => ({ reason: String(err.message).split('\n')[0] }))
    await sleep(2000)
    await this.stop()
    return { reason: woke.reason ?? woke, diary: pages() > wrote, dream: life().slice(before).some((e) => e.type === 'dream') }
  }

  async stop () {
    const pids = [...this.host && this.host.exitCode === null ? [this.host.pid] : [], ...proxies(join(this.home, '.local', 'state', 'trillion-context', 'instances'))].filter(alive)
    for (const pid of pids) try { process.kill(pid) } catch { /* 已经退了 */ }
    for (let i = 0; i < 100 && pids.some(alive); i++) await sleep(100)
    for (const pid of pids.filter(alive)) try { process.kill(pid, 'SIGKILL') } catch { /* 同上 */ }
    this.host = undefined
    Home.live.delete(this)
  }

  /** 快照不带 node_modules：装好以后不变，又大。家总在同一个路径上，里面记的绝对路径才对得上 */
  save (name) {
    const to = join(this.dir, 'snap', name)
    rmSync(to, { recursive: true, force: true })
    cpSync(this.home, to, { recursive: true, verbatimSymlinks: true, filter: (p) => basename(p) !== 'node_modules' })
    for (const f of ['events.jsonl', 'opened']) if (existsSync(join(this.dir, f))) cpSync(join(this.dir, f), join(to, '.exam-' + f))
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
    cpSync(from, this.home, { recursive: true, verbatimSymlinks: true, force: true })
    for (const f of ['events.jsonl', 'opened']) if (existsSync(join(from, '.exam-' + f))) cpSync(join(from, '.exam-' + f), join(this.dir, f))
  }
}
