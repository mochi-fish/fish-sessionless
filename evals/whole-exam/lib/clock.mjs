// 拨钟：NODE_OPTIONS=--import 带进 DSH 和它起的压缩代理。差几毫秒写在 HOST_CLOCK 指的文件里，两边读同一份，中途改了也跟着走。
// 只换「现在几点」，不换定时器：setTimeout 该等多久还等多久。
import { readFileSync } from 'node:fs'

const file = process.env.HOST_CLOCK
if (file && !globalThis.__shiftedClock) {
  globalThis.__shiftedClock = true
  const Real = Date
  const real = Real.now.bind(Real)
  let offset = 0
  let read = -Infinity
  const now = () => {
    const t = real()
    if (t - read > 100) {
      read = t
      // 读不出来就照旧：当成 0 的话，会有一瞬间跳回真的今天，她的日子就乱了
      try { offset = Number(readFileSync(file, 'utf8') || NaN) || offset } catch { /* 还没写 */ }
    }
    return t + offset
  }
  function Shifted (...args) {
    return new.target ? Reflect.construct(Real, args.length ? args : [now()], new.target) : new Real(now()).toString()
  }
  Object.setPrototypeOf(Shifted, Real)
  Shifted.prototype = Real.prototype
  Shifted.prototype.constructor = Shifted
  Shifted.now = now
  globalThis.Date = Shifted
}
