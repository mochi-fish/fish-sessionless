// 题从哪来。每套题都变成同一个样子：
//   [{ id, half, docs: [{ id, text, role, ts, sess }], qs: [{ id, q, gold: [doc 的 id], type }] }]
// 一项就是一个库。half 是 dev 还是 held：按先后隔一个分一个，调参只许看 dev。
//
// zh-state 是自己编的，随仓库带着。其余是别人公开的，仓库里不带，要自己下到 --data 指的目录里（README 里有地址）。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { zhState } from './zh-state.mjs'

const DAY = 86_400_000
const json = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'))
const uniq = (a) => [...new Set(a)]
const half = (i) => (i % 2 === 0 ? 'dev' : 'held')

/** LoCoMo：十段英文长聊天。whole 为真时一整段聊天算一条，否则一句算一条 */
function locomo(dir, whole) {
  return json(dir, 'locomo/data/locomo10.json').map((x, xi) => {
    const c = x.conversation
    const docs = []
    for (let n = 1; c[`session_${n}`]; n++) {
      const sess = `session_${n}`
      const ts = Date.UTC(2023, 0, 1) + n * 7 * DAY
      const lines = c[sess].map((t) => `${t.speaker} said, "${t.text}"`)
      if (whole) docs.push({ id: sess, text: lines.join('\n'), role: 'user', ts, sess })
      else c[sess].forEach((t, i) => docs.push({ id: t.dia_id, text: lines[i], role: t.speaker === c.speaker_a ? 'user' : 'assistant', ts: ts + i * 60_000, sess }))
    }
    const qs = x.qa.map((q, i) => {
      const said = (q.evidence ?? []).flatMap((e) => e.match(/D\d+:\d+/g) ?? [])
      return { id: `${x.sample_id}-${i}`, q: q.question, gold: uniq(whole ? said.map((e) => `session_${/D(\d+):/.exec(e)[1]}`) : said), type: String(q.category) }
    })
    return { id: x.sample_id, half: half(xi), docs, qs }
  })
}

const numbers = (o) => (typeof o === 'number' ? [o] : o !== null && typeof o === 'object' ? Object.values(o).flatMap(numbers) : [])

/** BEAM：和助手的长聊天，一条消息算一条 */
function beam(dir, size) {
  const base = join(dir, 'BEAM/chats', size)
  return readdirSync(base).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k, ki) => {
    const docs = json(base, k, 'chat.json').flatMap((b) => b.turns.flat().map((m) => (
      { id: String(m.id), text: String(m.content), role: m.role, ts: Date.UTC(2024, 0, 1) + m.id * 60_000, sess: `b${b.batch_number}` })))
    const qs = Object.entries(json(base, k, 'probing_questions/probing_questions.json')).flatMap(([type, list]) => list.map((q, i) => (
      { id: `${k}-${type}-${i}`, q: q.question, gold: uniq(numbers(q.source_chat_ids).map(String)), type })))
    return { id: k, half: half(ki), docs, qs }
  })
}

const PROFILE_ZH = { Protagonist: '姓名', Gender: '性别', Nickname: '昵称', Title: '头衔', Age: '年龄', Occupation: '职业', Nationality: '国籍', 'Physical Characteristics': '外貌特征', Hobbies: '爱好', Achievements: '成就', 'Ethnic Background': '种族背景', 'Education Background': '教育背景', Employer: '雇主', 'Awards and Role Models': '奖项和榜样' }

/** PerLTQA 中文：三十来个人物的生平和对话。混成一个库来翻，比一人一库难；一个人物的题归在同一半 */
function perltqa(dir) {
  const base = join(dir, 'perltqa/Dataset/zh')
  const memories = new Map(json(base, 'perltmem.json').map((m) => [m.profile.Protagonist, m]))
  const people = json(base, 'perltqa.json').flatMap((o) => Object.entries(o))
  const docs = []
  let day = Date.UTC(2022, 0, 1)
  for (const [name] of people) {
    const m = memories.get(name)
    // 每条都是单独的一件事，隔一天放一条：挨着放会被当成同一段聊天
    const put = (id, text) => docs.push({ id: `${name}/${id}`, text, role: 'user', ts: day += DAY, sess: `${name}/${id}` })
    for (const [k, v] of Object.entries(m.profile)) if (PROFILE_ZH[k]) put(`p:${k}`, `${name}的${PROFILE_ZH[k]}：${v}`)
    for (const [k, v] of Object.entries(m.social_relationship)) put(`s:${k}`, `${v['Supporting Characters']}（${v.Relationship}）：${v.Description}`)
    for (const [k, v] of Object.entries(m.events)) put(`e:${k}`, v.content)
    for (const [k, v] of Object.entries(m.dialogues)) put(`d:${k}`, Object.entries(v.contents).map(([d, l]) => `${d}\n${l.join('\n')}`).join('\n'))
  }
  const have = new Set(docs.map((d) => d.id))
  const out = ['dev', 'held'].map((h) => ({ id: h, half: h, docs, qs: [] }))
  people.forEach(([name, o], pi) => {
    const lists = [['p:', 'profile', o.profile], ...[['s:', 'social_relationship'], ['e:', 'events'], ['d:', 'dialogues']].map(([pre, k]) => [pre, k, Object.values(o[k] ?? {}).flat()])]
    for (const [pre, type, list] of lists) {
      for (const q of list) {
        const gold = uniq([...String(q['Reference Memory']).matchAll(/\w+(?:#\d+)?(?: [A-Za-z ]+)?/g)].map((x) => `${name}/${pre}${x[0]}`)).filter((x) => have.has(x))
        out[pi % 2].qs.push({ id: `${name}-${type}-${out[pi % 2].qs.length}`, q: q.Question, gold, type })
      }
    }
  })
  return out
}

/** LongMemEval S：五百题，每题自带五十来段聊天。答案按段给；turns 为真时一句一句地存，翻出来再归到段上 */
function longmemeval(dir, turns) {
  const file = ['longmemeval_s_cleaned.json', 'longmemeval_s.json'].find((f) => existsSync(join(dir, f)))
  // 本来就没答案的题（_abs）官方算分时跳过，这里一样
  return json(dir, file).filter((x) => !x.question_id.endsWith('_abs')).map((x, xi) => {
    const docs = x.haystack_sessions.flatMap((s, si) => {
      const sess = x.haystack_session_ids[si]
      const at = Date.parse(`${x.haystack_dates[si].replace(/\s*\(.*?\)\s*/, ' ').replaceAll('/', '-').replace(' ', 'T')}Z`)
      if (turns) return s.map((m, i) => ({ id: `${sess}#${i}`, text: m.content, role: m.role, ts: at + i * 60_000, sess }))
      // 官方的整段检索只放主人说的话
      return [{ id: sess, text: s.filter((m) => m.role === 'user').map((m) => m.content).join('\n'), role: 'user', ts: at, sess }]
    })
    return { id: x.question_id, half: half(xi), docs, qs: [{ id: x.question_id, q: x.question, gold: uniq(x.answer_session_ids), type: x.question_type }] }
  })
}

const LME = ['longmemeval_s_cleaned.json', 'longmemeval_s.json']
/** need 里有一个在，就有这套题。bySession：引擎给的是句子，按段算分 */
export const SETS = {
  'zh-state': { title: '中文状态题（自编）', k: 5, need: null, load: () => ['dev', 'held'].flatMap((h) => zhState(h).map((c) => ({ ...c, half: h }))) },
  locomo: { title: 'LoCoMo，按句', k: 5, need: ['locomo/data/locomo10.json'], load: (d) => locomo(d, false) },
  'locomo-session': { title: 'LoCoMo，按段', k: 5, need: ['locomo/data/locomo10.json'], load: (d) => locomo(d, true) },
  'beam-100k': { title: 'BEAM 100K', k: 8, need: ['BEAM/chats/100K'], load: (d) => beam(d, '100K') },
  'perltqa-zh': { title: 'PerLTQA 中文', k: 5, need: ['perltqa/Dataset/zh/perltqa.json'], load: perltqa },
  longmemeval: { title: 'LongMemEval S，整段存', k: 5, need: LME, load: (d) => longmemeval(d, false) },
  'longmemeval-turns': { title: 'LongMemEval S，按句存', k: 5, need: LME, bySession: true, load: (d) => longmemeval(d, true) },
}

export const available = (name, dir) => SETS[name].need === null || (dir !== undefined && SETS[name].need.some((f) => existsSync(join(dir, f))))
