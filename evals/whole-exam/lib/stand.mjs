// 一种装法从头考到尾：过六天日子，每天重开、夜里让她自己醒一次，再从同一份家里分批考。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Home, jsonl, readJson, sleep } from './host.mjs'
import { judge, lineGap } from './score.mjs'
import { SIGNS } from './sets.mjs'
import { at, daysIn } from './world.mjs'

/** 到顶了，或者一直失败：存好的都在，--resume 接着跑 */
export class Halt extends Error {}

/** 工具根本没到她手上：再来几次也一样 */
export class Lame extends Error {}

/** 去翻东西的工具。调完它们以后说的才是回答，之前的「我没印象，翻一下」不是 */
const FINDER = /recall|archive|search|decompress|diary|person|people|stance|work|query|context|history|memor|grep|glob|read|bash|fetch|subagent|skill/i
/** 会在后台接着跑的 */
const LATER = /subagent|bash|job/
const TRIES = 3

export async function runSet ({ kit, id, set, dir, run, gateway, world, model, window, batch, resume, say = () => {} }) {
  const file = join(dir, 'state.json')
  const old = resume ? readJson(file) : undefined
  // 没装完就断了的也从头装：装到一半的家接不上
  const ready = old?.installSeconds !== undefined
  if (!ready) rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const state = ready ? old : { day: 0, batches: 0, nights: [], failures: [], signs: {}, again: 0 }
  const keep = () => writeFileSync(file, JSON.stringify(state, null, 1))
  const home = new Home({ kit, id, set, dir, run, model, window })
  const answers = join(dir, 'answers.jsonl')
  const mine = (tag) => gateway.rows.filter((r) => r.tag === tag)
  const quiet = async (ms) => { for (const end = Date.now() + 120_000; gateway.quiet(id) < ms && Date.now() < end;) await sleep(100) }
  let now
  let bad = 0
  /** 一轮没说完整：先记账。到顶了马上停，连着三轮都不行也停 */
  const check = (where, r) => {
    if (gateway.stopped) throw new Halt(gateway.stopped)
    if (gateway.wrong.has(now)) throw new Error(gateway.wrong.get(now))
    if (r.end.reason === 'completed') { bad = 0; return }
    state.failures.push({ tag: now, where, reason: r.end.reason, detail: r.end.detail })
    if (++bad >= 3) throw new Halt(`${where} 连着三轮没说完：${r.end.detail}`)
  }
  const begin = (tag) => {
    now = tag
    // 上次走到一半的这一段从头来，那时没说完的也不算了
    state.failures = state.failures.filter((f) => f.tag !== tag)
    gateway.begin(tag)
  }
  const boot = async (tag) => {
    begin(tag)
    await home.boot(gateway.url, tag)
    if (home.stuck.length) throw new Error(`有插件没跑起来：${home.stuck.map((x) => `${x.name} ${x.error}`).join('；')}`)
  }
  /** 一天或者一批题。出了岔子就回到开头那份家，再来两次；录好的回答还能用，翻到考卷的、打转的才连回答也不要 */
  const stage = async (from, tags, work) => {
    for (let go = 1; ; go++) {
      home.restore(from)
      const nights = state.nights.length
      try { return await work(go) } catch (err) {
        await home.stop()
        state.nights.length = nights
        if (gateway.stopped) throw new Halt(gateway.stopped)
        if (err instanceof Halt || err instanceof Lame || go >= TRIES) throw err
        for (const tag of tags) if (gateway.wrong.has(tag)) gateway.forget(tag)
        state.again = (state.again ?? 0) + 1
        say(`${tags[0]} 出了岔子，从头再来：${String(err.message).split('\n')[0]}`)
      }
    }
  }

  try {
    await home.stop() // 上次被硬杀的话，家里可能还有没退的
    if (!ready) {
      const t0 = Date.now()
      await home.install()
      home.save('day-0')
      state.installSeconds = Math.round((Date.now() - t0) / 1000)
      keep()
      say(`${id} 装好了，${state.installSeconds} 秒`)
    } else if (!home.installed() && (state.day < world.days || state.batches * batch < world.questions.length)) {
      // 临时目录被清过：插件重装一遍，日子从快照里接
      await home.install()
      say(`${id} 的家不在了，重装了一遍`)
    }

    for (let day = state.day + 1; day <= world.days; day++) {
      const tag = `${id}.d${day}`
      await stage(`day-${day - 1}`, [tag, `${id}.n${day}`], async () => {
        const before = traces(home, set)
        home.setClock(at(day, '08:55'))
        await boot(tag)
        for (const [k, m] of world.messages.filter((x) => x.day === day).entries()) {
          home.setClockOn(at(day, m.hm))
          check(`第 ${day} 天 ${m.hm}`, await home.say(m.text))
          // 说完头一句就查工具和代理，别等花了一天的钱才发现；账本要到晚上才看得出
          if (!k) alive({ signs: {} }, set, undefined, traces(home, set), mine(tag))
        }
        // 说完话人不会马上关机：等后台的活（写记忆卡、建索引）做完再停
        await quiet(3000)
        if (set.who === 'fish' && day <= world.nights) {
          begin(`${id}.n${day}`)
          const night = await home.night(gateway, now, Math.max(at(day, '21:40'), home.now()))
          check(`第 ${day} 天夜里`, { end: night })
          state.nights.push({ day, reason: night.reason, diary: night.diary, dream: night.dream })
        } else await home.stop()
        alive(state, set, before, traces(home, set), gateway.rows.filter((r) => r.tag === tag || r.tag === `${id}.n${day}`))
      })
      home.save(`day-${day}`)
      state.day = day
      state.folds = folds(gateway, id, home.read())
      // 先记账再删前一天的：断在中间也总有一份能接
      keep()
      home.drop(`day-${day - 1}`)
      say(`${id} 第 ${day} 天过完，问了模型 ${gateway.rows.filter((r) => r.tag.startsWith(id + '.')).length} 次，折了 ${state.folds.times} 次`)
    }

    // 写到一半断了的那批不算：只留考完了的那几批
    const counted = new Set(world.questions.slice(0, state.batches * batch).map((q) => q.id))
    let rows = jsonl(answers).filter((x) => counted.has(x.qid))
    for (let b = state.batches; b * batch < world.questions.length; b++) {
      const tag = `${id}.q${b}`
      const part = world.questions.slice(b * batch, (b + 1) * batch)
      const got = await stage(`day-${world.days}`, [tag], async (go) => {
        const before = traces(home, set)
        home.setClock(at(world.days + 1, '10:00'))
        await boot(tag)
        const list = []
        for (const [k, q] of part.entries()) {
          home.setClockOn(at(world.days + 1, '10:00') + k * 180_000)
          list.push(await one(q, tag, go))
        }
        await home.stop()
        // 题少的那批，账本不一定轮得到记，只查工具和代理
        alive(state, set, part.length < 6 ? undefined : before, traces(home, set), mine(tag))
        return list
      })
      rows = [...rows, ...got]
      writeFileSync(answers, rows.map((x) => JSON.stringify(x) + '\n').join(''))
      state.batches = b + 1
      keep()
      say(`${id} 考完第 ${b + 1} 批，到这儿对了 ${rows.filter((x) => x.auto).length}/${rows.length}`)
    }
    // 考完了，家在快照里还有一份；临时目录里的不留，免得别的装法翻到
    await home.stop()
    rmSync(run, { recursive: true, force: true })
    return { state, answers: rows }
  } finally {
    await home.stop()
    keep()
  }

  async function one (q, tag, go) {
    let seen
    const found = new Set()
    gateway.watch.set(tag, (prompt, asked) => {
      if (!asked.tools.length) return // 起标题、写小结的，不是在答题
      const i = asked.messages.findLastIndex((m) => m.role === 'user' && m.text.includes(q.q))
      if (i < 0) return
      seen ??= look(q, prompt, asked)
      for (const n of foundBy(q, asked.messages.slice(i + 1))) found.add(n)
    })
    const from = mine(tag).length
    const r = await home.say(q.q)
    // 答完了后台可能还在问（写记忆卡、写小结、帮手还没回来），等它们停下，账才算在这一题上
    await quiet(r.tools.some((n) => LATER.test(n)) ? 5000 : 300)
    gateway.watch.delete(tag)
    // 没说完整的不能当成她不记得：这一批从头再来。来了几次都这样，就按说出来的判，记在没说完整的里
    check(`考 ${q.id}`, r)
    if (r.end.reason !== 'completed' && go < TRIES) throw new Error(`考 ${q.id} 没说完：${r.end.detail}`)
    // 窗口挤到头时，压缩代理会把主人刚说的这句也折进小结里，她就看不见问的是什么。这也是这种装法的真实水平，照判，另外数出来
    const lost = !seen
    seen ??= { told: 0, answer: false }
    const said = [...r.said, ...home.later(r)]
    const words = (list) => list.map((e) => e.text).filter((t) => t?.trim()).join('\n')
    const answer = words(said)
    const final = words(said.slice(said.findLastIndex((e) => e.calls?.some((c) => FINDER.test(c.name))) + 1)) || answer
    const verdict = judge(q, final)
    const used = mine(tag).slice(from)
    const sum = (k) => used.reduce((n, x) => n + x.usage[k], 0)
    return {
      set: id, qid: q.id, type: q.type, question: q.q, truth: q.truth, rubric: q.rubric, days: q.days, answer, ...(final !== answer && { final }),
      auto: verdict.right, why: verdict.why, ...(lost && { lost }), doubt: verdict.doubt || r.end.reason !== 'completed' || judge(q, answer).right !== verdict.right,
      visible: q.told.length ? seen.told : null, answerVisible: q.told.length ? seen.answer : null,
      tools: used.flatMap((x) => x.calls), found: [...found], asked: used.length, seconds: Math.round(r.ms / 100) / 10,
      usage: { hit: sum('hit'), miss: sum('miss'), out: sum('out') }, usd: used.reduce((n, x) => n + x.usd, 0),
    }
  }
}

const pairs = (s) => { const t = s.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, ''); return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2))) }
/** 有没有一句话讲的是同一件事（字对得上四成），而且带着答案 */
const retold = (talk, told, has) => {
  const want = pairs(told)
  return talk.split(/\n|(?<=[。！？；])/).some((l) => { const have = pairs(l); let n = 0; for (const p of want) if (have.has(p)) n++; return n >= want.size * 0.4 && has(l) })
}

/** 问的那一刻，请求里还看得见多少：told 是原话留了几成，answer 是答案还在不在，换了说法写进小结里的也算 */
export function look (q, prompt, asked) {
  // 工具的说明、每条前面的编号和字数、问题自己带的字，都不算
  const talk = prompt.slice(JSON.stringify(asked.tools).length).replace(/<acp [^>]*>/g, '').replaceAll(q.q, '')
  const told = q.told.filter((t) => talk.includes(t)).length / q.told.length
  const all = (list) => list.every((p) => new RegExp(p).test(talk))
  const kept = () => {
    if (q.trace) return all(q.trace)
    if (q.type === 'when') return retold(talk, q.told[0], (l) => daysIn(l).some((d) => d.day === q.day))
    if (q.people) return retold(talk, q.told[0], (l) => new RegExp(q.need[0]).test(l))
    if (q.line) return lineGap(q.line, talk) <= 2
    return all(q.need)
  }
  return { told, answer: told === 1 || (q.told.length > 0 && kept()) }
}

/** 哪个工具把原话翻出来了：问完以后的回执里有那句原话 */
function foundBy (q, after) {
  const name = new Map(after.flatMap((m) => m.calls.map((c) => [c.id, c.name])))
  return after.flatMap((m) => m.results).filter((r) => q.told.some((t) => r.text.includes(t))).map((r) => name.get(r.id) ?? '?')
}

const signsOf = (set) => ({ ...Object.fromEntries(set.plugins.filter((p) => SIGNS[p]).map((p) => [p, SIGNS[p]])), ...(set.signs && { [set.title]: set.signs }) })

/** 每个插件自己的账里现在有几行 */
function traces (home, set) {
  return Object.fromEntries(Object.entries(signsOf(set)).filter(([, s]) => s.file).map(([name, { file: [path, mark] }]) => {
    const at = join(home.home, path)
    const files = !existsSync(at) ? [] : statSync(at).isDirectory() ? readdirSync(at, { recursive: true }).filter((f) => f.endsWith('.jsonl')).map((f) => join(at, f)) : [at]
    return [name, files.reduce((n, f) => n + readFileSync(f, 'utf8').split(mark).length - 1, 0)]
  }))
}

/** 装了的是不是真的在干活。有一个没有，这种装法的数就不能信，不出 */
export function alive (state, set, before, after, rows) {
  const asked = rows.filter((r) => r.status === 200 && r.tools.length)
  const dead = []
  let lame = false
  for (const [name, s] of Object.entries(signsOf(set))) {
    const mark = state.signs[name] ??= {}
    const want = [...s.tools ?? [], ...(set.fish?.tools ? s.handed ?? [] : [])]
    const lack = want.filter((t) => !asked.length || !asked.every((r) => r.tools.includes(t)))
    if (want.length) mark.tools = want.length - lack.length + '/' + want.length
    if (lack.length) { lame = asked.length > 0; dead.push(`${name} 的工具没到她手上：${lack.join('、')}`) }
    if (s.via) {
      const past = asked.filter((r) => r.via).length
      mark.via = (mark.via ?? 0) + past
      if (past < asked.length || !asked.length) dead.push(`${asked.length} 次里有 ${asked.length - past} 次没经过 ${name}`)
    }
    if (s.file) {
      mark.lines = after[name]
      if (before && after[name] <= before[name]) dead.push(`${name} 的账一行没多（${s.file[0]}）`)
    }
  }
  if (dead.length) throw new (lame ? Lame : Error)('插件装着但没在干活：' + dead.join('；'))
}

/** 折了几次：DSH 自己压的看会话里的记录，模型用 compress 折的看回执，压缩代理替她折的看它为写小结问了几次 */
export function folds (gateway, id, events) {
  const mine = gateway.rows.filter((r) => r.tag.startsWith(id + '.'))
  const dsh = events.filter((e) => e.type === 'compaction/summary').length
  const compress = mine.reduce((n, r) => n + r.folded, 0)
  const proxy = mine.filter((r) => r.proxied).length
  return { times: dsh + compress + proxy, dsh, compress, proxy }
}
