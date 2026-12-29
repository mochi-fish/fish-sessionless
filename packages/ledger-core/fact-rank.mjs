// fact-rank.mjs —— searchFacts 的排序：同一批候选行里，谁更像答案（零依赖、纯计算，不碰数据库）。
//
// 为什么单独一层：FTS5 的 bm25() 只看一行自己。聊天里的答案经常是「问句在上一条、答句在下一条」，
// 一句话里只剩一两个能对上的词；整段聊的是同一件事时，旁边几条也在说它。这里在 bm25 的基础上加三样：
//   1. 英文按词干算（painted / painting / paints 是一个词），整句英文提问时不数 what / did / the 这类词；
//   2. 上一条、下一条对得上时，这一条跟着加分；
//   3. 同一段对话整体对得上时，段里的每一条都加分。
//
// 调用方只传读者看得见的行，看不见的邻居不会加分。

const EN_STOP_WORDS = new Set((
  'a an the and or but if then of to in on at by for with from about as into is are was were be been being am ' +
  'do does did doing have has had having i you he she it we they me him her us them my your his its our their mine yours ' +
  'this that these those there here what which who whom whose when where why how can could will would shall should may might must ' +
  'not no so than too very just also up out over again any some such only own same s t d ll re ve m ' +
  'don didn doesn isn wasn weren aren hasn haven hadn won wouldn couldn shouldn'
).split(' '))

/** 英文词达到这个数才当成整句提问；短的关键词串（the who / it 部门）原样查。 */
const EN_SENTENCE_WORDS = 4
/** 中文里带这些才算在提问；「滑雪板打蜡预约」再长也是关键词，对不全就该说没有。 */
const ASKING_ZH = /[?？]|什么|怎么|哪|谁|吗|呢|几[点个次时岁天年月号]|多少|多久|多大|为何|如何|是否|有没有|是不是/
/** 问现状的词。 */
const NOW_WORDS_ZH = /现在|目前|如今|眼下|最近|这阵子|最新/
const NOW_WORDS_EN = new Set(['now', 'currently', 'current', 'latest', 'nowadays'])
/** 单独一个字时没有意思的字。 */
const WEAK_CHARS = new Set(Array.from('的了是在也就都和吗呢吧啊呀嘛啦着过把被让给向从到与及我你他她它们有个这那哪么不很还又再会能要去来上下里'))
/** 词干至少这么长才拿去做前缀召回；再短会把整个词表都带出来。 */
const MIN_PREFIX = 3

const K1 = 1.2
const B = 0.75
/** 上一条的分占得比下一条多：人先问、后答，答句常常不再重复问句里的词。 */
const W_PREV = 0.7
const W_NEXT = 0.4
const W_SESSION = 0.6
/** 整句提问时，一行至少要对上一个「少见」的词：出现在库里不到这个比例（或不超过两行）的才算。 */
const RARE_SHARE = 0.135
/** 或者对上的词加起来有整个查询的这么多分量。 */
const MIN_SHARE = 0.2
/** 对上的词到最全那条的这个比例，才算和它说的是同一件事。 */
const LATEST_BAND = 0.75
/** 同频道里隔得比这久就算另一段对话。 */
const SESSION_GAP_MS = 3_600_000
/** 只给 bm25 最靠前的这么多条细算；排在后面的保持 bm25 的顺序，接在它们后面。 */
export const RANK_ROWS = 400

const isCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)
const isAlnum = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x7a)
const hasVowel = (s) => /[aeiouy]/.test(s)

/** 轻量英文词干。只求同一个词的几种写法落到同一个键上，不求是真词。 */
export function stemEn(word) {
  let s = word
  if (s.length <= 3 || /\d/.test(s)) return s
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y'
  else if (s.endsWith('sses')) s = s.slice(0, -2)
  else if (s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1)
  if (s.endsWith('ied') && s.length > 4) s = s.slice(0, -3) + 'y'
  else {
    for (const suf of ['ing', 'ed']) {
      if (!s.endsWith(suf) || s.length <= suf.length + 2 || !hasVowel(s.slice(0, -suf.length))) continue
      s = s.slice(0, -suf.length)
      if (/([^aeiouylsz])\1$/.test(s)) s = s.slice(0, -1)
      break
    }
  }
  for (const [from, to] of [['ational', 'ate'], ['ization', 'ize'], ['ation', 'ate'], ['ment', ''], ['ness', ''], ['ful', ''], ['ly', '']]) {
    if (s.endsWith(from) && s.length - from.length >= 3) { s = s.slice(0, -from.length) + to; break }
  }
  if (s.endsWith('e') && s.length > 3) s = s.slice(0, -1)
  if (s.endsWith('y') && s.length > 3) s = s.slice(0, -1) + 'i'
  return s
}

/**
 * 把查询拆成计分单位：中文按相邻两字（单字查询按单字），英文和数字按词。
 * raw 是原来的查询，runs 是 parseFactQuery 切好的片段（问句里的「什么时候」之类已经去掉了），dfOf(unit) 是库里含它的行数。
 */
export function queryUnits(raw, runs, dfOf) {
  const words = runs.filter((r) => !isCjk(r.charCodeAt(0)))
  const hollow = words.filter((w) => EN_STOP_WORDS.has(w)).length
  // 全是虚词时照原样查：the who 也可能是乐队名
  const english = words.length >= EN_SENTENCE_WORDS && hollow > 0 && (hollow < words.length || words.length < runs.length)
  const chinese = ASKING_ZH.test(raw)
  const units = new Map()
  const kept = []
  let latest = false
  const add = (u) => {
    const id = `${u.kind}:${u.key}`
    if (!units.has(id)) units.set(id, { ...u, df: dfOf(u) })
    return units.get(id)
  }
  const addCjk = (run) => {
    kept.push(run)
    if (run.length === 1) { add({ kind: 'c', key: run }); return }
    const covered = new Set()
    for (let i = 0; i + 1 < run.length; i++) {
      if (add({ kind: 'c', key: run.slice(i, i + 2) }).df > 0) { covered.add(i); covered.add(i + 1) }
    }
    // 整句里总有字只落在跨词的两字组合上（住在哪 / 起住大连 里的「住」），没着落的字单独算
    if (!chinese) return
    for (let i = 0; i < run.length; i++) if (!covered.has(i) && !WEAK_CHARS.has(run[i])) add({ kind: 'c', key: run[i] })
  }
  for (const run of runs) {
    if (!isCjk(run.charCodeAt(0))) {
      if (english && NOW_WORDS_EN.has(run)) latest = true
      if (english && EN_STOP_WORDS.has(run)) continue
      kept.push(run)
      add({ kind: 'w', key: stemEn(run), word: run })
    } else if (chinese) {
      // 「现在」问的是哪一次说的算数，不是要找写着「现在」的那句
      const parts = run.split(NOW_WORDS_ZH)
      if (parts.length > 1) latest = true
      for (const part of parts) if (part) addCjk(part)
    } else addCjk(run)
  }
  return { units: [...units.values()].filter((u) => u.df > 0), runs: kept, sentence: english || chinese, latest }
}

/** 一个计分单位的 FTS5 写法。英文用前缀把别的词形也捞出来，捞多了的由 scoreRows 按词干筛掉。 */
export function unitFts(unit) {
  if (unit.kind === 'c') {
    const hex = [...unit.key].map((ch) => ch.charCodeAt(0).toString(16))
    return hex.length === 1 ? `u${hex[0]}` : `b${hex[0]}_${hex[1]}`
  }
  const word = `w_${unit.word.replace(/[-_]/g, '')}`
  // 词干末尾的 i 是从 y 变来的（study → studi），原文里两种都有，前缀取到它前面
  const prefix = unit.key.replace(/i$/, '')
  return prefix.length >= MIN_PREFIX && /^[a-z]+$/.test(prefix) ? `(${word} OR w_${prefix}*)` : word
}

/** 一行里每个单位出现几次，外加长度（中文按字、英文按词）。 */
function countUnits(text, units, wantWords) {
  const s = text.toLowerCase()
  const tf = new Array(units.length).fill(0)
  let len = 0
  const words = wantWords ? new Map() : null
  for (let i = 0; i < s.length;) {
    const c = s.charCodeAt(i)
    if (isCjk(c)) { len++; i++; continue }
    if (!isAlnum(c)) { i++; continue }
    let j = i
    while (j < s.length && isAlnum(s.charCodeAt(j))) j++
    len++
    if (words) { const k = stemEn(s.slice(i, j)); words.set(k, (words.get(k) ?? 0) + 1) }
    i = j
  }
  units.forEach((u, n) => {
    if (u.kind === 'w') {
      // 带连字符或下划线的词入库时既存整串也存零件，这里按整串找
      tf[n] = /[-_]/.test(u.word) ? (s.includes(u.word) ? 1 : 0) : (words.get(u.key) ?? 0)
      return
    }
    for (let at = s.indexOf(u.key); at !== -1; at = s.indexOf(u.key, at + 1)) tf[n]++
  })
  return { tf, len: Math.max(1, len) }
}

const saturate = (tf, norm) => (tf * (K1 + 1)) / (tf + K1 * norm)

/**
 * 给候选行打分，返回和 rows 对齐的 [{ own, share, relevant, tf, idf }]；share 是对上的词占整个查询多少分量，relevant 说这一行够不够格当整句提问的结果。
 * total 是库里的总行数。
 */
export function scoreOwn(rows, units, total) {
  const wantWords = units.some((u) => u.kind === 'w')
  const counted = rows.map((r) => countUnits(r.topic ? `${r.body} ${r.topic}` : String(r.body), units, wantWords))
  const avg = counted.reduce((a, c) => a + c.len, 0) / Math.max(1, counted.length)
  const n = Math.max(total, rows.length)
  const df = units.map((u) => Math.min(n, u.df))
  const idf = df.map((d) => (d > 0 ? Math.log(1 + (n - d + 0.5) / (d + 0.5)) : 0))
  const rare = df.map((d) => d > 0 && d <= Math.max(2, n * RARE_SHARE))
  const mass = idf.reduce((a, x) => a + x, 0) || 1
  return counted.map((c) => {
    const norm = 1 - B + (B * c.len) / avg
    let own = 0
    let hit = 0
    let strong = false
    c.tf.forEach((tf, i) => {
      if (tf === 0) return
      own += idf[i] * saturate(tf, norm)
      hit += idf[i]
      if (rare[i]) strong = true
    })
    const share = hit / mass
    return { own, share, relevant: strong || share >= MIN_SHARE, tf: c.tf, idf }
  })
}

/**
 * 加上前后文，写进每项的 score 和 relevant。entries 每项要有 { id, channel, ts, base, relevant, tf, idf }；
 * adjacent(a, b) 回答「a 的下一条是不是就是 b」。
 * 自己一个词都没对上的行不会因为邻居好就冒出来：调用方只传有命中的行。
 */
export function addContext(entries, adjacent) {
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
      scoreSession(list.slice(i, j), adjacent)
      i = j
    }
  }
}

/** 同一段对话里命中的几行，按时间排好。 */
function scoreSession(group, adjacent) {
  // 整段并起来当一篇算，词频照样饱和
  const whole = group[0].idf.reduce((a, idf, u) => a + idf * saturate(group.reduce((n, e) => n + e.tf[u], 0), 1), 0)
  const relevant = group.some((e) => e.relevant)
  for (const e of group) {
    e.score += W_SESSION * whole
    // 自己只对上常见词，但同一段对话里有人说到了少见的词，也算够格
    e.relevant ||= relevant
  }
  for (let i = 1; i < group.length; i++) {
    const [a, b] = [group[i - 1], group[i]]
    if (!adjacent(a, b)) continue
    a.score += W_NEXT * b.base
    b.score += W_PREV * a.base
  }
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
