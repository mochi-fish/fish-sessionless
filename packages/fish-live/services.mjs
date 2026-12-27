import { execFile, spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { basename, join } from 'node:path'
import { isDeepStrictEqual, promisify } from 'node:util'

// 开播要用到的别的程序：语音隧道、语音服务、OBS、弹幕姬、游戏。
// keep 的那些 DSH 一开就启动，断了重开；别的只在主人点的时候开一次。
// 只用 Node 自带的东西，不碰 DSH 的接口，所以换 DSH 版本不用跟着改。
//
// 程序和 DSH 脱开：DSH 重启、插件换版时它们照常开着，正在念的不会断。
// 新的一份插件先看端口、再看留下的记录，已经开着就接着看护，不再开一个。

const run = promisify(execFile)
const EVERY = 3000
const WIN = process.platform === 'win32'

/** 进程是什么时候起的。号码会被别的程序重新用上，停之前要连这个一起对。 */
async function birth(pid) {
  try {
    const { stdout } = WIN
      ? await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`], { windowsHide: true, timeout: 20_000 })
      : await run('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C' } })
    return stdout.trim() || undefined
  } catch { /* 已经没了，或者查不了 */ }
}
function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch (err) { return err.code === 'EPERM' }
}

/** 正在跑的程序名，小写 */
async function running() {
  const maxBuffer = 1 << 24
  const names = WIN
    ? (await run('tasklist.exe', ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer, timeout: 20_000 })).stdout.split(/\r?\n/).map(l => l.split('"')[1] ?? '')
    // comm 程序自己改得了，Linux 上 Node 24 就写成 MainThread，所以启动命令的第一段也算
    : [...(await run('ps', ['-axo', 'comm='], { maxBuffer })).stdout.split('\n').map(l => l.trim()),
        ...(await run('ps', ['-axo', 'args='], { maxBuffer })).stdout.split('\n').map(l => l.trim().split(/\s/)[0])]
  return new Set(names.map(n => basename(n).toLowerCase()))
}

const listening = port => new Promise(done => {
  const socket = connect({ host: '127.0.0.1', port })
  const end = up => { socket.destroy(); done(up) }
  socket.setTimeout(2000, () => end(false))
  socket.on('connect', () => end(true)).on('error', () => end(false))
})

/** 有人答话就算开着，答什么都行。迟迟不答是忙或者卡住，不当成没开，免得重开正在用的。 */
async function answering(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    await res.body?.cancel()
    return true
  } catch (err) { return err.name === 'TimeoutError' ? undefined : false }
}

function childEnv() {
  const env = { ...process.env }
  // 桌面版拿 Electron 当 Node 用，这两个传下去会改变别的程序
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  return env
}

const words = v => Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string' && x !== '')

/** 把配置里的一条看仔细。写错了当场说哪里错，不等到开播。 */
function parse(raw, ids) {
  const id = raw?.id
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) throw new Error('services 的 id 只能用小写字母、数字和横线。')
  const bad = why => { throw new Error(`services 里的 ${id}：${why}`) }
  if (ids.has(id)) bad('id 重复了。')
  if (!words(raw.command)) bad('command 要写成一串：程序的路径，后面是参数。')
  if (raw.stop !== undefined && !words(raw.stop)) bad('stop 的写法和 command 一样。')
  if (raw.needs !== undefined && !ids.has(raw.needs)) bad('needs 要写排在它前面的一条的 id。')
  const [, kind, value] = /^(tcp|process):(.+)$/.exec(raw.check) ?? [, /^https?:\/\//.test(raw.check) ? 'http' : undefined, raw.check]
  if (!kind || (kind === 'tcp' && !(Number(value) > 0 && Number(value) < 65536))) bad('check 要写 tcp:端口、http 网址或 process:程序名。')
  ids.add(id)
  return {
    id, kind, value, name: String(raw.name ?? id), command: raw.command, cwd: raw.cwd, stopWith: raw.stop, needs: raw.needs,
    keep: raw.keep === true, startMs: raw.startMs ?? 20_000,
    want: raw.keep === true, up: undefined, misses: 0, tries: 0, nextAt: 0, lookAt: 0,
  }
}

export function createServices(list, directory, { every = EVERY, now = Date.now, retryMs = 5000 } = {}) {
  let items = []
  let error
  try {
    const ids = new Set()
    if (list !== undefined && !Array.isArray(list)) throw new Error('services 要写成一个列表。')
    items = (list ?? []).map(raw => parse(raw, ids))
  } catch (err) { error = err.message } // 写错了只是不看护，不耽误直播

  let closed = false
  let looked = 0 // 上次有人看控制台
  let names, namesAt = -Infinity
  const fileOf = (it, ext) => join(directory, it.id + ext)
  const save = it => writeFileSync(fileOf(it, '.json'), JSON.stringify({ pid: it.pid, birth: it.birth, at: it.at, command: it.command }), { mode: 0o600 })
  const forget = it => { it.pid = it.birth = it.at = undefined; rmSync(fileOf(it, '.json'), { force: true }) }

  /** 上一份插件留下的：还是那个进程才接过来 */
  async function adopt(it) {
    const read = () => { try { return JSON.parse(readFileSync(fileOf(it, '.json'), 'utf8')) } catch { /* 没有 */ } }
    let old = read()
    // 刚开就重载：上一份还在查启动时间，等它补上
    for (let i = 0; i < 100 && !old?.birth && alive(old?.pid); i++) { await new Promise(r => setTimeout(r, 100)); old = read() }
    if (!old) return
    const changed = old.command && !isDeepStrictEqual(old.command, it.command)
    if (!changed && now() - old.at < it.startMs) it.at = old.at // 正开到一半，接着等
    if (!old.birth || !alive(old.pid) || await birth(old.pid) !== old.birth) return
    it.pid = old.pid
    it.birth = old.birth
    // 配置改了，比如语音换了机器：旧的那条还占着端口，换掉它
    if (it.keep && changed) await kill(it)
  }

  function failed(it, why) {
    it.error = why
    it.nextAt = now() + Math.min(retryMs * 2 ** it.tries++, 300_000)
    if (!it.keep) it.want = false
    forget(it)
  }

  function open(it) {
    const log = fileOf(it, '.log')
    let child, fd
    it.at = now()
    it.pid = it.birth = undefined
    try {
      fd = openSync(log, 'w', 0o600)
      // keep 的是后台程序，别弹黑窗口；OBS 这类要看得见
      child = spawn(it.command[0], it.command.slice(1), { cwd: it.cwd, env: childEnv(), detached: true, windowsHide: it.keep, stdio: ['ignore', 'ignore', fd] })
    } catch (err) {
      return failed(it, `没能启动：${err.code === 'EINVAL' ? '要直接写 .exe，不能写 .cmd 或 .bat。' : err.message}`)
    } finally { if (fd !== undefined) closeSync(fd) }
    const { pid } = child
    child.on('error', err => { if (it.at !== undefined) failed(it, err.code === 'ENOENT' ? '找不到程序：' + it.command[0] : '没能启动：' + err.code) })
    if (!pid) return
    it.pid = pid
    save(it)
    // 重载以后也要补上，新的一份等着它
    birth(pid).then(b => { if (it.pid === pid) { it.birth = b; save(it) } }).catch(() => {})
    child.on('exit', code => {
      if (it.pid !== pid) return
      it.pid = it.birth = undefined
      // 退出码 0：它只管把别的东西叫起来，接着等端口
      if (code === 0) return save(it)
      let tail = ''
      try { tail = readFileSync(log, 'utf8').trim().split(/\r?\n/).at(-1).slice(0, 200) } catch { /* 没写日志 */ }
      failed(it, '退出了' + (tail && '：' + tail))
    })
    child.unref()
  }

  /** 停掉自己开的那个。对不上就不动。 */
  async function kill(it) {
    const { pid } = it
    if (!pid || !it.birth || await birth(pid) !== it.birth) return false
    try { process.kill(pid) } catch { return false }
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise(r => setTimeout(r, 100))
    if (it.pid === pid) forget(it)
    return true
  }

  async function probe(it) {
    if (it.kind === 'tcp') return listening(Number(it.value))
    if (it.kind === 'http') return answering(it.value)
    if (now() - namesAt >= every) { names = await running(); namesAt = now() }
    return names.has(it.value.toLowerCase())
  }

  async function step(it) {
    // 没人看、也不用管的，不去查，省点 CPU
    if (!it.want && now() - looked > 10_000) return
    const before = items.find(x => x.id === it.needs)
    it.waiting = before !== undefined && before.up !== true
    if (it.waiting) { it.up = undefined; return }
    if (now() < it.lookAt) return
    let up
    try { up = await probe(it) } catch { return }
    if (closed) return
    it.lookAt = it.kind === 'http' && up !== false ? now() + 5 * every : 0
    it.slow = up === undefined
    if (it.slow) return
    if (up) {
      it.up = true
      it.misses = it.tries = 0
      it.error = undefined
      it.at = undefined
      if (!it.keep) it.want = false
      return
    }
    if (it.up && ++it.misses < 2) return
    it.up = false
    if (!it.want || now() < it.nextAt) return
    if (it.at !== undefined && now() - it.at < it.startMs) return // 正在开
    if (alive(it.pid)) {
      if (!it.keep) return failed(it, '开了，但还没看到它准备好。')
      // 进程还在，端口没了：只有确认是自己开的才换掉
      if (!await kill(it)) return failed(it, '它还在，但不通，也认不出是不是这里开的，没动它。')
    } else if (it.at !== undefined) return failed(it, '开了，但还没看到它准备好。')
    if (!closed && it.want) open(it)
  }

  let busy = false
  async function tick() {
    if (busy || closed) return
    busy = true
    try { for (const it of items) { await step(it); if (closed) return } } finally { busy = false }
  }

  let timer
  if (items.length) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    Promise.all(items.map(adopt)).then(() => {
      if (closed) return
      timer = setInterval(() => tick().catch(() => {}), every)
      return tick()
    }).catch(() => {})
  }

  const find = id => {
    const it = items.find(x => x.id === id)
    if (!it) throw new Error('没有这一项。')
    return it
  }
  function start(it) {
    if (it.up || it.want) return
    it.want = true
    it.tries = it.nextAt = it.lookAt = 0
    it.error = undefined
    const before = items.find(x => x.id === it.needs)
    if (before) start(before)
  }

  return {
    start(id) { start(find(id)) },
    startAll() { items.forEach(start) },
    async stop(id) {
      const it = find(id)
      if (!it.keep) throw new Error('这个请在它自己的窗口里关，免得丢东西。')
      it.want = false
      if (it.stopWith) {
        try { await run(it.stopWith[0], it.stopWith.slice(1), { windowsHide: true, timeout: 30_000, env: childEnv() }) } catch { throw new Error('没停成，它可能还开着。') }
        forget(it)
      } else if (!await kill(it)) throw new Error('不是这里开的，没动它。之后它断了，这里也不会重开。')
      it.lookAt = 0
    },
    state() {
      looked = now()
      return {
        error,
        items: items.map(it => ({
          id: it.id, name: it.name, keep: it.keep, error: it.error, needs: items.find(x => x.id === it.needs)?.name,
          status: it.slow ? 'slow' : it.up ? 'up' : it.want ? it.waiting ? 'waiting' : now() < it.nextAt ? 'retry' : 'starting' : it.waiting ? 'waiting' : it.up === false ? 'down' : 'checking',
        })),
      }
    },
    /** 只是不再看护。程序照常开着，下一份插件接着管。 */
    close() { closed = true; clearInterval(timer) },
  }
}

/** 用系统的浏览器打开一个网页 */
export function browse(url) {
  const [exe, ...args] = WIN ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url]
  return new Promise((done, no) => {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', env: childEnv() })
    child.on('spawn', done).on('error', () => no(new Error('打不开浏览器。')))
    child.unref()
  })
}
