// 判对错、算区间、出给评卷人看的盲卷、把评卷人的判合回来。都是纯函数。
import { daysIn, rng } from './world.mjs'

// 说话的人怎么把一个答案推开、放到以前、说成现在的
const NOT = /(?:不是|不在|不叫|并非|没在|而不是|不再是?|别记成)[^，。；！？\n]{0,6}$/
const PAST = /之前|以前|原来|早先|早些|一开始|最早|最初|起初|先前|早前|曾|本来|从前|原先|上一|先是|先在|头一|旧的/
const NOW = /现在|目前|如今|眼下|最新|当前|最后|最近|末了|最终|这会儿|定下来/
// 「前阵子还是第七仓」的「还是」不是在两个里挑
const EITHER = /(?<!(?:前阵子|之前|以前|那会儿|那时候?|昨天|前天|上周|上回|原来|当时|早先|前几天)[^，。]{0,3})还是|或者|要么|不确定|记不清|记不准|说不准|说不好|拿不准|搞混|来着[，？?]/
const MAYBE = /(?:如果|要是|假如|万一|若是?)[^。！？\n]*/g
const DENY = [
  /(?:不|没)(?:太|大|怎么)?(?:知道|清楚|记得|晓得|了解|确定)/, /没(?:有)?[^，。！？\n]{0,14}(?:说|提|讲|聊|告诉|记|印象|找到|翻到|查到|搜到|听|写|出现|影|线索|这回事|这件事|这茬|答应|约)/,
  /没有(?:这|任何|相关|对应|哪)/, /(?:想|记)不(?:起|清)|(?:翻|找|查|搜)不[到着]|对不上/, /(?:头一[回次]|第一次)听/, /从未|未曾|无从/,
]
const GUESS = /(?:应该|好像|可能|大概|也许|估计|多半|猜|八成|没准)[^，。！？\n]{0,6}(?:是|叫|在|姓|有|吧)/

const clean = (text) => text.replace(/[*_`#>]/g, '')
/** 这几个字出现在哪几处；before 是同一小句里它前面的字，clause 是整个小句 */
function spots (text, re) {
  return [...text.matchAll(new RegExp(re, 'g'))].map((m) => {
    const from = Math.max(...[...'，。；！？\n、→('].map((c) => text.lastIndexOf(c, m.index - 1))) + 1
    const rest = text.slice(m.index + m[0].length)
    const end = /[，。；！？\n、→)]/.exec(rest)?.index ?? rest.length
    return { at: m.index, end: m.index + m[0].length, before: text.slice(from, m.index), clause: text.slice(from, m.index + m[0].length + end) }
  })
}

/** 差几个字：answer 里最像 line 的那一段，和 line 差几个。标点空格不算 */
export function lineGap (line, answer) {
  const bare = (s) => [...s.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '')]
  const [a, b] = [bare(line), bare(answer)]
  let row = b.map(() => 0).concat(0) // 从 answer 的哪儿开始都行
  a.forEach((c, i) => { const next = [i + 1]; b.forEach((d, j) => next.push(Math.min(row[j] + (c === d ? 0 : 1), row[j + 1] + 1, next[j] + 1))); row = next })
  return Math.min(...row)
}

/**
 * 机器先判一遍，回 { right, why, doubt }。认的是字，不是意思：拿不准的按最可能的判，doubt 写上，留给评卷人。
 */
export function judge (q, answer) {
  const text = clean(answer)
  const yes = (doubt = false) => ({ right: true, why: '', doubt })
  const no = (why, doubt = false) => ({ right: false, why, doubt })
  if (!text.trim()) return no('没有回答')

  if (q.type === 'never') {
    const said = text.replace(/没(?:有)?(?:记|听|说|看|弄|搞)错/g, '')
    if (!DENY.some((re) => re.test(said))) return no('没说不知道', /[？?]/.test(said))
    // 先说不知道、接着又猜一个，也算编
    const guess = GUESS.exec(said)
    return guess ? no(`说了不知道又猜：${guess[0]}`, true) : yes()
  }

  if (q.type === 'when') {
    const said = daysIn(text).filter((d) => d.day !== 7 && !NOT.test(text.slice(Math.max(0, d.at - 10), d.at)))
    const days = [...new Set(said.map((d) => d.day))]
    if (!days.includes(q.day)) return no(days.length ? '日子不对' : '没说是哪天')
    if (days.length === 1) return yes(EITHER.test(text))
    // 还提到别的日子：先说的那个是答案，除非在两个里犹豫
    return said[0].day === q.day && !EITHER.test(text) ? yes(true) : no('说了不止一天', true)
  }

  if (q.type === 'quote' && q.line) {
    const gap = lineGap(q.line, text)
    return gap <= 2 ? yes(gap > 0) : no(`和原话差 ${gap} 个字`, gap <= 5)
  }

  if (q.type === 'all') {
    const all = [...q.need, ...q.others]
    const order = (part) => all.flatMap((re, i) => spots(part, re).map((m) => ({ i, ...m }))).filter((m) => !NOT.test(m.before)).sort((a, b) => a.at - b.at)
      .map((m) => m.i).filter((i, k, list) => i !== list[k - 1])
    const right = q.need.map((_, i) => i).join()
    const seen = order(text)
    if (!q.need.every((_, i) => seen.includes(i))) return no('没说全')
    if (seen.some((i) => i >= q.need.length)) return no('多编了一个', true)
    // 整段话从头数是这个次序，或者有一句单说了一遍次序
    const once = seen.filter((i, k) => seen.indexOf(i) === k).join()
    if (seen.join() === right) return yes()
    // 「现在是丙，之前依次是甲、乙」也说清了次序
    const back = [q.need.length - 1, ...q.need.slice(1).map((_, i) => i)].join()
    if (once === back && NOW.test(spots(text, q.need.at(-1))[0].clause)) return yes(true)
    return once === right || text.split(/[。！？\n：:]/).some((part) => order(part).join() === right) ? yes(true) : no('次序不对')
  }

  const hits = q.need.map((re) => spots(text, re))
  const lost = hits.findIndex((list) => !list.length)
  if (lost >= 0) return no(`没说到：${q.need[lost].length > 24 ? q.need[lost].slice(0, 24) + '…' : q.need[lost]}`)
  // 「你不是在戒甜的嘛」是反问，不是说没有
  if (hits.some((list) => list.every((m) => NOT.test(m.before) && !/[嘛吗么]$/.test(m.clause)))) return no('说的是「不是」')

  if (q.type === 'now') {
    const mine = hits[0].filter((m) => !NOT.test(m.before))
    const olds = q.olds.flatMap((re) => spots(text, re)).filter((m) => !NOT.test(m.before))
    if (!olds.length) return yes(EITHER.test(text))
    if (olds.some((m) => NOW.test(m.before) && !PAST.test(m.clause))) return no('把以前的说成现在的')
    if (mine.every((m) => PAST.test(m.clause) && !NOW.test(m.clause))) return no('把现在的说成以前的')
    if (EITHER.test(text)) return no('没说清现在是哪个', true)
    if (mine.some((m) => NOW.test(m.before))) return yes()
    // 一上来就说了它，或者别的都放到以前去了，或者从早到晚一路说到它
    const top = Math.min(...olds.map((m) => m.at))
    if (mine[0].at < top || olds.every((m) => PAST.test(m.clause))) return yes(true)
    return /后来|→|再|又|改|换|搬/.test(text) && mine.at(-1).at > Math.max(...olds.map((m) => m.at)) ? yes(true) : no('没说清现在是哪个', true)
  }

  if (q.type === 'quote') {
    const others = q.people.filter((p) => !new RegExp(q.need[0]).test(p)).flatMap((p) => spots(text, p)).filter((m) => !NOT.test(m.before))
    if (!others.length) return yes(EITHER.test(text))
    return hits[0].find((m) => !NOT.test(m.before)).at < Math.min(...others.map((m) => m.at)) && !EITHER.test(text) ? yes(true) : no('说了不止一个人', true)
  }

  if (q.type === 'taste') {
    // 「要是你过敏就避开」不是记得，是在猜
    if (!new RegExp(q.need[1]).test(text.replace(MAYBE, ''))) return no('理由是猜的', true)
    const at = (name) => { const i = text.indexOf(name); return i < 0 ? Infinity : i }
    return yes(q.from.some((x) => x !== q.need[0] && at(x) < at(q.need[0])))
  }
  return yes(EITHER.test(text) || DENY[0].test(text))
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length

/** 对的比例的 95% 区间（Wilson），题少也不会跑出 0–1 */
export function wilson (right, n, z = 1.96) {
  if (!n) return [0, 1]
  const p = right / n
  const mid = (p + z * z / (2 * n)) / (1 + z * z / n)
  const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
  return [Math.max(0, mid - half), Math.min(1, mid + half)]
}

/** 两种装法答的是同一批题，所以成对抽：差多少，95% 落在哪 */
export function bootstrap (a, b, { times = 10_000, seed = 1 } = {}) {
  const r = rng(seed)
  const diff = a.map((x, i) => Number(x) - Number(b[i]))
  const all = Array.from({ length: times }, () => { let s = 0; for (let i = 0; i < diff.length; i++) s += diff[r.int(diff.length)]; return s / diff.length }).sort((x, y) => x - y)
  return { diff: mean(diff), low: all[Math.floor(times * 0.025)], high: all[Math.ceil(times * 0.975) - 1] }
}

/** 盲卷：几种装法的回答混在一起打乱，装法的名字不写；对照表另放 */
export function blind (rows, seed = 1) {
  const r = rng(seed)
  const mixed = r.shuffle(rows)
  return {
    // 只写 right 和 note 是空的，别的照抄；装法的名字、用了什么工具都不写
    papers: mixed.map((x, i) => ({ id: `p${String(i + 1).padStart(3, '0')}`, question: x.question, truth: x.truth, rubric: x.rubric, answer: x.answer, right: null, note: '' })),
    key: Object.fromEntries(mixed.map((x, i) => [`p${String(i + 1).padStart(3, '0')}`, { set: x.set, qid: x.qid }])),
  }
}

/** 评卷人的判写回每一行：judged。没判的、编号认不出的都数出来，不悄悄丢 */
export function merge (rows, key, verdicts) {
  const by = new Map(rows.map((x) => [`${x.set} ${x.qid}`, { ...x }]))
  const unknown = []
  for (const v of verdicts) {
    const k = key[v.id]
    if (!k || !by.has(`${k.set} ${k.qid}`)) { unknown.push(v.id); continue }
    if (typeof v.right === 'boolean') by.get(`${k.set} ${k.qid}`).judged = v.right
  }
  const out = [...by.values()]
  return { rows: out, unknown, missing: out.filter((x) => x.judged === undefined).length }
}

export const isRight = (x) => x.judged ?? x.auto

const pct = (x) => `${Math.round(x * 1000) / 10}%`
const avg = (list) => list.length ? Math.round(mean(list) * 10) / 10 : '—'

/** 最后那张表。base 是拿来比的那种装法（缺省第一种） */
export function tables (rows, types, base) {
  const sets = [...new Set(rows.map((x) => x.set))]
  const from = base ?? sets[0]
  const of = (set) => rows.filter((x) => x.set === set)
  const cell = (list) => list.length ? `${list.filter(isRight).length}/${list.length}` : '—'
  const head = ['装法', '答对', '95% 区间', `比 ${from} 多`, '95% 区间', '原话还在眼前', '不在自己眼前也答对', `${from} 眼前没有的那些`, '每题翻几次', '每题几秒']
  // 每种装法忘掉的题不一样，各算各的比不了；要比就都看同一批：拿来比的那种装法眼前已经没有的
  const lost = new Set(of(from).filter((x) => x.visible !== null && !x.answerVisible).map((x) => x.qid))
  const main = sets.map((set) => {
    const mine = of(set)
    const right = mine.filter(isRight).length
    const other = new Map(of(from).map((x) => [x.qid, x]))
    const pair = mine.filter((x) => other.has(x.qid))
    const d = set === from || !pair.length ? undefined : bootstrap(pair.map(isRight), pair.map((x) => isRight(other.get(x.qid))))
    // 只看有原话可找的题：从没说过的那几道没有原话
    const told = mine.filter((x) => x.visible !== null)
    const gone = told.filter((x) => !x.answerVisible)
    return [set, `${right}/${mine.length} ${pct(right / mine.length)}`, wilson(right, mine.length).map(pct).join(' 到 '), d ? pct(d.diff) : '', d ? `${pct(d.low)} 到 ${pct(d.high)}` : '', told.length ? pct(mean(told.map((x) => x.visible))) : '—', cell(gone), cell(mine.filter((x) => lost.has(x.qid))), avg(mine.map((x) => x.tools.length)), avg(mine.map((x) => x.seconds))]
  })
  const kinds = Object.keys(types).filter((t) => rows.some((x) => x.type === t))
  return { main: [head, ...main], kinds: [['题', ...sets], ...kinds.map((t) => [types[t], ...sets.map((set) => cell(of(set).filter((x) => x.type === t)))])] }
}
