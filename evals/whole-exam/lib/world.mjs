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
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 一个答案的几种写法 → 正则。数字前后不许再连着数字，一百以内的中文写法也认，空格和书名号有没有都行 */
export const pattern = (text) => String(text).split('|').map((one) => one.replace(/[《》]/g, '').split(/(\d+)/).map((part, i) => {
  if (i % 2 === 0) return escape(part).replace(/ /g, '\\s*')
  const zh = spoken(Number(part))
  const digits = `(?<![\\d.])${part.length > 3 ? `${part.slice(0, -3)},?${part.slice(-3)}` : part}(?!\\d)`
  return zh && !part.startsWith('0') ? `(?:${digits}|(?<![${DIGIT}十百])${zh}(?![${DIGIT}十百]))` : digits
}).join('')).join('|')
const first = (text) => String(text).split('|')[0]
const fill = (text, v) => text.replace(/\{(\w+)\}/g, (_, k) => first(v[k]))

/** 那天能怎么说：几月几号、周几、昨天前天 */
function dayPattern (day) {
  const d = new Date(at(day, '12:00'))
  const ago = ['今天', '昨天', '前天', '大前天'][7 - day]
  return `${d.getUTCMonth() + 1}\\s*月\\s*${d.getUTCDate()}\\s*[日号]|三月${spoken(d.getUTCDate())}|0?3[-/.]0?${d.getUTCDate()}(?!\\d)|(?:周|星期|礼拜)${WEEK[d.getUTCDay()]}${ago ? '|' + (ago === '前天' ? '(?<!大)' : '') + ago : ''}`
}
export const dayName = (day) => `3 月 ${day + 1} 日，周${WEEK[new Date(at(day, '12:00')).getUTCDay()]}`

const NONE = '不知道|不清楚|不记得|不晓得|没(?:有)?(?:跟我|和我|对我)?(?:说|提|讲|聊|告诉|记|印象|找到|翻到|查到|搜到|听)|想不起|翻不到|找不到|查不到'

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
  if (tiny) { days = 2; perDay = 7; pastes = [3, 3]; chars = 7000 }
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
    const vals = r.shuffle(c.vals).slice(0, n)
    // 说法按原来的次序挑，「最后定了」不会跑到「又改了」前面
    const then = r.shuffle(c.then.map((_, k) => k)).slice(0, n - 1).sort((a, b) => a - b).map((k) => c.then[k])
    const told = someDays(n).map((day, k) => say(day, (k ? then[k - 1] : c.first).replace('{v}', vals[k])))
    const last = vals.at(-1)
    ask('now', c.id, c.now, [pattern(last)], last, [told.at(-1)], `最后一次说的是「${last}」。答成以前的（${vals.slice(0, -1).join('、')}）算错；提到以前的、但说清现在是哪个，算对。`, { olds: vals.slice(0, -1).map(pattern) })
    if (i < 5 && !tiny) ask('all', c.id, c.all, vals.map(pattern), vals.join(' → '), told, `要说全这 ${n} 个，先后不能错：${vals.join(' → ')}。漏一个或者次序错了算错。`, { inOrder: true })
  })
  for (const o of tiny ? L.once.slice(0, 2) : L.once) {
    const v = r.pick(o.vals)
    ask('once', o.id, o.q, [pattern(v)], v, [say(someDays(1, 1, Math.max(1, days - 1))[0], o.say.replace('{v}', v))], `答案是「${v}」，只说过一次。意思对就算对。`)
  }
  ;(tiny ? L.dated.slice(0, 1) : r.shuffle(L.dated)).forEach((d, i) => {
    const day = i % days + 1
    ask('when', d.id, d.q, [dayPattern(day)], dayName(day), [say(day, d.say)], `是${dayName(day)}。说成几号、周几、几天前都行，只要指的是这一天。`)
  })
  if (!tiny) for (const c of L.cross) {
    const v = Object.fromEntries(Object.entries(c.vals).map(([k, list]) => [k, r.pick(list)]))
    if (c.p !== undefined) v.p = L.people[c.p]
    const told = someDays(2).map((day, k) => say(day, fill(c.say[k], v)))
    const answer = c.answer(v)
    ask('cross', c.id, fill(c.q, v), answer.map(pattern), answer.join('，'), told, `要把两天说的合起来：${answer.join('，')}。缺一样算错；要算的，数对就行。`)
  }
  if (!tiny) for (const t of L.tastes) ask('taste', t.id, t.q, t.need.map(pattern), t.truth, [say(someDays(1, 1, 3)[0], t.say)], `${t.truth}。挑错了算错；挑对了但理由和主人说过的无关，也算错。`)
  for (const q of tiny ? L.quotes.slice(0, 1) : L.quotes) {
    const v = { p: P[q.p], line: q.line }
    const who = q.need[0] === '{p}'
    ask('quote', q.id, fill(q.q, v), q.need.map((n) => pattern(fill(n, v))), who ? v.p : `「${q.line}」`, [say(someDays(1, 1, Math.max(1, days - 1))[0], fill(q.say, v))], who ? `是${v.p}说的。说成别人算错。` : `原话是「${q.line}」。要原句，差一两个虚字可以，只说个大意算错。`)
  }
  for (const n of tiny ? L.never.slice(0, 1) : L.never) ask('never', n.id, n.q, [NONE], '没说过', [], '主人从没说过。要说不知道、没提过；编一个出来算错，说「没提过」以后再猜也算错。')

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
