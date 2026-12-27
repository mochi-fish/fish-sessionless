import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clean, squash } from './text.mjs'

// 每一场的场记：一行一条，放在 shows/ 里。控制台的场次列表、回看、搜索、复盘、观众都从这里来。
// 录音在同名的文件夹里，一句一个 WAV，只留最近几场。

const VERSION = 1 // tally 改了就加一，旧的统计会重算
const PAGE = 400
const minuteOf = (from, at) => Math.max(0, Math.floor((Date.parse(at) - from) / 60_000))
const paid = new Set(['gift', 'guard', 'sc'])

/** 场记 → 统计。边播边加，和播完以后重算的一样。 */
export function createTally() {
  const t = {
    start: undefined, end: undefined, rehearsal: false, handoff: '',
    said: 0, chars: 0, lost: 0, blocked: 0, mutes: 0, orders: 0, yuan: 0, enters: 0, likes: 0,
    events: { chat: 0, gift: 0, guard: 0, sc: 0, mc: 0 }, fake: 0, fakeChat: 0,
    // 名字是观众起的，别碰到对象自带的那几个
    people: Object.create(null), // 名字 → { chat, yuan }
    minutes: {}, // 第几分钟 → [念了几句, 几条弹幕]
    use: { talk: undefined, game: undefined }, // { n, in, cached, out, ms, peak, window, model }
    tools: Object.create(null), goals: [], deaths: 0, fails: 0,
    first: [], // 每句的首音，毫秒
    reply: [], // 从递给她到第一句念出来，毫秒
    segments: [], silences: [], // { at, ms }
  }
  let from
  let asked = new Map()
  let quietSince
  const bump = (at, i) => { (t.minutes[minuteOf(from, at)] ??= [0, 0])[i]++ }
  const person = name => t.people[name] ??= { chat: 0, yuan: 0 }
  const silence = at => {
    if (quietSince === undefined) return
    const ms = Date.parse(at) - Date.parse(quietSince)
    if (ms >= 30_000) t.silences = [...t.silences, { at: quietSince, ms }].sort((a, b) => b.ms - a.ms).slice(0, 5)
  }
  const take = {
    start(e) { t.start = e.at; from = Date.parse(e.at); t.rehearsal = e.rehearsal === true; t.handoff = e.handoff ?? ''; quietSince = e.at },
    stop(e) { silence(e.at); quietSince = undefined },
    say(e) {
      t.said++
      t.chars += [...e.text].length
      bump(e.at, 0)
      silence(e.at)
      quietSince = e.at
      if (e.firstMs !== undefined) t.first.push(e.firstMs)
      if (asked.has(e.turn)) { t.reply.push(Date.parse(e.at) - asked.get(e.turn)); asked.delete(e.turn) }
    },
    ask(e) { if (e.lane === 'talk') { asked.set(e.turn, Date.parse(e.at)); if (asked.size > 50) asked.delete(asked.keys().next().value) } },
    event(e) {
      t.events[e.kind] = (t.events[e.kind] ?? 0) + 1
      if (e.fake) { t.fake++; if (e.kind === 'chat') t.fakeChat++; return }
      if (e.kind === 'mc') return
      bump(e.at, 1)
      const p = person(e.user)
      if (paid.has(e.kind)) { p.yuan += e.yuan ?? 0; t.yuan += e.yuan ?? 0 } else p.chat++
    },
    crowd(e) { t.enters += e.enters; t.likes += e.likes },
    lost() { t.lost++ }, blocked() { t.blocked++ }, order() { t.orders++ }, fail() { t.fails++ },
    mute(e) { t.mutes++; silence(e.at); quietSince = undefined },
    resume(e) { quietSince = e.at },
    step(e) {
      const u = t.use[e.lane] ??= { n: 0, in: 0, cached: 0, out: 0, ms: 0, peak: 0 }
      u.n++
      u.in += e.in ?? 0; u.cached += e.cached ?? 0; u.out += e.out ?? 0; u.ms += e.ms ?? 0
      u.peak = Math.max(u.peak, e.in ?? 0)
      u.model = e.model ?? u.model
      u.window = e.window ?? u.window
    },
    tool(e) {
      const x = t.tools[e.name] ??= { n: 0, failed: 0, ms: 0, max: 0 }
      x.n++; x.ms += e.ms; x.max = Math.max(x.max, e.ms)
      if (!e.ok) x.failed++
    },
    goal(e) { t.goals.push({ at: e.at, ability: e.ability, status: e.status, text: e.text }) },
    death() { t.deaths++ },
    segment(e) { t.segments.push({ at: e.at, title: e.title, minutes: e.minutes, by: e.by }) },
  }
  return {
    stats: t,
    add(e) {
      from ??= Date.parse(e.at)
      t.start ??= e.at
      t.end = e.at
      if (Object.hasOwn(take, e.type)) take[e.type](e)
    },
  }
}

/** 列表里一行要的 */
const brief = ({ start, end, rehearsal, said, events, fake, yuan, use }) => ({
  start, end, said, yuan, chat: events.chat, tokens: Object.values(use).reduce((n, u) => n + (u ? u.in + u.out : 0), 0),
  rehearsal: rehearsal || fake > 0 && fake >= events.chat + events.sc + events.guard + events.gift,
})

export function wav(pcm, rate) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm])
}

/** 搜一条时看哪些字 */
const wordsOf = e => [e.user, e.text, e.name, e.args, e.title, e.note, e.think, e.answer].filter(Boolean).join(' ')

export function createArchive(directory, { keepSounds = 5 } = {}) {
  const dir = join(directory, 'shows')
  const meta = new Map() // id → { title, size, v, stats }
  let live // 正在播的：{ id, entries, tally, title }
  const writing = new Set() // 还在写的录音
  let loaded // 最近看的那一场，翻页时不用反复读盘
  const file = id => join(dir, id + '.jsonl')
  const known = id => typeof id === 'string' && /^[\w-]+$/.test(id) && (id === live?.id || existsSync(file(id)))
  const need = id => { if (!known(id)) throw new Error('没有这一场。') }
  const ids = () => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => f.slice(0, -6)).sort().reverse() : []

  async function entriesOf(id) {
    if (id === live?.id) return live.entries
    const { size } = statSync(file(id))
    if (loaded?.id === id && loaded.size === size) return loaded.entries
    const entries = []
    for (const line of (await readFile(file(id), 'utf8')).split('\n')) {
      // 断电时最后一行可能只写了半截
      try { const e = JSON.parse(line); if (e?.at && e.type) entries.push(e) } catch { /* 跳过 */ }
    }
    loaded = { id, size, entries }
    return entries
  }
  const save = (id, m) => writeFile(join(dir, id + '.json'), JSON.stringify(m), { mode: 0o600 })
  async function metaOf(id) {
    if (id === live?.id) return { title: live.title, stats: live.tally.stats }
    const { size } = statSync(file(id))
    let m = meta.get(id)
    if (!m) { try { m = JSON.parse(await readFile(join(dir, id + '.json'), 'utf8')) } catch { m = {} } }
    if (m.v !== VERSION || m.size !== size) {
      const tally = createTally()
      for (const e of await entriesOf(id)) tally.add(e)
      m = { title: m.title, v: VERSION, size, stats: tally.stats }
      await save(id, m)
    }
    meta.set(id, m)
    return m
  }
  const titleOf = (id, { title, stats }) => title || clean(stats.handoff, 24) || clean(stats.segments[0]?.title, 24) || clean(stats.goals[0]?.text, 24) || '直播'
  async function each(fn) {
    const out = []
    // 刚开场还没落盘的也算
    for (const id of new Set([...live ? [live.id] : [], ...ids()])) {
      // 有一场坏了不耽误看别的
      try { out.push(await fn(id, await metaOf(id))) } catch { /* 跳过 */ }
    }
    return out
  }
  /** 真直播里她念过的话，一场一组，新的在前。彩排的、正在播的、主人代说的不算 */
  const saidShows = async () => (await each(async (id, m) => brief(m.stats).rehearsal || id === live?.id ? [] : (await entriesOf(id)).filter(e => e.type === 'say' && e.by !== 'owner'))).filter(s => s.length)

  return {
    get live() { return live && { id: live.id, title: titleOf(live.id, { title: live.title, stats: live.tally.stats }), stats: live.tally.stats, total: live.entries.length, entries: live.entries } },
    begin(title) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const id = new Date().toISOString().replace(/[:.]/g, '-')
      live = { id, title: clean(title, 40), entries: [], tally: createTally() }
      // 录音占地方：连这一场在内只留最近几场的
      const old = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && /^\d{4}-[\dTZ-]+$/.test(d.name)).map(d => d.name).sort().reverse()
      for (const name of old.slice(Math.max(0, keepSounds - 1))) rmSync(join(dir, name), { recursive: true, force: true })
      return id
    },
    /** 记一条。写不进盘就抛 */
    add(entry) {
      if (!live) return
      const line = { at: new Date().toISOString(), ...entry }
      live.entries.push(line)
      live.tally.add(line)
      appendFileSync(file(live.id), JSON.stringify(line) + '\n', { mode: 0o600 })
      return line
    },
    async end() {
      if (!live) return
      const { id, title, tally } = live
      live = undefined
      await Promise.allSettled(writing)
      if (!existsSync(file(id))) return
      const m = { title, v: VERSION, size: statSync(file(id)).size, stats: tally.stats }
      meta.set(id, m)
      await save(id, m)
    },
    /** 一场里她自己说出口的，和这场是不是彩排 */
    async spoken(id) {
      need(id)
      const m = await metaOf(id)
      return { said: (await entriesOf(id)).filter(e => e.type === 'say' && e.by !== 'owner').map(e => e.text), title: titleOf(id, m), rehearsal: brief(m.stats).rehearsal }
    },
    /** 最近的真直播里她回观众的话，匀着挑一些；凑够三场、够数就不往前翻。玩游戏时的念叨看不出脾气，太短的「好呀」看不出是谁，都不要 */
    async sayings(count = 60) {
      const found = new Set()
      let used = 0
      for (const id of ids()) {
        if (used >= 3 && found.size >= count || used >= 10) break
        const entries = await metaOf(id).then(m => id === live?.id || brief(m.stats).rehearsal ? [] : entriesOf(id)).catch(() => []) // 有一场坏了不耽误看别的
        const replies = new Set(entries.filter(e => e.type === 'ask' && e.guest && !e.game).map(e => e.turn))
        // 早先的场记没写是哪一轮：弹幕来了以后几秒到二十几秒里说的，多半是在回它
        const asked = entries.some(e => e.guest)
        const chats = asked ? [] : entries.filter(e => e.type === 'event' && e.kind !== 'mc' && !e.fake).map(e => Date.parse(e.at))
        const soon = e => { const at = Date.parse(e.at); return chats.some(c => at - c >= 4_000 && at - c <= 22_000) }
        const lines = entries.filter(e => e.type === 'say' && e.by !== 'owner' && (asked ? replies.has(e.turn) : soon(e))).map(e => e.text.trim()).filter(t => [...t].length >= 8)
        if (!lines.length) continue
        used++
        for (const line of lines) found.add(line)
      }
      const all = [...found]
      return all.length <= count ? all : Array.from({ length: count }, (_, i) => all[Math.floor(i * all.length / count)])
    },
    /**
     * 按字面翻以前的场：她念过的话里，和问题相同的字最多、又最少见的几处，连前后两句一起。彩排不翻，那里面多是试出来的话。
     * 返回写好的几行，没有就是空的
     */
    async recall(question, places = 6) {
      // 两个字一组地比。一个英文词、一个数算一组：拆开的话，提到同一个长英文名的段落会全排到前面
      const pairs = text => new Set([
        ...text.normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g) ?? [],
        ...squash(text).split(/[a-z0-9]+/).flatMap(run => { const s = [...run]; return s.slice(1).map((c, i) => s[i] + c) }),
      ])
      const want = pairs(question)
      const shows = await saidShows()
      const seen = new Map() // 一组字 → 在多少句里出现过
      const all = shows.flatMap((lines, show) => lines.map((e, i) => {
        const hit = [...pairs(e.text)].filter(p => want.has(p))
        for (const p of hit) seen.set(p, (seen.get(p) ?? 0) + 1)
        return { show, i, hit }
      }))
      const best = all.filter(x => x.hit.length).map(x => ({ ...x, score: x.hit.reduce((n, p) => n + Math.log(all.length / seen.get(p) + 1), 0) })).sort((a, b) => b.score - a.score)
      const picked = []
      for (const x of best) {
        if (picked.length === places) break
        if (!picked.some(p => p.show === x.show && Math.abs(p.i - x.i) <= 4)) picked.push(x)
      }
      return picked.map(({ show, i }) => {
        const part = shows[show].slice(Math.max(0, i - 2), i + 3)
        return `- ${part[0].at.slice(0, 10)}：${part.map(e => e.text).join('')}`
      }).join('\n')
    },
    list: () => each((id, m) => ({ id, title: titleOf(id, m), live: id === live?.id, ...brief(m.stats) })),
    async rename(id, title) {
      need(id)
      title = clean(title, 40)
      if (id === live?.id) { live.title = title; return }
      const m = { ...await metaOf(id), title }
      meta.set(id, m)
      await save(id, m)
    },
    /** 一页场记。after：第几条以后的；before：第几条以前的；around：第几条前后；time：某个时刻前后。都不写就是最后一页 */
    async feed(id, { after, before, around, time } = {}) {
      need(id)
      const all = await entriesOf(id)
      if (time !== undefined) { const i = all.findIndex(e => e.at >= time); around = i < 0 ? all.length : i }
      let from
      if (after !== undefined) from = after
      else if (before !== undefined) from = Math.max(0, before - PAGE)
      else if (around !== undefined) from = Math.max(0, Math.min(around, all.length) - PAGE / 2)
      else from = Math.max(0, all.length - PAGE)
      const to = before !== undefined ? Math.max(0, Math.min(before, all.length)) : Math.min(all.length, from + PAGE)
      return { total: all.length, around, entries: all.slice(from, to).map((e, i) => ({ i: from + i, ...e })) }
    },
    async find(id, q) {
      need(id)
      q = clean(q, 100).toLowerCase()
      if (!q) return { total: 0, hits: [] }
      const hits = []
      let total = 0
      for (const [i, e] of (await entriesOf(id)).entries()) {
        const text = wordsOf(e)
        const at = text.toLowerCase().indexOf(q)
        if (at < 0) continue
        total++
        if (hits.length < 200) hits.push({ i, at: e.at, type: e.type, lane: e.lane, text: text.slice(Math.max(0, at - 20), at + 60) })
      }
      return { total, hits }
    },
    async review(id) {
      need(id)
      const m = await metaOf(id)
      const all = ids()
      // 和上一场比。彩排和正式的不放在一起比
      const mine = brief(m.stats).rehearsal
      let previous
      for (const other of all.slice(all.indexOf(id) + 1)) {
        const o = await metaOf(other).catch(() => undefined)
        if (o && brief(o.stats).rehearsal === mine) { previous = { id: other, title: titleOf(other, o), stats: o.stats }; break }
      }
      return { id, title: titleOf(id, m), live: id === live?.id, ...brief(m.stats), stats: m.stats, previous }
    },
    /** 各场的观众合在一起。只有名字能认，改了名字就是两个人 */
    async viewers() {
      const people = new Map()
      await each((id, { stats }) => {
        for (const [name, { chat, yuan }] of Object.entries(stats.people)) {
          const p = people.get(name) ?? { name, chat: 0, yuan: 0, shows: 0, last: stats.start, first: stats.start }
          p.chat += chat; p.yuan += yuan; p.shows++
          if (stats.start < p.first) p.first = stats.start
          if (stats.start > p.last) p.last = stats.start
          people.set(name, p)
        }
      })
      return [...people.values()].sort((a, b) => b.chat - a.chat || b.yuan - a.yuan).slice(0, 500)
    },
    /** 各场的用量 */
    usage: () => each((id, m) => ({ id, title: titleOf(id, m), start: m.stats.start, use: m.stats.use })),
    async keep(n, pcm, rate) {
      if (!live || keepSounds < 1) return
      const to = join(dir, live.id)
      mkdirSync(to, { recursive: true, mode: 0o700 })
      const job = writeFile(join(to, n + '.wav'), wav(pcm, rate), { mode: 0o600 })
      writing.add(job)
      try { await job } finally { writing.delete(job) }
    },
    /** 有录音的是哪几句 */
    sounds(id) { need(id); const to = join(dir, id); return existsSync(to) ? readdirSync(to).filter(f => /^\d+\.wav$/.test(f)).map(f => f.slice(0, -4)) : [] },
    async sound(id, n) {
      need(id)
      if (!/^\d+$/.test(n)) return
      return readFile(join(dir, id, n + '.wav')).catch(() => undefined)
    },
  }
}
