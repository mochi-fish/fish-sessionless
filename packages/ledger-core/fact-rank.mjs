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

export const EN_STOP_WORDS = new Set((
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
/** 问现状的词。「出现在哪」「发现在先」里的不是。 */
const NOW_WORDS_ZH = /(?:(?<![出发表体实呈])现在|目前|如今|眼下|这阵子|最新(?![款版]))的?|最近(?:一次)?(?![的几])/
/** 问的是有没有变过、那时候怎样、是哪一次：不能只给最新的。 */
const PAST_ZH = /过|先后|前后|哪些|哪几|以前|之前|从前|原来|曾|最早|第一|当时|当初|那[次天时年]|时候|几月|几号|多久|为什么|谁/
/** 问法里的零碎，不是要找的事。 */
const FILLER_ZH = /先后|前后|总共|一共|分别|到底|究竟/
const NOW_WORDS_EN = new Set(['now', 'currently', 'current', 'latest', 'nowadays'])
/** 单独一个字时没有意思的字。 */
export const WEAK_CHARS = new Set(Array.from('的了是在也就都和吗呢吧啊呀嘛啦着过把被让给向从到与及我你他她它们有个这那哪么不很还又再会能要去来上下里'))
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
/** 点了名的：别人说的、提到了这个人的，总分打这个折。先给他自己说的「我生日是三月五号」，再给别人说的「小林生日快乐」。 */
export const MENTIONED = 0.8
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
 * lone 是切词时夹在「的」「和」中间的单个字：小林的狗 里的「狗」没有两字组合可用，直接算一个。
 */
export function planQuestion(asked, runs, lone = []) {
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
      // 切词时句尾的「在」会被去掉，「小林现在怎么上班」切出来是「小林现」。「出现在哪里」切出来的「出现」不用补
      const full = /(?<![出发表体实呈])现$/.test(run) && asked.includes(`${run}在`) ? `${run}在` : run
      const parts = dropNow ? full.split(NOW_WORDS_ZH) : [run]
      if (parts.length > 1) latest = true
      for (const part of parts.flatMap((x) => x.split(FILLER_ZH))) if (part) addCjk(part)
    }
    for (const ch of lone) if (!WEAK_CHARS.has(ch)) singles.set(ch, { kind: 'c', key: ch, unless: [] })
    return { units: [...units.values()], singles: [...singles.values()], runs: kept }
  }
  let plan = build(true)
  // 去掉「最近」就什么都不剩（最近怎么样），那它自己就是要找的
  if (plan.units.length === 0 && plan.singles.length === 0) plan = build(false)
  // 只剩一个常用字的（去了吗、有吗）没有能计分的词，照关键词查
  if (plan.units.length === 0 && plan.singles.length === 0) return null
  return { ...plan, latest, still: chinese && words.length < runs.length && !PAST_ZH.test(asked) }
}

/** 哪些字没有着落：带着它的两字组合在看得见的行里一个都没有。hits 是 unitKey → 看得见的行数。 */
export function uncovered(plan, hits) {
  return plan.singles.filter((u) => !u.unless.some((pair) => hits.get(pair) > 0))
}

/** 常有人拿来当昵称、问句里又天天用的词。不挡的话，群里有人叫「今天」，每一句「今天吃什么」就都成了在问他。 */
const COMMON_WORDS = new Set((
  '今天 昨天 明天 前天 后天 今晚 昨晚 明晚 今年 去年 明年 早上 上午 中午 下午 晚上 半夜 周末 最近 现在 以前 以后 刚才 时间 ' +
  '大家 朋友 自己 别人 有人 我们 你们 他们 她们 咱们 群主 群友 管理员 机器人 你好 在吗 早安 晚安 谢谢 ' +
  '事情 东西 地方 名字 生日 工作 上班 吃饭 睡觉 喜欢 觉得 知道 可以 没有 不是 ai ok hi qq bot'
).split(' '))
const DECORATION = /[(（[【<《「『][^)）\]】>》」』]*[)）\]】>》」』]/g
const trimSymbols = (s) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/**
 * 说话人在问句里会叫什么：主人叫「主人」；群友叫昵称，昵称带着括号、表情的（小林(出差中)、小林🐟），去掉这些也算。
 * 一个字的、纯数字的、和常用词一样的不认。群友把昵称改成「主人」的也不认，免得他说的被当成主人说的。
 */
function namesOf(speaker) {
  if (speaker === 'owner') return ['主人']
  const nick = /^(?:member|guest|user):(.+)$/.exec(speaker)?.[1].trim().toLowerCase() ?? ''
  const bare = trimSymbols(nick.replace(DECORATION, ' ')) || trimSymbols(nick)
  return [...new Set([nick, bare])].filter((n) => [...n].length >= 2 && n !== '主人' && !/^\d+$/.test(n)
    && !EN_STOP_WORDS.has(n) && !COMMON_WORDS.has(n) && !ASKING_ZH.test(n))
}

const literal = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
/** 在一段小写的话里找名字。两头是字母、数字的要整词对上：jon 不在 jonathan 里。 */
const namePattern = (name) => new RegExp(
  `${/^[a-z0-9]/.test(name) ? '(?<![a-z0-9])' : ''}${literal(name)}${/[a-z0-9]$/.test(name) ? '(?![a-z0-9])' : ''}`, 'g')

/** 切中文词的，只建这一个。有的 Node 没带中文词表，切不出词来，那就不看词，字对上就算。 */
const WORDS = (() => {
  try {
    const it = new Intl.Segmenter('zh', { granularity: 'word' })
    return [...it.segment('主人早上')].map((w) => w.segment).join() === '主人,早上' ? it : null
  } catch { return null }
})()
/** 词尾带着「的了在是」的拆开：它会切出 公的、小安在 这样的词来。 */
const cutWords = (text) => [...WORDS.segment(text)].flatMap((w) => (/.[的了在是]$/u.test(w.segment) ? [w.segment.slice(0, -1), w.segment.at(-1)] : [w.segment]))
/** 看名字前后各几个字。再远的不影响这里怎么切。 */
const AROUND = 10
/** 常直接写在人名后面、前面的字。「小新家在哪」是小新的家，「小黑屋」不是小黑。 */
const AFTER_NAME = new Set('家人群住有没不去来回到上下想会要能该爱喜和跟给把被让叫请从对向比也还就都又才再最真常说讲问答好吗呢吧啊买卖吃喝玩用做写看听学考穿戴养带送拿放走跑换教')
const BEFORE_NAME = new Set('和跟给对问叫找让把被向比是像从到在替陪请说讲与及同约见等帮教')
/**
 * text 里从 from 到 to 的这个名字，是不是只是别的词的一截：主人公 里的「主人」，小雨伞 里的「小雨」。
 * 是就返回那个词，不是返回空的。只看中文，字母、数字归 namePattern 管。
 * 切词的不知道谁叫什么，「小七生日」会切成 小、七生、日。所以比两种切法：照它切的，和先把名字留出来再切两边的，词少的才是对的。
 * 一样多，就看留出名字以后挨着它的是不是一个完整的词，或者是常跟人名挨着的字。
 */
function partOf(text, from, to) {
  const joined = (i) => isCjk(text.charCodeAt(i - 1)) && isCjk(text.charCodeAt(i)) // 开头、结尾是 NaN，不算
  if (WORDS === null || (!joined(from) && !joined(to))) return ''
  let left = from
  let right = to
  while (from - left < AROUND && joined(left)) left--
  while (right - to < AROUND && joined(right)) right++
  const words = cutWords(text.slice(left, right))
  // 盖住名字的那几个词，连起来从 start 到 end
  let start = left
  let end = left
  for (const w of words) {
    if (end <= from) start = end
    end += w.length
    if (end >= to) break
  }
  if (start === from && end === to) return ''
  const before = cutWords(text.slice(left, from))
  const after = cutWords(text.slice(to, right))
  const more = before.length + 1 + after.length - words.length
  const beside = (start === from || before.at(-1).length > 1 || BEFORE_NAME.has(before.at(-1)))
    && (end === to || after[0].length > 1 || AFTER_NAME.has(after[0]))
  return more < 0 || (more === 0 && beside) ? '' : text.slice(start, end)
}

/** 说「我」。我们、我国、自我介绍、我的世界（游戏名）、i7、I/O 里的都不是在说自己。 */
const FIRST_PERSON = /(?<![自忘唯])我(?![们俩国]|的世界)|(?<![a-z0-9])(?:i|me|my|mine|myself)(?![a-z0-9/+-])/i
/** 引号里的「我」是别人的原话，指的不是问话的人。 */
const QUOTED = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/g
/** 你推荐过什么、what did you suggest：问的是对方说的，这时「我」不算数。 */
const YOU_SAID = /你(?:之前|上次|当时|刚才)?(?:说|讲|提|推荐|建议|告诉|给我|教|写|列|发)|(?<![a-z])(?:did you|you(?:'ve|'d| have| had)?(?: also| previously| just)? (?:said|say|told|mentioned|recommended|suggested|gave|provided|listed|shared|wrote|described|explained|advised))(?![a-z])/i

/**
 * 是在要建议：手机不耐用，有什么建议；any tips for my trip。「我」只是在说自己的情况，要找的是说过的那件事，谁说的都行。
 * 英文只认原形，suggested、recommended 说的是以前的事。
 */
const ADVICE = /(?<![a-z])(?:recommend(?:ations?)?|suggest(?:ions?)?|advice|advise|tips?|ideas?)(?![a-z])|(?:有什么|有没有|有啥|求|给我?[点些个几])[^，。,.？?]{0,6}(?:建议|推荐|主意|办法)|推荐(?:一下|[几个些点])|怎么办/i

/** 小写的问句里有没有这个人的名字，有哪几个。只看字，是不是真在叫他由 subjectOf 看。 */
export const namesIn = (text, speaker) => namesOf(speaker).filter((name) => text.includes(name) && namePattern(name).test(text))

/**
 * 问的是谁的事。speakers 是翻到的那些行的说话人；asker 是问话的人自己（「我」指谁），不知道就不给，「我」就不算数。
 * others 是看得见、可是一句都没翻到的人：有他们，长的名字才认得出来。点到的全是他们时，没有本人的话可以往前排，当成没点名。
 * 返回 { who: 说话人 → 问句里怎么叫他（「我」的是空的）, names: 这些人的名字，长的在前, words: 问句里只是带着这几个字的词 }；没点名就返回 null。
 */
export function subjectOf(asked, speakers, asker, others = []) {
  const text = asked.toLowerCase()
  const said = [...new Set([...speakers, ...others])].flatMap((speaker) => namesIn(text, speaker).map((name) => ({ speaker, name })))
  said.sort((a, b) => b.name.length - a.name.length)
  // 长的先认，那几个字不再给短的：「小林子喝什么」问的不是小林。长的看着只是别的词的一截时也不给，那是说不准，不是在问短的
  const called = new Set()
  const words = new Set()
  let rest = text
  for (const { name } of said) {
    rest = rest.replace(namePattern(name), (hit, at) => {
      const word = partOf(text, at, at + hit.length)
      if (word) words.add(word)
      else called.add(name)
      return '\n'.repeat(hit.length) // 占住原来的位置，后面的字还对得上 text
    })
  }
  const who = new Map()
  for (const { speaker, name } of said) if (called.has(name) && !who.has(speaker)) who.set(speaker, name)
  if (!speakers.some((speaker) => who.has(speaker))) who.clear()
  const names = [...new Set(said.filter((x) => who.has(x.speaker)).map((x) => x.name))]
  const plain = text.replace(QUOTED, ' ')
  if (asker && !who.has(asker) && FIRST_PERSON.test(plain) && !YOU_SAID.test(plain) && !ADVICE.test(plain)) who.set(asker, '')
  return who.size > 0 ? { who, names, words: [...words] } : null
}

const NAME_PIECE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,}|[a-z0-9_-]+/g

/**
 * 把名字从问句的片段里拿掉，剩下的是要找的事：「小林早上喝」剩「早上喝」。英文按整词拿，免得 al 把 also 切开。
 * words 是只带着这几个字的词，不切：「主人说主人公叫什么」里的 主人公。
 */
export function cutNames(runs, names, words = []) {
  const parts = names.flatMap((n) => n.match(NAME_PIECE) ?? [])
  if (parts.length === 0) return runs
  const cut = new RegExp([...words, ...parts].sort((a, b) => b.length - a.length).map(literal).join('|'), 'g')
  return runs.flatMap((run) => (isCjk(run.charCodeAt(0))
    ? run.replace(cut, (x) => (words.includes(x) ? x : '\n')).split('\n').filter(Boolean)
    : parts.includes(run) ? [] : [run]))
}

/**
 * 每个单位跟名字是什么关系：'name' 是名字自己；'edge' 是骑在名字边上的两字组合（「小林先」里的「林先」），不成词，不算分；
 * 其余是要找的事，记成 ''。topicRuns 是 cutNames 剩下的片段。
 */
export function nameParts(units, topicRuns, names) {
  const words = new Set(names.flatMap((n) => n.match(NAME_PIECE) ?? []))
  const own = (u) => (u.kind === 'c' ? names.some((n) => n.includes(u.key)) : words.has(u.key))
  const inTopic = (u) => topicRuns.some((run) => run.includes(u.key))
  return units.map((u) => (own(u) ? 'name' : u.kind === 'c' && u.key.length > 1 && !inTopic(u) ? 'edge' : ''))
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

/** 一行对上了哪几个单位（at 是它们的序号），占整个问句多少分量，够不够格列出来，算不算整句都对上。 */
export function judge(at, weights) {
  let hit = 0
  let strong = false
  let solid = false
  for (const i of at) {
    if (weights.idf[i] === 0) continue // 分量是 0 的是 without 去掉的
    hit += weights.idf[i]
    if (weights.rare[i]) strong = true
    if (weights.units[i].kind === 'w' || weights.units[i].key.length > 1) solid = true
  }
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
  const top = topScore(ranked)
  const close = newestClose(ranked)
  close.forEach((r, i) => { r.score = top * (1 + (close.length - i) * 0.001) })
}

/**
 * 点了名、没说「现在」的（小林住哪）：只把他本人最近说的一条提到最前，其余照旧。
 * 问的也可能是不会变的事（小林生日是哪天），后来顺口提到的要是全排到前面，说过答案的那条就被挤出去了。
 */
export function liftLatest(ranked, own) {
  const newest = newestClose(ranked).find(own)
  if (newest) newest.score = topScore(ranked) * 1.001
}

const topScore = (ranked) => ranked.reduce((m, r) => Math.max(m, r.score), 0)
/** 对上的词差不多一样全的几条，新的在前。 */
function newestClose(ranked) {
  const best = ranked.reduce((m, r) => Math.max(m, r.share), 0)
  return ranked.filter((r) => r.share >= best * LATEST_BAND).sort((a, b) => b.ts - a.ts)
}
