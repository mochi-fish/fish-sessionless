// 一种装法从头考到尾：过六天日子，每天重开、夜里让她自己醒一次，再从同一份家里分批考。
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Home, jsonl, readJson, sleep } from './host.mjs'
import { judge } from './score.mjs'
import { at } from './world.mjs'

/** 到顶了，或者一直失败：存好的都在，--resume 接着跑 */
export class Halt extends Error {}

export async function runSet ({ kit, id, set, dir, gateway, world, model, window, batch, resume, say = () => {} }) {
  const file = join(dir, 'state.json')
  const old = resume ? readJson(file) : undefined
  // 没装完就断了的也从头装：装到一半的家接不上
  const ready = old?.installSeconds !== undefined
  if (!ready) rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const state = ready ? old : { day: 0, batches: 0, nights: [], failures: [] }
  const keep = () => writeFileSync(file, JSON.stringify(state, null, 1))
  const home = new Home({ kit, id, set, dir, model, window })
  const answers = join(dir, 'answers.jsonl')
  const mine = (tag) => gateway.rows.filter((r) => r.tag === tag)
  let bad = 0
  /** 一轮没说完整：先记账。到顶了马上停，连着三轮都不行也停 */
  const check = (where, r) => {
    if (gateway.stopped) throw new Halt(gateway.stopped)
    if (r.end.reason === 'completed') { bad = 0; return }
    state.failures.push({ tag: now, where, reason: r.end.reason, detail: r.end.detail })
    if (++bad >= 3) throw new Halt(`${where} 连着三轮没说完：${r.end.detail}`)
  }
  let now
  const boot = async (tag) => {
    now = tag
    // 上次走到一半的这一段从头来，那时没说完的也不算了
    state.failures = state.failures.filter((f) => f.tag !== tag)
    gateway.begin(tag)
    await home.boot(gateway.url, tag)
    if (home.stuck.length) state.stuck = home.stuck
  }

  try {
    if (!ready) {
      const t0 = Date.now()
      await home.install()
      home.save('day-0')
      state.installSeconds = Math.round((Date.now() - t0) / 1000)
      keep()
      say(`${id} 装好了，${state.installSeconds} 秒`)
    } else if (state.day < world.days) home.restore(`day-${state.day}`)

    for (let day = state.day + 1; day <= world.days; day++) {
      const tag = `${id}.d${day}`
      home.setClock(at(day, '08:55'))
      await boot(tag)
      for (const m of world.messages.filter((x) => x.day === day)) {
        home.setClock(at(day, m.hm))
        check(`第 ${day} 天 ${m.hm}`, await home.say(m.text))
      }
      // 说完话人不会马上关机：等后台的活（写记忆卡、建索引）做完再停
      for (const end = Date.now() + 120_000; gateway.quiet(id) < 3000 && Date.now() < end;) await sleep(200)
      if (set.who === 'fish' && day <= world.nights) {
        const night = await home.night(gateway, `${id}.n${day}`, at(day, '21:40'))
        check(`第 ${day} 天夜里`, { end: night })
        state.nights.push({ day, ...night })
      } else await home.stop()
      home.save(`day-${day}`)
      state.day = day
      state.folds = folds(gateway, id, home.read())
      // 先记账再删前一天的：断在中间也总有一份能接
      keep()
      home.drop(`day-${day - 1}`)
      say(`${id} 第 ${day} 天过完，问了模型 ${gateway.rows.filter((r) => r.tag.startsWith(id + '.')).length} 次，折了 ${state.folds.times} 次`)
    }

    const last = `day-${world.days}`
    for (let b = state.batches; b * batch < world.questions.length; b++) {
      const tag = `${id}.q${b}`
      home.restore(last)
      home.setClock(at(world.days + 1, '10:00'))
      await boot(tag)
      const rows = []
      for (const [k, q] of world.questions.slice(b * batch, (b + 1) * batch).entries()) {
        home.setClock(at(world.days + 1, '10:00') + k * 180_000)
        let seen
        const found = new Set()
        gateway.watch.set(tag, (prompt, asked) => {
          const i = asked.messages.findLastIndex((m) => m.role === 'user' && m.text.includes(q.q))
          if (i < 0) return
          seen ??= look(q, prompt, asked)
          for (const n of foundBy(q, asked.messages.slice(i + 1))) found.add(n)
        })
        const from = mine(tag).length
        const r = await home.say(q.q)
        // 答完了后台可能还在问（写记忆卡、写小结），等它回来，账才算在这一题上
        for (const end = Date.now() + 120_000; gateway.quiet(id) < 300 && Date.now() < end;) await sleep(100)
        gateway.watch.delete(tag)
        check(`考 ${q.id}`, r)
        const used = mine(tag).slice(from)
        const { right, why } = judge(q, r.text)
        const sum = (k) => used.reduce((n, x) => n + x.usage[k], 0)
        rows.push({
          set: id, qid: q.id, type: q.type, question: q.q, truth: q.truth, rubric: q.rubric, days: q.days, answer: r.text, auto: right, why,
          visible: q.told.length ? seen?.told ?? 0 : null, answerVisible: q.told.length ? seen?.answer ?? false : null,
          tools: used.flatMap((x) => x.calls), found: [...found], asked: used.length, seconds: Math.round(r.ms / 100) / 10,
          usage: { hit: sum('hit'), miss: sum('miss'), out: sum('out') }, usd: used.reduce((n, x) => n + x.usd, 0),
        })
      }
      await home.stop()
      for (const x of rows) appendFileSync(answers, JSON.stringify(x) + '\n')
      state.batches = b + 1
      keep()
      say(`${id} 考完第 ${b + 1} 批，到这儿对了 ${jsonl(answers).filter((x) => x.auto).length}/${jsonl(answers).length}`)
    }
  } finally {
    await home.stop()
    keep()
  }
  return { state, answers: jsonl(answers) }
}

/** 问的那一刻，请求里还看得见多少：told 是原话留了几成，answer 是答案那几个字还在不在（小结里提到也算） */
function look (q, prompt, asked) {
  const talk = prompt.slice(JSON.stringify(asked.tools).length)
  // 问题自己和选项里带着的字不算
  const rest = talk.replaceAll(q.q, '')
  const told = q.told.filter((t) => rest.includes(t)).length / q.told.length
  // 哪天说的、要算的，答案不会原样写在哪儿，只能看原话
  return { told, answer: told === 1 || (!['when', 'cross', 'taste'].includes(q.type) && q.need.every((n) => new RegExp(n).test(rest))) }
}

/** 哪个工具把原话翻出来了：问完以后的回执里有那句原话 */
function foundBy (q, after) {
  const name = new Map(after.flatMap((m) => m.calls.map((c) => [c.id, c.name])))
  return after.flatMap((m) => m.results).filter((r) => q.told.some((t) => r.text.includes(t))).map((r) => name.get(r.id) ?? '?')
}

/** 折了几次：DSH 自己压的看会话里的记录，模型用 compress 折的看回执，压缩代理替她折的看它为写小结问了几次 */
export function folds (gateway, id, events) {
  const mine = gateway.rows.filter((r) => r.tag.startsWith(id + '.'))
  const dsh = events.filter((e) => e.type === 'compaction/summary').length
  const compress = mine.reduce((n, r) => n + r.folded, 0)
  const proxy = mine.filter((r) => r.proxied).length
  return { times: dsh + compress + proxy, dsh, compress, proxy }
}
