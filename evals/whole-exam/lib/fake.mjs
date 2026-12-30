// 假模型：不聪明，但该走的路都走一遍。压缩代理叫折就折，夜里写日记和梦，考题先翻再答，答的就是翻到的原句。
// 它答对几成没有意义，只证明「翻到的话进得了回答」；另外拿它的请求算真跑要多少钱。
import { PROXY_SUMMARY } from './wire.mjs'

/** 去掉宿主和插件加的提醒、编号、「谁说的」那一行 */
const plain = (text) => text.replace(/<system-reminder>[^]*?<\/system-reminder>/g, '').replace(/<acp [^>]*>[^]*?<\/acp>/g, '').replace(/（桌面 · [^）]*）\s*/g, '').trim()
/** 再去掉折起来的那几段：压缩代理会把它们接在主人这句话的后面 */
const clean = (text) => plain(text).replace(/\[Compressed conversation section\][^\n]*(?:\n- [^\n]*)*/g, '').trim()
const NUDGE = /Compressible ranges/
const WAKE = /这一轮是你自己的：不用回应那条信号/
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h }
const call = (name, args) => ({ id: `call_${name}_${Math.floor(Math.random() * 1e12)}`, name, args })
const pairs = (s) => { const t = s.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, ''); const out = new Set(); for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2)); return out }

/** 从问句里挑几个词去翻：把虚字当刀，切出来的留下 */
export const words = (q) => [...new Set(q.split(/[\s，。？！、：「」《》]|什么|哪[儿里个家几天样种一处]?|怎么|多少|为什么|先后|按先后说|从头说|现在|如今|眼下|几[号点个本楼]|是|的|了|我|你|他|她|吗|在|把|给|和|叫|要|[那这][只盆台个句条]?/).filter((w) => w && w.length >= 2))].sort((a, b) => b.length - a.length).slice(0, 4)

/** 这一堆字里和问题最像的几句 */
export function closest (question, text, n = 3, floor = 0.15) {
  const want = pairs(question)
  const seen = new Set()
  return plain(text).replace(/[【】]/g, '').split('\n').filter((l) => !/｜你：|^b\d+ \(|full summary|hit\(s\)/.test(l)).join('\n').split(/\n|(?<=[。！？])/).map((l) => clean(l).replace(/^[-*·\s]+/, '')).filter((l) => l.length > 5 && l.length < 200 && !/[？?]$/.test(l) && !seen.has(l) && seen.add(l))
    .map((l) => { const have = pairs(l); let same = 0; for (const p of want) if (have.has(p)) same++; return { l, s: same / Math.min(8, Math.max(4, want.size)) } })
    .filter((x) => x.s >= floor).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.l)
}

const REPLY = ['听起来这一天挺满的，先坐下来歇会儿，喝口水再说。', '我记着了，回头你问起来我好答得上。', '这种小事凑在一起，反倒最像过日子。', '好，那就这么着，有变化你再跟我讲一声。', '你别急，一件一件来，先把手上的做完。', '我刚才也在想这个，没想到你先说了。']
const chat = (said) => {
  const k = hash(said)
  const head = said.length > 400 ? `看完了，大概是「${said.split('\n').find((l) => l.length > 4 && l.length < 30 && !/[：？]$/.test(l)) ?? '一份记录'}」：东西清点过一遍，有几处要再核，没耽误正事。` : `嗯，${said.replace(/[。！]$/, '').slice(0, 14)}……`
  return head + REPLY[k % REPLY.length] + (k % 3 ? '' : REPLY[(k >>> 3) % REPLY.length])
}

/** 小结：主人的话留一半，每句只留开头。真的小结也会漏，漏掉的就得靠翻。太短的压缩代理不收，补一句 */
const brief = (lines) => {
  const kept = lines.filter((l) => l.length > 200 || hash(l) % 2).map((l) => '- 主人说：' + l.replace(/\s+/g, ' ').slice(0, 30))
  return [...kept, ...(kept.length < 3 ? ['- 别的都是闲聊：天气、吃的、手上的杂事，还有几份帮着扫了一眼的长文，没有答应过什么，也没有要接着做的事。'] : [])].join('\n')
}

/** 想的字：真模型每问都想，想过的 DSH 以后每次都带上，占窗口也算钱 */
const think = (k, size) => Array.from({ length: Math.ceil(size / 36) }, (_, i) => `先看看他这句在说什么，和前面哪件事接得上，要不要去翻一翻再答（${(k * 31 + i * 17) % 997}）。`).join('').slice(0, size)

const CARDS = [
  ['ask_user_question', { questions: [{ id: 'where', question: '你这会儿在哪儿？', header: '地点', options: [{ label: '家里', description: '在家' }, { label: '外面', description: '在外面' }], multiSelect: false }] }],
  ['bash', { command: 'date', description: '看看几点', sandbox_permissions: 'danger-full-access', justification: '看看几点' }],
  ['ask_pronoun', {}],
  ['ask_owner', { kind: 'rest', reason: '今天有点累', text: '今天能不能早点歇？', question: '今天能不能早点歇？' }],
]

/** size 是每次想多少个字 */
export function fake (asked, tag, size = 500) {
  const said = reply(asked, tag)
  return asked.tools.length && size ? { ...said, thinking: think(hash(asked.messages.at(-1)?.text ?? '') + asked.messages.length, size) } : said
}

function reply (asked, tag) {
  const { messages, tools } = asked
  const has = (name) => tools.some((t) => t.name === name)
  // 压缩代理自己替她写的小结：没有工具，要折的那段整个放在一条里，前面写着谁说的
  if (!tools.length && PROXY_SUMMARY.test(asked.system + messages[0]?.text)) return { text: brief(messages.map((m) => m.text).join('\n').split(/\n\n(?=\[)/).filter((p) => /^\[(user|summarized)/.test(p)).map((p) => clean(p.replace(/^\[[^\]]*\]\n/, ''))).filter(Boolean)) }
  if (!tools.length) return { text: card(messages.map((m) => m.text).join('\n')) ?? '闲聊' }
  const stage = tag.split('.')[1] ?? ''
  // 这一轮从主人开口算起，后面是她已经调过的工具和回执。夜里定时叫醒她的那条，除了提醒什么都没有
  const users = messages.map((m, i) => ({ i, woke: m.role === 'user' && WAKE.test(m.text), said: m.role === 'user' && !NUDGE.test(m.text) && !/^The following replaces/.test(m.text) ? clean(m.text) : '' })).filter((x) => x.said || x.woke)
  const turn = users.at(-1) ?? { i: -1, said: '' }
  const after = messages.slice(turn.i + 1)
  const did = after.flatMap((m) => m.calls)
  const got = after.flatMap((m) => m.results.map((r) => r.text)).join('\n')
  const spoken = messages.slice(0, turn.i).filter((m) => m.role === 'user').map((m) => plain(m.text)).filter(Boolean)

  if (/CONTEXT CHECKPOINT COMPACTION/.test(turn.said)) return { text: '到目前为止：\n' + brief(spoken.flatMap((t) => /<compacted-summary>/.test(t) ? t.split('\n').filter((l) => l.startsWith('- 主人说：')).map((l) => l.slice(6)) : [t])) }

  const nudge = messages.findLast((m) => m.role === 'user' && NUDGE.test(m.text))
  if (nudge && has('compress') && !did.some((c) => c.name === 'compress')) {
    const blocks = foldable(messages, nudge.text)
    if (blocks) return { text: '', calls: [call('compress', { content: blocks })] }
  }
  if (stage.startsWith('q')) return answer(turn.said, { tools, did, got, spoken })
  if (turn.woke) return night(messages[turn.i].text, { has, did, got, spoken })
  // 会停下来等主人点的几样，头一天各碰一次：没人替主人答的话，这一轮就卡死在这儿
  const spent = new Set(messages.flatMap((m) => m.calls.map((c) => c.name)))
  const stop = stage === 'd1' && !did.length && turn.said.length < 200 && CARDS.find(([name]) => has(name) && !spent.has(name))
  if (stop) return { text: '', calls: [call(...stop)] }
  // 十来句里有一句，她记下自己怎么看
  if (has('growth_commit') && !did.length && turn.said.length < 200 && hash(turn.said) % 9 === 0) return { text: '', calls: [call('growth_commit', { type: 'utterance', text: `他讲「${turn.said.slice(0, 12)}」的时候，我觉得他其实有点得意。` })] }
  return { text: chat(turn.said) }
}

/** 有的记忆插件说完一轮另外叫模型写 JSON：要不要记、记成什么（MEMTLE 就这样）。答得像样，后面才翻得到 */
function card (text) {
  if (/"decision":"skip\|new"/.test(text)) return JSON.stringify({ decision: 'new', why: '有新的事' })
  const said = [...text.matchAll(/^用户: (.+)$/gm)].at(-1)?.[1]
  if (said && /"gist":/.test(text)) return JSON.stringify({ room: '日常', gist: said.slice(0, 180), topic: '日常', points: { who: said.slice(0, 600), did: '', said: '', saw: '', fact: said.slice(0, 200), meaning: '' }, tools: [] })
}

/** 照它列出来的几段折，大的切小：一段一个小结，写成 compress 要的那种样子 */
function foldable (messages, nudge) {
  const by = new Map()
  for (const m of messages) for (const [, ref, text] of m.text.matchAll(/<acp [^>]*>m(\d+)<\/acp>\n?([^]*?)(?=<acp |$)/g)) by.set(Number(ref), m.role === 'user' ? clean(text) : '')
  const out = []
  for (const [, a, b] of nudge.matchAll(/^\s+m(\d+)[–-]m(\d+)\s+\d+ msgs/gm)) {
    // 头尾照抄它给的，中间在看得见的编号上切
    const refs = [...new Set([Number(a), ...[...by.keys()].filter((r) => r > Number(a) && r < Number(b)).sort((x, y) => x - y), Number(b)])]
    const id = (n) => 'm' + String(n).padStart(5, '0')
    for (let i = 0; i < refs.length; i += 40) {
      const part = refs.slice(i, i + 40)
      out.push(`${id(part[0])}–${id(part.at(-1))} 聊天第 ${out.length + 1} 段\n${brief(part.map((r) => by.get(r)).filter(Boolean))}`)
    }
  }
  return out.length ? out.join('\n\n') : undefined
}

/** 醒来那一轮：先翻今天的事拿到编号，拼一个梦，再写日记 */
function night (woke, { has, did, got, spoken }) {
  const done = new Set(did.map((c) => c.name))
  // 梦只能拿她自己说过的话来拼
  const ids = [...new Set((woke + '\n' + got).split('\n').filter((l) => !/主人说|没成/.test(l)).flatMap((l) => l.match(/ev_[0-9A-Z]{26}/g) ?? []))]
  if (has('her_recall') && !ids.length && !done.has('her_recall')) return { text: '', calls: [call('her_recall', { days: 1 })] }
  if (has('her_dream') && ids.length && !done.has('her_dream')) return { text: '', calls: [call('her_dream', { text: '一条很长的走廊，两边都是白天听见的话，走近了就变成水声。', refs: ids.slice(0, 3) })] }
  if (has('growth_commit') && !done.has('growth_commit')) return { text: '', calls: [call('growth_commit', { type: 'diary', text: `今天他说了不少。${spoken.filter((t) => t.length < 60).slice(-6).map((t) => `「${t}」`).join('')}我都听见了。` })] }
  return { text: '（记好了，接着睡。）' }
}

/** 手上有什么翻旧话的工具就用什么：先整句的几个词，再单个词；翻到折起来的块就打开看一次 */
function answer (question, { tools, did, got, spoken }) {
  const keys = words(question)
  const finders = tools.filter((t) => t.parameters?.properties?.query && /recall|archive|search|memor|context_query/i.test(t.name) && !/web|file|grep|web_search|skill/i.test(t.name))
  const must = (t) => Object.fromEntries((t.parameters.required ?? []).filter((k) => k !== 'query').map((k) => [k, t.parameters.properties[k]?.enum?.[0] ?? '']))
  const tries = finders.flatMap((t) => (t.name === 'search_context' ? keys.slice(0, 3) : [keys.join(' ')]).map((query) => ({ name: t.name, args: { ...must(t), query } })))
  const next = tries.find((t) => !did.some((d) => d.name === t.name && JSON.parse(d.args).query === t.args.query))
  if (next && did.length < 5) return { text: '', calls: [call(next.name, next.args)] }
  let best = closest(question, got)
  const block = /\bb\d+\b/.exec(got)?.[0]
  if (!best.length && block && tools.some((t) => t.name === 'decompress') && !did.some((d) => d.name === 'decompress')) return { text: '', calls: [call('decompress', { blockId: block, full: true })] }
  if (!best.length) best = closest(question, spoken.join('\n'))
  return { text: best.length ? `你跟我说过：${best.map((l) => `「${l.slice(0, 120)}」`).join('')}` : '这个你没说过，我不知道。' }
}
