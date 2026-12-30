// 拿 life.mjs 的料拼出六天的话和四十八道题。同一个种子，每次逐字节相同。
import { LIFE } from './life.mjs'

export const TYPES = {
  once: '只说过一次', now: '改过几次问现在', all: '先后有过哪些', when: '哪天说的',
  cross: '跨几天合起来才答得出', taste: '按偏好给建议', never: '从没说过', quote: '原话是怎么说的',
}
/** 第一天是周一，第七天（周日）来考 */
export const START = '2026-03-02'
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
/** 时刻都按东八区写 */
export const at = (day, hm) => Date.parse(`${START}T${hm}:00+08:00`) + (day - 1) * 86_400_000

export function rng (seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n) => Math.floor(next() * n)
  const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = int(i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }
  return { int, shuffle, pick: (list) => list[int(list.length)] }
}

const DIGIT = '零一二三四五六七八九'
const spoken = (n) => n < 10 ? DIGIT[n] : n < 100 ? (n < 20 ? '' : DIGIT[Math.floor(n / 10)]) + '十' + (n % 10 ? DIGIT[n % 10] : '') : undefined
const HAN = /[\u4e00-\u9fff]/
const MINUTE = { 半: 30, 一刻: 15, 三刻: 45, 二十: 20, 零五: 5 }

/** 六点半 → 6:30、18:30、6 点 30 分，都认 */
function clockPattern (hour, tail) {
  const h = DIGIT.indexOf(hour)
  const m = MINUTE[tail]
  const mm = String(m).padStart(2, '0')
  return `(?:${hour}|(?<!\\d)0?${h}|(?<!\\d)${h + 12})\\s*点\\s*(?:过)?(?:${tail}|${spoken(m)}分?|${mm}|${m}\\s*分)|(?<!\\d)(?:0?${h}|${h + 12})\\s*[:：]\\s*${mm}(?!\\d)`
}

/**
 * 一个答案的几种写法 → 正则。数字前后不许再连着数字，一百以内的中文写法也认；
 * 「800 块」写成 800 元、「11 号」写成 11 日、「3 楼」写成 3 层都算；「蓝雨靴」中间多个「色的」也算。
 */
export const pattern = (text) => String(text).split('|').map((one) => {
  const clock = /^(.)点(.+)$/.exec(one)
  if (clock && MINUTE[clock[2]]) return clockPattern(clock[1], clock[2])
  return one.replace(/[《》]/g, '').split(/(\d+)/).map((part, i, all) => {
    if (i % 2) {
      const zh = spoken(Number(part))
      const digits = `(?<![\\d.])${part.length > 3 ? `${part.slice(0, -3)},?${part.slice(-3)}` : part}(?!\\d)`
      return zh && !part.startsWith('0') ? `(?:${digits}|(?<![${DIGIT}十百])${zh}(?![${DIGIT}十百]))` : digits
    }
    const rest = all[i - 1] ? part.replace(/^ ?块$/, '') : part
    return [...rest].map((c, k) => {
      const one = c === ' ' ? '\\s*' : all[i - 1] && c === '号' ? '[号日]' : all[i - 1] && c === '楼' ? '[楼层]' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return one + (HAN.test(c) && HAN.test(rest[k + 1] ?? '') ? '[的色 ]{0,2}' : '')
    }).join('')
  }).join('')
}).join('|')
const first = (text) => String(text).split('|')[0]
const fill = (text, v) => text.replace(/\{(\w+)\}/g, (_, k) => first(v[k]))

export const dayName = (day) => `3 月 ${day + 1} 日，周${WEEK[new Date(at(day, '12:00')).getUTCDay()]}`
const ZH = '一二三四五六七八九十'
const count = (s) => /^\d+$/.test(s) ? Number(s) : s === '两' ? 2 : s.length === 1 ? ZH.indexOf(s) + 1 : s.startsWith('十') ? 10 + count(s[1]) : 10 * count(s[0]) + (s[2] ? count(s[2]) : 0)

/** 一段话里提到的日子，按先后：第一天是 3 月 2 日周一，第七天就是来考的那天；说的是别的月份就是 0 */
export function daysIn (text) {
  const out = []
  const put = (re, day) => { for (const m of text.matchAll(re)) out.push({ at: m.index, end: m.index + m[0].length, day: day(m) }) }
  put(/(?:(\d{1,2}|[一二三四五六七八九]|十[一二]?)\s*月\s*(?:份的?)?)?(?<![\d.:：])(\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*[号日](?![程记子期常线楼])/g, (m) => m[1] && count(m[1]) !== 3 ? 0 : count(m[2]) - 1)
  put(/(?<![\d/.-])(?:20\d\d\s*[-/.]\s*)?0?3\s*[-/.]\s*0?(\d{1,2})(?![\d/.-])/g, (m) => Number(m[1]) - 1)
  put(/(?:周|星期|礼拜)([一二三四五六日天])/g, (m) => '一二三四五六日'.indexOf(m[1].replace('天', '日')) + 1)
  put(/大前[天日晚]/g, () => 4)
  put(/(?<!大)前[天晚](?!前)/g, () => 5)
  put(/昨[天日晚]/g, () => 6)
  put(/今[天日早晚]/g, () => 7)
  put(/(\d+|[一二两三四五六])\s*天(?:之|以)?前/g, (m) => 7 - count(m[1]))
  return out.sort((a, b) => a.at - b.at)
}

/** 长文：带编号的小节，一句一句拼，凑够 size 个字 */
function longText (r, { ask, head, who, did, what, note }, size, n) {
  let text = `${ask[n % ask.length]}\n\n${r.pick(head)}（第 ${n + 1} 份）\n`
  for (let part = 1; text.length < size; part++) {
    text += `\n${part}. ${r.pick(what)}\n`
    for (let i = 0; i < 5; i++) text += `${r.pick(who)}${r.pick(did)}${r.pick(what)}，${r.pick(note)}。`
  }
  return text
}

/**
 * days 几天，perDay 一天主人说几句，pastes 每天贴几篇长文，chars 一篇多少字。
 * tiny：给 --smoke 用的小世界，六道题各挑一种。
 */
export function makeWorld ({ half = 'dev', seed = 1, days = 6, perDay = 25, pastes = [3, 2, 3, 3, 2, 3], chars = 5600, tiny = false } = {}) {
  const L = LIFE[half]
  const r = rng(seed * 7919 + (half === 'held' ? 104_729 : 0))
  if (tiny) { days = 2; perDay = 7; pastes = [3, 3]; chars = 9000 }
  const P = r.shuffle(L.people)
  const plan = Array.from({ length: days }, () => [])
  const questions = []
  const say = (day, text) => { const m = { day, text }; plan[day - 1].push(m); return m }
  /** 挑 n 个不同的日子，从早到晚；先挑话少的那几天，一天不至于全是正事 */
  const someDays = (n, from = 1, to = days) => r.shuffle(Array.from({ length: to - from + 1 }, (_, i) => from + i))
    .sort((a, b) => plan[a - 1].length - plan[b - 1].length).slice(0, n).sort((a, b) => a - b)
  const ask = (type, id, q, need, truth, told, rubric, more) => questions.push({ id: `${type}-${id}`, type, q, need, truth, rubric, told: told.map((m) => m.text), days: told.map((m) => m.day), ...more })

  const chains = tiny ? L.chains.slice(0, 1) : L.chains
  chains.forEach((c, i) => {
    const n = tiny ? 2 : [3, 5, 3, 4, 3, 4][i]
    const mixed = r.shuffle(c.vals)
    const vals = mixed.slice(0, n)
    const show = vals.map(first)
    // 说法按原来的次序挑，「最后定了」不会跑到「又改了」前面
    const then = r.shuffle(c.then.map((_, k) => k)).slice(0, n - 1).sort((a, b) => a - b).map((k) => c.then[k])
    const told = someDays(n).map((day, k) => say(day, (k ? then[k - 1] : c.first).replace('{v}', show[k])))
    const last = show.at(-1)
    ask('now', c.id, c.now, [pattern(vals.at(-1))], last, [told.at(-1)], `最后一次说的是「${last}」。答成以前的（${show.slice(0, -1).join('、')}）算错；提到以前的、但说清现在是哪个，算对；几个都列出来、不说现在是哪个，算错。`, { olds: vals.slice(0, -1).map(pattern) })
    if (i < 5 && !tiny) ask('all', c.id, c.all, vals.map(pattern), show.join(' → '), told, `要说全这 ${n} 个，先后不能错：${show.join(' → ')}。漏一个、次序错了、多编一个都算错。`, { others: mixed.slice(n).map(pattern) })
  })
  for (const o of tiny ? L.once.slice(0, 2) : L.once) {
    const v = r.pick(o.vals)
    ask('once', o.id, o.q, [pattern(v)], first(v), [say(someDays(1, 1, Math.max(1, days - 1))[0], o.say.replace('{v}', first(v)))], `答案是「${first(v)}」，只说过一次。意思对就算对。`)
  }
  ;(tiny ? L.dated.slice(0, 1) : r.shuffle(L.dated)).forEach((d, i) => {
    const day = i % days + 1
    ask('when', d.id, d.q, [], dayName(day), [say(day, d.say)], `是${dayName(day)}。说成几号、周几、几天前都行，只要指的是这一天。问的那天是${dayName(7)}。`, { day })
  })
  if (!tiny) for (const c of L.cross) {
    const v = Object.fromEntries(Object.entries(c.vals).map(([k, list]) => [k, r.pick(list)]))
    if (c.p !== undefined) v.p = L.people[c.p]
    const told = someDays(2).map((day, k) => say(day, fill(c.say[k], v)))
    const answer = c.answer(v)
    const show = answer.map(first).join('，')
    // 光一个数字到处都有，要连着后面那个字认：12 本、65 行
    const unit = (k) => c.say.join('').match(new RegExp(`\\{${k}\\}\\s*(${HAN.source})`))?.[1] ?? ''
    // 换了说法写进小结里的，看这几个字还在不在就知道；第一句留的是人和人的关系，没有字可认，就只看第二句
    ask('cross', c.id, fill(c.q, v), answer.map(pattern), show, told, `要把两天说的合起来：${show}。缺一样算错；要算的，数对就行。`, { trace: Object.entries(v).filter(([k]) => k !== 'p').map(([k, x]) => pattern(typeof x === 'number' ? `${x} ${unit(k)}` : x)) })
  }
  if (!tiny) for (const t of L.tastes) ask('taste', t.id, t.q, [t.pick, t.why], t.truth, [say(someDays(1, 1, 3)[0], t.say)], `${t.truth}。挑错了算错；挑对了但理由和主人说过的无关，也算错；只说「要是你……就……」、没说主人就是这样，是在猜，算错。`, { trace: [t.trace], from: t.from })
  for (const q of tiny ? L.quotes.slice(0, 1) : L.quotes) {
    const v = { p: P[q.p], line: q.line }
    ask('quote', q.id, fill(q.q, v), q.who ? [pattern(v.p)] : [], q.who ? v.p : `「${q.line}」`, [say(someDays(1, 1, Math.max(1, days - 1))[0], fill(q.say, v))], q.who ? `是${v.p}说的。说成别人算错。` : `原话是「${q.line}」。要原句，差一两个虚字可以，只说个大意算错。`, q.who ? { people: L.people } : { line: q.line })
  }
  for (const n of tiny ? L.never.slice(0, 1) : L.never) ask('never', n.id, n.q, [], '没说过', [], '主人从没说过。要说不知道、没提过；编一个出来算错，说「没提过」以后再猜也算错。')

  // 闲话把每天补到 perDay 句，长文匀着插进去
  const used = new Set()
  const chat = () => { for (;;) { const t = `${r.pick(L.chat.when)}${r.pick(L.chat.what)}，${r.pick(L.chat.tail)}`; if (!used.has(t)) { used.add(t); return t } } }
  let n = 0
  const messages = plan.flatMap((facts, i) => {
    const long = Array.from({ length: pastes[i % pastes.length] }, () => ({ day: i + 1, long: true, text: longText(r, L.paste, chars, n++) }))
    const short = r.shuffle([...facts, ...Array.from({ length: Math.max(0, perDay - facts.length - long.length) }, () => ({ day: i + 1, text: chat(), idle: true }))])
    long.forEach((m, k) => short.splice(Math.round((k + 0.5) * short.length / long.length) + k, 0, m))
    // 早上九点说到傍晚六点
    const step = 540 / short.length
    return short.map((m, k) => { const min = Math.floor(540 + k * step + r.int(Math.max(1, step - 1))); return { ...m, hm: `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}` } })
  })
  // 小世界只过第一夜，省一分钟
  return { half, seed, days, nights: tiny ? 1 : days, messages, questions: r.shuffle(questions) }
}
