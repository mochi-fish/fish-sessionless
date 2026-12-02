// 测试的钟（test-bridge-suite.mjs 给每个用例经 --import 预加载，在桥和用例之前）：把 Date 换成「今天本地正午」起走的版本。
// 桥有几样按本地钟点判（群里安静时段、夜里那一轮、当天的卡不写日期……），用例照真钟跑，晚上、零点前后会按设计失败；
// 这样换过以后，任何时刻跑，桥看到的都是同一天的中午之后，走的快慢和真钟一样（只差一个固定的偏移）。
// 用例自己要拨钟的（Date.now = () => realNow() + offset 这种）照旧自己拨：它们拿到的「真钟」就是这里的钟。
// 造出来的都是原来的 Date 实例（prototype 不变，instanceof Date 照旧成立；fs 回的 mtime 这些也认）。
// FISH_TEST_CLOCK=<ISO 时刻> 可以钉到别的起点（复现某个钟点的问题用）；FISH_TEST_CLOCK=real 不换。
const RealDate = globalThis.Date
const spec = process.env.FISH_TEST_CLOCK ?? ''
if (spec !== 'real' && globalThis.__fishTestClock === undefined) {
  const realNow = RealDate.now()
  let start
  if (spec !== '') {
    start = RealDate.parse(spec)
    if (!Number.isFinite(start)) throw new Error('FISH_TEST_CLOCK 不是能认的时刻')
  } else {
    const d = new RealDate(realNow)
    d.setHours(12, 0, 0, 0)
    start = d.getTime()
  }
  const offset = start - realNow
  const now = () => RealDate.now() + offset
  function Date (...a) {
    if (new.target === undefined) return new RealDate(now()).toString()
    return a.length === 0 ? new RealDate(now()) : new RealDate(...a)
  }
  Date.prototype = RealDate.prototype
  Date.now = now
  Date.parse = RealDate.parse
  Date.UTC = RealDate.UTC
  Object.defineProperty(globalThis, '__fishTestClock', { value: { offsetMs: offset, start } })
  globalThis.Date = Date
}
