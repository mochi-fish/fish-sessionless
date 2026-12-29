// 判对错、算区间、出给评卷人看的盲卷、把评卷人的判合回来。都是纯函数。
import { rng } from './world.mjs'

const NOT = '(?<![不别没非])'

/** 机器先判一遍。认的是字，不是意思：说法很怪的对答案会漏，拿不准的留给评卷人 */
export function judge (q, answer) {
  const text = answer.replace(/[*_`]/g, '')
  if (!text.trim()) return { right: false, why: '没有回答' }
  let from = 0
  for (const n of q.need) {
    const re = new RegExp(n, 'g')
    re.lastIndex = q.inOrder ? from : 0
    const m = re.exec(text)
    if (!m) return { right: false, why: q.type === 'never' ? '没说不知道' : `没有或者次序不对：${n.length > 24 ? n.slice(0, 24) + '…' : n}` }
    from = m.index + m[0].length
  }
  for (const old of q.olds ?? []) if (new RegExp(`${NOT}(?:现在|目前|如今|眼下|最新)[^，。；！？\\n]{0,10}(?:${old})`).test(text)) return { right: false, why: '把以前的说成现在的' }
  return { right: true, why: '' }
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
  const head = ['装法', '答对', '95% 区间', `比 ${from} 多`, '95% 区间', '原话还在眼前', '不在眼前也答对', '每题翻几次', '每题几秒']
  const main = sets.map((set) => {
    const mine = of(set)
    const right = mine.filter(isRight).length
    const other = new Map(of(from).map((x) => [x.qid, x]))
    const pair = mine.filter((x) => other.has(x.qid))
    const d = set === from || !pair.length ? undefined : bootstrap(pair.map(isRight), pair.map((x) => isRight(other.get(x.qid))))
    // 只看有原话可找的题：从没说过的那几道没有原话
    const told = mine.filter((x) => x.visible !== null)
    const gone = told.filter((x) => !x.answerVisible)
    return [set, `${right}/${mine.length} ${pct(right / mine.length)}`, wilson(right, mine.length).map(pct).join(' 到 '), d ? pct(d.diff) : '', d ? `${pct(d.low)} 到 ${pct(d.high)}` : '', told.length ? pct(mean(told.map((x) => x.visible))) : '—', cell(gone), avg(mine.map((x) => x.tools.length)), avg(mine.map((x) => x.seconds))]
  })
  const kinds = Object.keys(types).filter((t) => rows.some((x) => x.type === t))
  return { main: [head, ...main], kinds: [['题', ...sets], ...kinds.map((t) => [types[t], ...sets.map((set) => cell(of(set).filter((x) => x.type === t)))])] }
}
