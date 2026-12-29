// fact-rank.mjs —— 整句提问怎么翻：把问句拆成词，看每一行对上了哪些、对上的有多少分量（零依赖、纯计算，不碰数据库）。
//
// 只管整句提问。关键词查询要的是「这几个词都在的那几行」，照旧由 fact-store 按 bm25 和字面核对来排。
// 问句不一样：答案经常是「问句在上一条、答句在下一条」，一句话里只剩一两个能对上的词。所以这里：
//   1. 英文把词的各种写法都算上（painted / painting / paints 是一个词），不数 what / did / the 这类词；
//   2. 上一条、下一条对上了这一条没说到的词时，这一条跟着加分；
//   3. 同一段对话整体对得上时，段里的每一条都加分，按段里这些词有多密来加；
//   4. 问句里点了名、或者说了「我」时，这个人说的排在别人说的前面。
//
// 调用方只传读者看得见的行，词频也只数看得见的行：看不见的那些行有没有某个词，不能改变翻出来的是哪几条。

import { wordForms } from './en-forms.mjs'

const EN_STOP_WORDS = new Set((
  'a an the and or but if then of to in on at by for with from about as into is are was were be been being am ' +
  'do does did doing have has had having i you he she it we they me him her us them my your his its our their mine yours ' +
  'this that these those there here what which who whom whose when where why how can could will would shall should may might must ' +
  'not no so than too very just also up out over again any some such only own same s t d ll re ve m ' +
  'don didn doesn isn wasn weren aren hasn haven hadn won wouldn couldn shouldn'
).split(' '))

/** 中文里带这些才算在提问；「滑雪板打蜡预约」再长也是关键词，对不全就该说没有。哪吒、谁是卧底、前几天不是在问。 */
const ASKING_ZH = /[?？]|什么|怎么|哪(?!吒)|谁(?!是卧底)|吗(?!啡)|呢(?=$|[\s,，。!！~～])|(?<![前这那好过十])几[点个次时岁天年月号]|多少|多久|多大|为何|如何|是否|有没有|是不是|介绍一下|描述一下|说说|讲讲/
/** 英文至少这么多个词，并且用疑问词或助动词开头、或者带问号，才算在提问；the last of us 是个名字。 */
const EN_SENTENCE_WORDS = 4
const ASKING_EN = /\?|^\W*(?:what|when|where|who|whom|whose|which|why|how|did|do|does|is|are|was|were|has|have|had|can|could|will|would|should|tell|remember)\b/i
/** 问现状的词。 */
const NOW_WORDS_ZH = /(?:现在|目前|如今|眼下|这阵子|最新(?![款版]))的?|最近(?:一次)?(?![的几])/
/** 问的是有没有变过、那时候怎样、是哪一次：不能只给最新的。 */
const PAST_ZH = /过|先后|前后|哪些|哪几|以前|之前|从前|原来|曾|最早|第一|当时|当初|那[次天时年]|时候|几月|几号|多久|为什么|谁/
/** 问法里的零碎，不是要找的事。 */
const FILLER_ZH = /先后|前后|总共|一共|分别|到底|究竟/
const NOW_WORDS_EN = new Set(['now', 'currently', 'current', 'latest', 'nowadays'])
/** 单独一个字时没有意思的字。 */
const WEAK_CHARS = new Set(Array.from('的了是在也就都和吗呢吧啊呀嘛啦着过把被让给向从到与及我你他她它们有个这那哪么不很还又再会能要去来上下里'))
const K1 = 1
const B = 0.75
/** 上一条的分占得比下一条多：人先问、后答，答句常常不再重复问句里的词。 */
const W_PREV = 0.6
const W_NEXT = 0.3
const W_SESSION = 0.6
/** 整句提问时，一行至少要对上一个「少见」的词：出现在库里不到这个比例（或不超过两行）的才算。 */
const RARE_SHARE = 0.135
/** 或者对上的词加起来有整个查询的这么多分量。 */
const MIN_SHARE = 0.1
/** 对上的分量到这么多，才算整句都对上了；不到的标成「只对上一部分」。 */
const WHOLE_SHARE = 0.5
/** 对上的词到最全那条的这个比例，才算和它说的是同一件事。 */
const LATEST_BAND = 0.75
/** 点了名的：别人说的、又没提到这个人的，总分打这个折。 */
export const NOT_NAMED = 0.7
/** 说「我」的：别人说的打这个折，并且不再给前后的句子加分。对方的长回答常把问句里的词全说一遍，不压住会把「我」说的挤下去。 */
export const NOT_ASKER = 0.4
/** 同频道里隔得比这久就算另一段对话。 */
const SESSION_GAP_MS = 3_600_000
/** 只给对上分量最多的这么多条细算；其余的按分量排，接在它们后面。 */
export const RANK_ROWS = 400

const isCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)
const isAlnum = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x7a)

/**
 * 把问句拆成计分单位：中文按相邻两字，英文和数字按词。不是在提问时返回 null。
 * asked 是去掉排除词之后的原文，runs 是 parseFactQuery 切好的片段（「什么时候」之类已经去掉了）。
 * latest 是问现状（现在住哪）；still 是没说「现在」、也没问从前的中文问句（小林住哪），点了名时也当成问现状。
 * singles 是单独的字：住在哪 / 起住大连 里的「住」只落在跨词的两字组合上，那两个组合都对不上时才用它（见 uncovered）。
 */
export function planQuestion(asked, runs) {
  const words = runs.filter((r) => !isCjk(r.charCodeAt(0)))
  const content = words.filter((w) => !EN_STOP_WORDS.has(w))
  const chinese = ASKING_ZH.test(asked)
  // 全是虚词时照原样查：the who 也可能是乐队名
  const english = words.length >= EN_SENTENCE_WORDS && ASKING_EN.test(asked) && (content.length > 0 || words.length < runs.length)
  if (!chinese && !english) return null
  let latest = false
  const build = (dropNow) => {
    const units = new Map()
    const singles = new Map()
    const kept = []
    const pair = (key) => {
      if (!units.has(key)) units.set(key, { kind: 'c', key })
      return key
    }
    const addCjk = (run) => {
      if (run.length === 1) {
        if (WEAK_CHARS.has(run)) return
        singles.set(run, { kind: 'c', key: run, unless: [] })
      }
      for (let i = 0; i + 1 < run.length; i++) pair(run.slice(i, i + 2))
      for (let i = 0; run.length > 1 && i < run.length; i++) {
        if (WEAK_CHARS.has(run[i])) continue
        singles.set(run[i], { kind: 'c', key: run[i], unless: [run.slice(i - 1, i + 1), run.slice(i, i + 2)].filter((p, k) => p.length === 2 && (k === 1 || i > 0)) })
      }
      kept.push(run)
    }
    for (const run of runs) {
      if (!isCjk(run.charCodeAt(0))) {
        if (english && EN_STOP_WORDS.has(run)) continue
        if (dropNow && NOW_WORDS_EN.has(run)) { latest = true; continue }
        kept.push(run)
        if (!units.has(run)) units.set(run, { kind: 'w', key: run, forms: wordForms(run) })
        continue
      }
      // 「现在」问的是哪一次说的算数，不是要找写着「现在」的那句；「最近的地铁站」「最新款」里的不是
      // 切词时句尾的「在」会被去掉，「小林现在怎么上班」切出来是「小林现」
      const full = run.endsWith('现') && asked.includes(`${run}在`) ? `${run}在` : run
      const parts = dropNow ? full.split(NOW_WORDS_ZH) : [run]
      if (parts.length > 1) latest = true
      for (const part of parts.flatMap((x) => x.split(FILLER_ZH))) if (part) addCjk(part)
    }
    return { units: [...units.values()], singles: [...singles.values()], runs: kept }
  }
  let plan = build(true)
  // 去掉「最近」就什么都不剩（最近怎么样），那它自己就是要找的
  if (plan.units.length === 0 && plan.singles.length === 0) plan = build(false)
  return { ...plan, latest, still: chinese && words.length < runs.length && !PAST_ZH.test(asked) }
}

/** 哪些字没有着落：带着它的两字组合在看得见的行里一个都没有。hits 是 unitKey → 看得见的行数。 */
export function uncovered(plan, hits) {
  return plan.singles.filter((u) => !u.unless.some((pair) => hits.get(pair) > 0))
}

/** 说话人在问句里叫什么：群友按昵称，主人按「主人」。一个字的、和虚词一样的不认，免得昵称叫「在」「May」的到处都是。 */
function nameOf(speaker) {
  if (speaker === 'owner') return '主人'
  const nick = /^(?:member|guest|user):(.+)$/.exec(speaker)?.[1].trim().toLowerCase() ?? ''
  return nick.length >= 2 && !EN_STOP_WORDS.has(nick) && !/^\d+$/.test(nick) ? nick : ''
}

const FIRST_PERSON = /我(?!们)|(?<![a-z])(?:i|me|my|mine|myself)(?![a-z])/i
/** 你推荐过什么、what did you suggest：问的是对方说的，这时「我」不算数。 */
const YOU_SAID = /你(?:之前|上次|当时|刚才)?(?:说|讲|提|推荐|建议|给我|教|写|列|发)|(?<![a-z])(?:did you|you(?:'ve|'d| have| had)?(?: also| previously| just)? (?:said|say|told|mentioned|recommended|suggested|gave|provided|listed|shared|wrote|described|explained|advised))(?![a-z])/i

/**
 * 问的是谁的事。speakers 是翻到的那些行的说话人；asker 是问话的人自己（「我」指谁），不知道就不给，「我」就不算数。
 * 返回 { who: 说话人 → 名字（「我」的名字是空的）, names: 问句里出现的名字 }；没点名就返回 null。
 */
export function subjectOf(asked, speakers, asker) {
  const text = asked.toLowerCase()
  const who = new Map()
  for (const speaker of new Set(speakers)) {
    const name = nameOf(speaker)
    if (!name) continue
    const said = isCjk(name.charCodeAt(0)) ? text.includes(name) : new RegExp(`(?<![a-z0-9])${name.replace(/[^\w\s]/g, '\\$&')}(?![a-z0-9])`).test(text)
    if (said) who.set(speaker, name)
  }
  if (asker && !who.has(asker) && FIRST_PERSON.test(text) && !YOU_SAID.test(text)) who.set(asker, '')
  return who.size > 0 ? { who, names: [...new Set(who.values())].filter(Boolean) } : null
}

/**
 * 每个单位跟名字是什么关系：'name' 是名字自己；'edge' 是骑在名字边上的两字组合（「小林先」里的「林先」），不成词，不算分；
 * 其余是要找的事，记成 ''。
 */
export function nameParts(units, runs, names) {
  const pairs = (t) => (t.length < 2 ? [t] : [t, ...Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2))])
  const words = new Set(names.flatMap((n) => n.split(/[^a-z0-9_-]+/)))
  const own = (u) => (u.kind === 'c' ? names.some((n) => n.includes(u.key)) : words.has(u.key))
  const topic = new Set(runs.flatMap((run) => names.reduce((parts, n) => parts.flatMap((x) => x.split(n)), [run]).flatMap(pairs)))
  return units.map((u) => (own(u) ? 'name' : u.kind === 'c' && u.key.length > 1 && !topic.has(u.key) ? 'edge' : ''))
}

/** 去掉几个单位的分量。全去掉就等于什么都没问，那就照原样。 */
export function without(weights, drop) {
  const idf = weights.idf.map((x, i) => (drop[i] ? 0 : x))
  const mass = idf.reduce((a, x) => a + x, 0)
  return mass > 0 ? { ...weights, idf, rare: weights.rare.map((r, i) => r && !drop[i]), mass } : weights
}

/** 一个计分单位的 FTS5 写法。 */
export function unitFts(unit) {
  if (unit.kind === 'c') {
    const hex = [...unit.key].map((ch) => ch.charCodeAt(0).toString(16))
    return hex.length === 1 ? `u${hex[0]}` : `b${hex[0]}_${hex[1]}`
  }
  const terms = unit.forms.map((f) => `w_${f.replace(/[-_]/g, '')}`)
  return terms.length === 1 ? terms[0] : `(${terms.join(' OR ')})`
}

/**
 * 每个单位的分量：越少见越重。df 是看得见的行里有几行含它，total 是库里的总行数。
 * 一行都没有的词也算在整个问句的分量里：问「游艇」而库里没有游艇，只对上「喜欢」的那行就不能算对上了。
 */
export function weighUnits(units, df, total) {
  const n = Math.max(total, 1)
  const idf = df.map((d) => Math.log(1 + (n - Math.min(n, d) + 0.5) / (Math.min(n, d) + 0.5)))
  return {
    units,
    idf,
    rare: df.map((d) => d > 0 && d <= Math.max(2, n * RARE_SHARE)),
    mass: idf.reduce((a, x) => a + x, 0) || 1,
  }
}

/** 一行对上了哪几个单位（has[i]），占整个问句多少分量，够不够格列出来，算不算整句都对上。 */
export function judge(has, weights) {
  let hit = 0
  let strong = false
  let solid = false
  has.forEach((yes, i) => {
    if (!yes) return
    hit += weights.idf[i]
    if (weights.rare[i]) strong = true
    if (weights.units[i].kind === 'w' || weights.units[i].key.length > 1) solid = true
  })
  const share = hit / weights.mass
  return { share, relevant: strong || share >= MIN_SHARE, whole: solid && share >= WHOLE_SHARE }
}

/** 一行里每个单位出现几次，外加长度（中文按字、英文按词）。 */
function countUnits(text, units, wantWords) {
  const s = text.toLowerCase()
  let len = 0
  const words = wantWords ? new Map() : null
  for (let i = 0; i < s.length;) {
    const c = s.charCodeAt(i)
    if (isCjk(c)) { len++; i++; continue }
    if (!isAlnum(c)) { i++; continue }
    let j = i
    while (j < s.length && isAlnum(s.charCodeAt(j))) j++
    len++
    if (words) { const k = s.slice(i, j); words.set(k, (words.get(k) ?? 0) + 1) }
    i = j
  }
  const tf = units.map((u) => {
    // 带连字符或下划线的词入库时既存整串也存零件，这里按整串找
    if (u.kind === 'w') return /[-_]/.test(u.key) ? Number(s.includes(u.key)) : u.forms.reduce((n, f) => n + (words.get(f) ?? 0), 0)
    let n = 0
    for (let at = s.indexOf(u.key); at !== -1; at = s.indexOf(u.key, at + 1)) n++
    return n
  })
  return { tf, len: Math.max(1, len) }
}

const saturate = (tf, norm) => (tf * (K1 + 1)) / (tf + K1 * norm)

/** 给候选行打分（只看这一行自己），返回和 rows 对齐的 [{ own, tf }]。 */
export function scoreOwn(rows, weights) {
  const wantWords = weights.units.some((u) => u.kind === 'w')
  const counted = rows.map((r) => countUnits(r.topic ? `${r.body} ${r.topic}` : String(r.body), weights.units, wantWords))
  const avg = counted.reduce((a, c) => a + c.len, 0) / Math.max(1, counted.length)
  return counted.map((c) => {
    const norm = 1 - B + (B * c.len) / avg
    return { own: c.tf.reduce((a, tf, i) => (tf > 0 ? a + weights.idf[i] * saturate(tf, norm) : a), 0), tf: c.tf }
  })
}

/** 一段文字里最能说明问题的那个词在哪儿，摘一小段时以它为准；一个都没有时返回 -1。text 要先转成小写。 */
export function bestSpot(text, weights) {
  const order = weights.units.map((_, i) => i).sort((a, b) => weights.idf[b] - weights.idf[a])
  for (const i of order) {
    const u = weights.units[i]
    if (u.kind === 'c' || /[-_]/.test(u.key)) {
      const at = text.indexOf(u.key)
      if (at >= 0) return at
      continue
    }
    const hit = new RegExp(`(?<![a-z0-9])(?:${u.forms.join('|')})(?![a-z0-9])`).exec(text)
    if (hit) return hit.index
  }
  return -1
}

/**
 * 加上前后文，写进每项的 score 和 relevant。entries 每项要有 { id, channel, ts, base, relevant, tf }；
 * adjacent(a, b) 回答「a 的下一条是不是就是 b」。
 * 自己一个词都没对上的行不会因为邻居好就冒出来：调用方只传有命中的行。
 */
export function addContext(entries, weights, adjacent) {
  const byChannel = new Map()
  for (const e of entries) {
    e.score = e.base
    if (!byChannel.has(e.channel)) byChannel.set(e.channel, [])
    byChannel.get(e.channel).push(e)
  }
  for (const list of byChannel.values()) {
    list.sort((a, b) => a.ts - b.ts || a.id - b.id)
    for (let i = 0; i < list.length;) {
      let j = i + 1
      while (j < list.length && list[j].ts - list[j - 1].ts <= SESSION_GAP_MS) j++
      scoreSession(list.slice(i, j), weights, adjacent)
      i = j
    }
  }
}

/** 同一段对话里命中的几行，按时间排好。 */
function scoreSession(group, weights, adjacent) {
  // 整段并起来当一篇算，词频照样饱和，并且按命中的行数当长度：热闹的群里几百条连着说，凑巧凑齐这些词很容易，
  // 不看长度的话，谁在那段里谁就占便宜
  const whole = weights.idf.reduce((a, idf, u) => a + idf * saturate(group.reduce((n, e) => n + e.tf[u], 0), group.length), 0)
  const relevant = group.some((e) => e.relevant)
  for (const e of group) {
    e.score += W_SESSION * whole
    // 自己只对上常见词，但同一段对话里有人说到了少见的词，也算够格
    e.relevant ||= relevant
  }
  for (let i = 1; i < group.length; i++) {
    const [a, b] = [group[i - 1], group[i]]
    if (!adjacent(a, b)) continue
    a.score += W_NEXT * b.base * adds(b, a, weights)
    b.score += W_PREV * a.base * adds(a, b, weights)
  }
}

/** 邻居对上的词里，有几成（按分量）是这一条自己没说到的。都说到了就不用邻居来补，免得两条说同样话的互相抬。 */
function adds(neighbour, row, weights) {
  let all = 0
  let fresh = 0
  weights.idf.forEach((idf, u) => {
    if (neighbour.tf[u] === 0) return
    all += idf
    if (row.tf[u] === 0) fresh += idf
  })
  return all > 0 ? fresh / all : 0
}

/**
 * 问现状的题（现在住哪）：对上的词差不多全的几条里，晚说的排前。
 * 按对上了多少词来分，不按总分：总分里有长短和前后文，同一件事的几次说法会差出很多。
 */
export function preferLatest(ranked) {
  const best = ranked.reduce((m, r) => Math.max(m, r.share), 0)
  const top = ranked.reduce((m, r) => Math.max(m, r.score), 0)
  const close = ranked.filter((r) => r.share >= best * LATEST_BAND).sort((a, b) => b.ts - a.ts)
  close.forEach((r, i) => { r.score = top * (1 + (close.length - i) * 0.001) })
}
