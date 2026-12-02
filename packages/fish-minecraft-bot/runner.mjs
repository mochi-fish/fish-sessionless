/**
 * 跑她写的那段程序。
 *
 * 程序是一个 async 函数体：可以 await，return 的值会带回去。vm 里只给 bot、几样工具和 act.*，
 * 不给 require / process / setTimeout。vm 不是安全边界——真正的围栏是机器人进程启动时的
 * Node 权限模式（只读自己的代码和依赖、只写日志、不能起进程）和精简过的环境变量。这里只管：
 *   - 出错能指到她的第几行；
 *   - 跑太久或被 stop 时停得下来：之后再碰 bot、act、wait 都会直接抛「程序已停下」，
 *     她在程序里挂的 bot 事件监听一律摘掉；
 *   - 日志、返回值有长度上限。
 */
import vm from 'node:vm'

const MAX_LOGS = 80
const MAX_LOG_CHARS = 300
const MAX_VALUE_CHARS = 3000
const LISTEN = new Set(['on', 'once', 'addListener', 'prependListener', 'prependOnceListener'])

/** 返回值转成能放进 JSON 的样子：Vec3 写成「x y z」，Map/Set 展开，循环引用剪掉 */
export function plain (value) {
  const seen = new WeakSet()
  const walk = (v, depth) => {
    if (v === null || v === undefined) return v ?? null
    if (typeof v === 'bigint') return String(v)
    if (typeof v === 'function') return `[函数 ${v.name || '匿名'}]`
    if (typeof v !== 'object') return v
    if (seen.has(v)) return '[循环]'
    if (depth > 5) return '[太深]'
    seen.add(v)
    if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number' && Object.keys(v).length <= 4) {
      return `${+v.x.toFixed(1)} ${+v.y.toFixed(1)} ${+v.z.toFixed(1)}`
    }
    if (v instanceof Error) return `${v.name}: ${v.message}`
    if (v instanceof Map) return Object.fromEntries([...v].slice(0, 50).map(([k, x]) => [String(k), walk(x, depth + 1)]))
    if (v instanceof Set || Array.isArray(v)) return [...v].slice(0, 100).map((x) => walk(x, depth + 1))
    const out = {}
    for (const k of Object.keys(v).slice(0, 50)) out[k] = walk(v[k], depth + 1)
    return out
  }
  return walk(value, 0)
}

const fmt = (a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(plain(a)) } catch { return String(a) } })())

/** 报错里她的第几行（程序文件叫 program.js，第 1 行就是她写的第 1 行） */
export function errorInfo (err) {
  const stack = String(err?.stack ?? '')
  const m = stack.match(/program\.js:(\d+)(?::(\d+))?/)
  return { message: String(err?.message ?? err).slice(0, 500), ...(m ? { line: Number(m[1]) } : {}) }
}

/**
 * @param {object} o
 * @param {string} o.code       async 函数体
 * @param {object} o.globals    给程序用的东西；其中 bot 会被包一层
 * @param {number} o.timeoutMs  最长跑多久
 * @param {() => void} [o.onStop]  停下时顺手做的事（停寻路、停挖）
 * @returns {{ promise: Promise<object>, stop: () => void }}
 */
export function runProgram ({ code, globals = {}, timeoutMs = 120_000, onStop }) {
  const logs = []
  const started = Date.now()
  const controller = new AbortController()
  let why = ''
  const stopped = () => controller.signal.aborted
  const halt = (reason) => {
    if (stopped()) return
    why = reason
    controller.abort()
    try { onStop?.() } catch { /* 停的时候出错不要紧 */ }
  }
  const stoppedError = () => new Error(why === 'timeout' ? '程序超时，已停下' : '程序已停下')
  const listeners = []
  const real = new WeakMap() // 包过的 bot → 原来的 bot
  const guard = (target) => {
    const p = new Proxy(target, {
      get (t, p, r) {
        if (stopped()) throw stoppedError()
        const v = Reflect.get(t, p, r)
        if (LISTEN.has(p) && typeof v === 'function') {
          return (event, fn) => { listeners.push([event, fn]); return v.call(t, event, fn) }
        }
        return v
      },
    })
    real.set(p, target)
    return p
  }
  // 程序里 new Movements(bot) 交给寻路后，程序跑完寻路还一直在用它；绑在包过的 bot 上，
  // 每一刻都会抛「程序已停下」。所以换成原来的 bot。
  const BaseMovements = globals.Movements
  const Movements = typeof BaseMovements === 'function'
    ? class Movements extends BaseMovements { constructor (b, ...rest) { super(real.get(b) ?? b, ...rest) } }
    : BaseMovements
  const guardFns = (obj) => Object.fromEntries(Object.entries(obj ?? {}).map(([k, fn]) => [k, typeof fn === 'function'
    ? (...args) => { if (stopped()) throw stoppedError(); return fn(...args) }
    : fn]))
  const log = (...a) => {
    if (logs.length < MAX_LOGS) logs.push(a.map(fmt).join(' ').slice(0, MAX_LOG_CHARS))
    else if (logs.length === MAX_LOGS) logs.push('……后面的日志省略了')
  }
  const wait = (ms) => new Promise((resolve, reject) => {
    if (stopped()) return reject(stoppedError())
    const onAbort = () => { clearTimeout(t); reject(stoppedError()) }
    const t = setTimeout(() => { controller.signal.removeEventListener('abort', onAbort); resolve() }, Math.max(0, Math.min(Number(ms) || 0, 60_000)))
    controller.signal.addEventListener('abort', onAbort, { once: true })
  })
  const context = vm.createContext({
    ...globals,
    bot: globals.bot ? guard(globals.bot) : undefined,
    Movements,
    act: guardFns(globals.act),
    look: globals.look ? (...a) => { if (stopped()) throw stoppedError(); return globals.look(...a) } : undefined,
    log,
    console: { log, info: log, warn: log, error: log },
    wait,
  }, { name: 'fish-program', codeGeneration: { strings: false, wasm: false } })

  const promise = (async () => {
    const done = (status, extra = {}) => {
      for (const [event, fn] of listeners) { try { globals.bot?.removeListener(event, fn) } catch { /* 已经没了 */ } }
      return { status, ms: Date.now() - started, logs, ...extra }
    }
    let script
    try {
      script = new vm.Script(`(async () => {\n${code}\n})()`, { filename: 'program.js', lineOffset: -1 })
    } catch (err) {
      return done('error', { error: errorInfo(err) })
    }
    const timer = setTimeout(() => halt('timeout'), timeoutMs)
    const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(stoppedError()), { once: true }))
    aborted.catch(() => {}) // 正常跑完后也会 abort，这时没人等它
    try {
      const value = await Promise.race([script.runInContext(context, { timeout: 2000 }), aborted])
      return done('done', value === undefined ? {} : { value: truncateValue(plain(value)) })
    } catch (err) {
      if (stopped()) return done(why === 'timeout' ? 'timeout' : 'stopped')
      return done('error', { error: errorInfo(err) })
    } finally {
      clearTimeout(timer)
      if (!stopped()) { why = 'finished'; controller.abort() } // 跑完了也让后台还没结束的 await 碰到 bot 就停
    }
  })()
  return { promise, stop: () => halt('stopped') }
}

function truncateValue (v) {
  const s = JSON.stringify(v)
  if (s === undefined || s.length <= MAX_VALUE_CHARS) return v
  return `${s.slice(0, MAX_VALUE_CHARS)}……（截断了，共 ${s.length} 字）`
}
