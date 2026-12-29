// drift-scanner.mjs —— 零外部模型、100% 确定性的离线状态失步查证与常驻最小地图生成器。
//
// 设计原则：
// - 智能不属于离线代写流水线：离线程序绝不替陪伴体写一句记忆或人物评价，只做确定性证据配对；
// - 缺省受众严格 Fail-Closed（{ mode: 'closed' }），且私密便条/判断只与主人私密通道（非群聊、owner/fish 说话人）的同句明确完结/改口信号配对；
// - 输出只摆客观证据对（零祈使句、零男他字），交给陪伴体在夜里那一轮亲笔核实与演化。

import { searchFacts, isCjkCode } from './fact-store.mjs'

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string'

const COMPLETION_CUES = /(?:已经|早就|刚刚)(?:弄好|做好|办好|办完|写完|改完|修好|发过|交了|搞定|买好|订好|装完)了?|(?:全部|全都|都已经)(?:装完|办完|弄好|办好|买好|订好|做好|写完|改完|修好)了?|(?:弄好|做好|办好|办完|写完|改完|修好|搞定|买好|订好|装完)了|不用再(?:管|做|弄|惦记)了|取消了|不做了|改约到|推迟到|改期到/g
const CONTRADICTION_CUES = /其实(?:不|没|是)|后来(?:改|变|不)|改口|并不是|不是这样|弄错了|记错了|现在不(?:再|喜欢|用|喝|吃|碰)|全改|改成/g
const NEGATION_PREFIX_RE = /(?:还没|还没有|没|尚未|并未|未|不是|别|不要|能不能|有没有|是否)[^，。！？；\n]{0,4}$/
const CLAUSE_UNFINISHED_RE = /(?:还没|还没有|尚未|并未|没来得及|没能|如果|要是|假如|打算|准备|计划|快要|将要|等到|^\s*等|(?:我|先)等)/
const COMPLETION_GUARD_BEFORE_RE = /(?:快(?:要)?|马上|就快|即将|明天(?:就)?|后天|下周|改天|下次|待会|一会儿|晚点|准备|打算|计划|希望(?:能)?|争取|要是(?:能)?|如果(?:能)?|差点(?:就)?|险些|记得|别忘(?:了)?|麻烦|帮我|请把|顺便|别人|朋友|同事|室友|群友|对方|[他她]那份)/
const FUTURE_OR_REQUEST_LEAD_RE = /(?:明天|后天|下周|改天|下次|记得|别忘|麻烦|帮我|请把)/
const CONDITIONAL_AFTER_RE = /^了?\s*(?:再|就|才|之后再|以后再)/
const INTERROGATIVE_CLAUSE_RE = /(?:吗|呢|？|\?|(?:好|完|了)(?:没|没有)\s*[。！；]?$)/
const STOP_WORDS = new Set(['今天', '明天', '昨天', '事情', '这个', '那个', '一下', '什么', '时候', '可以', '需要', '记得', '看看', '大家', '一起'])

const ACTION_LEAD_RE = /^(?:跟进|整理|报销|查看|确认|记得|处理|检查|准备|联系|回复|去把|把|提醒)/

function extractKeywords(text, maxWords = 5) {
  const s = String(text ?? '').trim()
  if (!s) return []
  const words = []
  let i = 0
  while (i < s.length) {
    const c = s.charCodeAt(i)
    if (isCjkCode(c)) {
      let j = i
      while (j < s.length && isCjkCode(s.charCodeAt(j))) j++
      const clean = s.slice(i, j).replace(ACTION_LEAD_RE, '')
      if (clean.length >= 2 && clean.length <= 4 && !STOP_WORDS.has(clean)) {
        words.push(clean)
      } else if (clean.length > 4) {
        for (let k = 0; k + 1 < clean.length; k += 2) {
          const bi = clean.slice(k, k + 2)
          if (!STOP_WORDS.has(bi)) words.push(bi)
        }
      }
      i = j
      continue
    }
    if ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
      let j = i
      while (j < s.length && ((s.charCodeAt(j) >= 0x30 && s.charCodeAt(j) <= 0x39) || (s.charCodeAt(j) >= 0x41 && s.charCodeAt(j) <= 0x5a) || (s.charCodeAt(j) >= 0x61 && s.charCodeAt(j) <= 0x7a) || s[j] === '-' || s[j] === '_')) j++
      const w = s.slice(i, j)
      if (w.length >= 3) words.push(w)
      i = j
      continue
    }
    i++
  }
  return [...new Set(words)].slice(0, maxWords)
}

function parseTimeMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (!isStr(v) || !v.trim()) return 0
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : 0
}

function isPrivateOwnerOrFishHit(it) {
  if (!it || typeof it !== 'object') return false
  const ch = String(it.channel ?? '')
  if (ch.startsWith('qq:group')) return false
  const spk = String(it.speaker ?? '')
  return spk === 'owner' || spk === 'fish' || spk === 'self'
}

function splitClausesWithOffsets(text) {
  const s = String(text ?? '')
  const out = []
  const re = /[^，。！？；?\n]+[，。！？；?\n]?/g
  for (const m of s.matchAll(re)) {
    out.push({ text: m[0], start: m.index })
  }
  return out
}

function findAffirmativeCueClauseIndices(text, cueRe) {
  const s = String(text ?? '')
  if (!s) return { clauses: [], cueIndices: [] }
  const isCompletion = cueRe === COMPLETION_CUES
  const clauses = splitClausesWithOffsets(s)
  const cueIndices = []
  for (let idx = 0; idx < clauses.length; idx++) {
    const clause = clauses[idx].text
    if (INTERROGATIVE_CLAUSE_RE.test(clause)) continue
    const re = new RegExp(cueRe.source, 'g')
    let matchedClause = false
    for (const m of clause.matchAll(re)) {
      const before = clause.slice(0, m.index)
      const after = clause.slice(m.index + m[0].length)
      if (NEGATION_PREFIX_RE.test(before)) continue
      if (CLAUSE_UNFINISHED_RE.test(before)) continue
      if (isCompletion && COMPLETION_GUARD_BEFORE_RE.test(before)) continue
      if (isCompletion) {
        const absStart = clauses[idx].start + m.index
        const prefix = s.slice(0, absStart)
        const lastSep = Math.max(
          prefix.lastIndexOf('。'),
          prefix.lastIndexOf('！'),
          prefix.lastIndexOf('？'),
          prefix.lastIndexOf('；'),
          prefix.lastIndexOf('\n'),
        )
        const sentenceBefore = prefix.slice(lastSep + 1)
        if (FUTURE_OR_REQUEST_LEAD_RE.test(sentenceBefore) && (!/(?:已经|早就|刚刚|刚才)/.test(before) || /顺便/.test(before))) {
          continue
        }
        if (/顺便/.test(before) && FUTURE_OR_REQUEST_LEAD_RE.test(prefix)) {
          continue
        }
      }
      if (CONDITIONAL_AFTER_RE.test(after)) continue
      matchedClause = true
      break
    }
    if (matchedClause) cueIndices.push(idx)
  }
  return { clauses, cueIndices }
}

function sameTurnHasKeywordAndCue(text, keywords, cueRe, { exactTopic = '' } = {}) {
  const s = String(text ?? '')
  const { clauses, cueIndices } = findAffirmativeCueClauseIndices(s, cueRe)
  if (cueIndices.length === 0) return false
  const validKws = [...new Set((Array.isArray(keywords) ? keywords : []).filter((kw) => isStr(kw) && kw.length >= 2))]
  if (validKws.length === 0) return false
  const exactTopicLower = isStr(exactTopic) && exactTopic.length >= 2 ? exactTopic.toLowerCase() : ''

  for (const cueIdx of cueIndices) {
    const sameClauseLower = clauses[cueIdx].text.toLowerCase()
    if (validKws.length === 1) {
      if (sameClauseLower.includes(validKws[0].toLowerCase())) return true
      continue
    }
    const adjLower = [clauses[cueIdx - 1]?.text, clauses[cueIdx].text, clauses[cueIdx + 1]?.text]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    if (exactTopicLower && adjLower.includes(exactTopicLower)) return true
    const matched = validKws.filter((kw) => adjLower.includes(kw.toLowerCase()))
    if (matched.some((kw) => kw.length >= 3) || matched.length >= 2) {
      return true
    }
  }
  return false
}

function signalClusterKey(sig) {
  if (sig?.noteId) return `note:${sig.noteId}`
  return `topic:${sig?.topic || sig?.beliefId || sig?.blockId || ''}`
}

/**
 * 扫描状态失步与新旧证据冲突候选（纯确定性，0 模型调用，缺省受众 Fail-Closed）。
 */
export function scanStateDrift({
  db,
  notes = [],
  beliefs = [],
  blocks = [],
  audience = { mode: 'closed' },
  nowMs = Date.now(),
  dormantDays = 14,
  maxSignals = 3,
  singleCluster = true,
} = {}) {
  if (!isObj(audience) || (audience.mode !== 'owner' && audience.mode !== 'single')) {
    return { signals: [], allSignalsCount: 0, dormantCandidates: [], summaryDrifts: [] }
  }

  const signals = []
  const dormantCandidates = []
  const summaryDrifts = []

  // 1. 扫描 open 便条的后续完结/改口信号 + 14 天静默搁置候选
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!isObj(note) || note.status !== 'open') continue
    const noteId = String(note.id ?? '').trim()
    const noteText = String(note.text ?? '').trim()
    if (!noteId || !noteText) continue
    const baseMs = Math.max(parseTimeMs(note.revisedAt), parseTimeMs(note.created))
    const kws = extractKeywords(noteText, 4)

    let recentMentionCount = 0
    if (db && kws.length > 0 && audience.mode === 'owner') {
      const res = searchFacts(db, {
        query: kws.join(' '),
        audience,
        since: baseMs > 0 ? baseMs + 1 : undefined,
        limit: 10,
      })
      // 只对上一部分的不算又提到了（便条「谁交房租」带着「谁」，会被当成在提问）
      const privateHits = res.items.filter((it) => !it.partial && isPrivateOwnerOrFishHit(it))
      recentMentionCount = privateHits.length
      const resolvedHit = privateHits.find((it) => sameTurnHasKeywordAndCue(it.excerpt, kws, COMPLETION_CUES))
      if (resolvedHit) {
        signals.push({
          kind: 'note-resolved',
          priority: 100,
          noteId,
          noteCreated: String(note.created ?? '').slice(0, 10),
          noteText: noteText.slice(0, 80),
          hitRef: resolvedHit.refId,
          hitDay: resolvedHit.dayKey,
          hitSpeaker: resolvedHit.speaker,
          hitExcerpt: resolvedHit.excerpt.slice(0, 120),
        })
      }
    }

    const ageDays = baseMs > 0 ? (nowMs - baseMs) / 86_400_000 : 0
    if (!note.due && !note.waiting && ageDays >= dormantDays && recentMentionCount === 0) {
      dormantCandidates.push({
        noteId,
        ageDays: Math.floor(ageDays),
        noteText: noteText.slice(0, 80),
      })
    }
  }

  // 2. 扫描已建 topic 的信念/人物判断是否存在未挂 revise 的后续反转原话
  const citedRefs = new Set()
  for (const b of Array.isArray(beliefs) ? beliefs : []) {
    if (isObj(b) && Array.isArray(b.refs)) {
      for (const r of b.refs) if (isStr(r)) citedRefs.add(r)
    }
  }
  if (db && audience.mode === 'owner') {
    for (const b of Array.isArray(beliefs) ? beliefs : []) {
      if (!isObj(b)) continue
      const topic = String(b.topic ?? '').trim()
      const bId = String(b.id ?? '').trim()
      const bText = String(b.text ?? '').trim()
      if (!topic || !bId || !bText || b.verdict === 'refuted') continue
      const bMs = parseTimeMs(b.ts ?? b.since)
      const kws = [...new Set([topic, ...extractKeywords(bText, 3)])]
      const res = searchFacts(db, {
        query: topic,
        audience,
        since: bMs > 0 ? bMs + 1 : undefined,
        limit: 8,
      })
      const contrastHit = res.items.find(
        (it) =>
          isPrivateOwnerOrFishHit(it) &&
          it.refId !== bId &&
          !citedRefs.has(it.refId) &&
          sameTurnHasKeywordAndCue(`${it.topic || ''} ${it.excerpt}`, kws, CONTRADICTION_CUES, {
            exactTopic: it.topic && it.topic === topic ? topic : '',
          }),
      )
      if (contrastHit) {
        signals.push({
          kind: 'belief-update',
          priority: 85,
          beliefId: bId,
          topic,
          beliefText: bText.slice(0, 80),
          hitRef: contrastHit.refId,
          hitDay: contrastHit.dayKey,
          hitSpeaker: contrastHit.speaker,
          hitExcerpt: contrastHit.excerpt.slice(0, 120),
        })
      }
    }
  }

  // 3. 摘要块确定性核对（C1 日期越界、C5 已关便条仍当未完待办照抄）
  const closedNotes = (Array.isArray(notes) ? notes : []).filter((n) => isObj(n) && (n.status === 'done' || n.status === 'dropped'))
  for (const blk of Array.isArray(blocks) ? blocks : []) {
    if (!isObj(blk) || blk.active === false) continue
    const blockId = String(blk.blockId ?? blk.id ?? '').trim()
    const summary = String(blk.summary ?? '').trim()
    if (!blockId || !summary) continue

    if (/(?:还开着|未完|待办|Open objectives)/i.test(summary)) {
      for (const cn of closedNotes) {
        const kws = extractKeywords(cn.text, 2)
        if (kws.length >= 1 && kws.every((w) => summary.includes(w))) {
          summaryDrifts.push({
            rule: 'C5',
            blockId,
            noteId: String(cn.id ?? ''),
            detail: `块 ${blockId} 仍提及已关闭便条 ${cn.id}（${kws.join(' / ')}）`,
          })
          signals.push({
            kind: 'summary-stale-todo',
            priority: 70,
            blockId,
            noteId: String(cn.id ?? ''),
            noteStatus: String(cn.status),
            keywords: kws,
          })
          break
        }
      }
    }

    if (isStr(blk.firstDay) && isStr(blk.lastDay)) {
      const mentionedDays = [...summary.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((m) => m[1])
      for (const md of mentionedDays) {
        if (md < blk.firstDay || md > blk.lastDay) {
          summaryDrifts.push({
            rule: 'C1',
            blockId,
            detail: `块 ${blockId}（覆盖 ${blk.firstDay}..${blk.lastDay}）摘要出现了范围外日期 ${md}`,
          })
          break
        }
      }
    }
  }

  signals.sort((a, b) => b.priority - a.priority)
  const clustersMap = new Map()
  for (const sig of signals) {
    const key = signalClusterKey(sig)
    let bucket = clustersMap.get(key)
    if (!bucket) {
      bucket = { key, maxPriority: sig.priority, items: [] }
      clustersMap.set(key, bucket)
    }
    if (sig.priority > bucket.maxPriority) bucket.maxPriority = sig.priority
    bucket.items.push(sig)
  }
  const sortedClusters = [...clustersMap.values()].sort((a, b) => b.maxPriority - a.maxPriority)
  const cap = Math.max(0, maxSignals)
  const useSingleCluster = singleCluster !== false
  const outSignals = useSingleCluster
    ? (sortedClusters[0]?.items ?? []).slice(0, cap)
    : sortedClusters.flatMap((c) => c.items).slice(0, cap)

  return {
    signals: outSignals,
    allSignalsCount: signals.length,
    dormantCandidates,
    summaryDrifts,
  }
}

function buildCjkBigramSet(text) {
  const s = String(text ?? '').trim().toLowerCase()
  const set = new Set()
  if (!s) return set
  let i = 0
  while (i < s.length) {
    const c = s.charCodeAt(i)
    if (isCjkCode(c)) {
      let j = i
      while (j < s.length && isCjkCode(s.charCodeAt(j))) j++
      const run = s.slice(i, j)
      if (run.length >= 2) {
        for (let k = 0; k + 1 < run.length; k++) {
          set.add(run.slice(k, k + 2))
        }
      } else {
        set.add(run)
      }
      i = j
      continue
    }
    if ((c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x7a)) {
      let j = i
      while (j < s.length && ((s.charCodeAt(j) >= 0x30 && s.charCodeAt(j) <= 0x39) || (s.charCodeAt(j) >= 0x61 && s.charCodeAt(j) <= 0x7a) || s[j] === '-' || s[j] === '_')) j++
      const w = s.slice(i, j)
      if (w.length >= 2) set.add(w)
      i = j
      continue
    }
    i++
  }
  return set
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0
  let inter = 0
  const [small, large] = setA.size <= setB.size ? [setA, setB] : [setB, setA]
  for (const x of small) {
    if (large.has(x)) inter += 1
  }
  const union = setA.size + setB.size - inter
  return union > 0 ? inter / union : 0
}

function clusterNearDuplicates(records, kind, jaccardThreshold) {
  if (records.length < 2) return []
  const sorted = [...records].sort((a, b) => a.id.localeCompare(b.id))
  const n = sorted.length
  const grams = sorted.map((r) => buildCjkBigramSet(r.text))
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const maxSimByRoot = new Map()
  const edges = []
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccardSimilarity(grams[i], grams[j])
      if (sim >= jaccardThreshold) {
        union(i, j)
        edges.push([i, j, sim])
      }
    }
  }
  const groups = new Map()
  for (let i = 0; i < n; i++) {
    const root = find(i)
    let arr = groups.get(root)
    if (!arr) {
      arr = []
      groups.set(root, arr)
    }
    arr.push(sorted[i])
  }
  for (const [i, , sim] of edges) {
    const root = find(i)
    const prev = maxSimByRoot.get(root) ?? 0
    if (sim > prev) maxSimByRoot.set(root, sim)
  }
  const clusters = []
  for (const [root, items] of groups) {
    if (items.length < 2) continue
    const clusterKey = `${kind}:${items[0].id}`
    clusters.push({
      kind,
      clusterKey,
      similarity: Number((maxSimByRoot.get(root) ?? jaccardThreshold).toFixed(4)),
      items: items.map((m) => ({
        id: m.id,
        ...(m.topic ? { topic: m.topic } : {}),
        text: m.text.slice(0, 80),
      })),
    })
  }
  clusters.sort((a, b) => b.similarity - a.similarity || a.clusterKey.localeCompare(b.clusterKey))
  return clusters
}

/**
 * 基于确定性 CJK 2-gram Jaccard 相似度发现近重复的在办便条或活跃信念簇（只标记，不自动删改）。
 */
export function findRedundantStateClusters({
  notes = [],
  beliefs = [],
  jaccardThreshold = 0.65,
} = {}) {
  const threshold = Number.isFinite(Number(jaccardThreshold)) ? Math.max(0, Math.min(1, Number(jaccardThreshold))) : 0.65
  const activeNotes = []
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!isObj(n)) continue
    if (n.status !== 'open') continue
    if (n.dormant === true || n.dormant === 1) continue
    if (n.supersededBy || n.superseded_by) continue
    if (n.tombstoned === true || n.tombstoned === 1) continue
    const id = String(n.id ?? n.noteId ?? n.note_id ?? '').trim()
    const text = isStr(n.text) && n.text.trim()
      ? n.text.trim()
      : [n.title, n.summary].filter(isStr).map((s) => s.trim()).filter(Boolean).join(' ')
    if (!id || !text) continue
    activeNotes.push({ id, text, topic: '' })
  }

  const activeBeliefs = []
  for (const b of Array.isArray(beliefs) ? beliefs : []) {
    if (!isObj(b)) continue
    if (b.verdict === 'refuted') continue
    if (b.supersededBy || b.superseded_by) continue
    if (b.tombstoned === true || b.tombstoned === 1) continue
    const id = String(b.id ?? b.beliefId ?? b.belief_id ?? '').trim()
    const topic = String(b.topic ?? '').trim()
    const body = isStr(b.text) && b.text.trim() ? b.text.trim() : isStr(b.body) ? b.body.trim() : ''
    const text = body || topic
    if (!id || !text) continue
    activeBeliefs.push({ id, text, topic })
  }

  return [
    ...clusterNearDuplicates(activeNotes, 'note', threshold),
    ...clusterNearDuplicates(activeBeliefs, 'belief', threshold),
  ]
}

/**
 * 将扫描出的证据对渲染为夜间轮的纯客观处境文字（零祈使句、零男他字、不替她下结论）。
 */
export function renderNightlyEvidence(signals, { ownerLabel = '主人' } = {}) {
  if (!Array.isArray(signals) || signals.length === 0) return ''
  const speakerOf = (s) => (s === 'owner' ? ownerLabel : (s === 'self' || s === 'fish') ? '你自己' : String(s || '记录'))
  const lines = ['（整理程序核对原话索引时记下的几处新旧记录对照，原话编号可直接用 context_search 的 aroundRef 查看）：']
  for (const sig of signals) {
    if (sig.kind === 'note-resolved') {
      lines.push(
        `- 开着的便条 ${sig.noteId}${sig.noteCreated ? `（${sig.noteCreated}）` : ''}写着「${sig.noteText}」；${sig.hitDay} · ${speakerOf(sig.hitSpeaker)}（${sig.hitRef}）原话有「${sig.hitExcerpt}」。`,
      )
    } else if (sig.kind === 'belief-update') {
      lines.push(
        `- 话题「${sig.topic}」下的旧记录（${sig.beliefId}）是「${sig.beliefText}」；${sig.hitDay} · ${speakerOf(sig.hitSpeaker)}（${sig.hitRef}）原话有「${sig.hitExcerpt}」。`,
      )
    } else if (sig.kind === 'summary-stale-todo') {
      lines.push(
        `- 折叠块 ${sig.blockId} 的摘要里还列着「${sig.keywords.join('·')}」，便条 ${sig.noteId} 当前状态已是 ${sig.noteStatus}。`,
      )
    }
  }
  return lines.join('\n')
}

/**
 * 生成常驻最小结构地图（不含任何私聊原话句子，每天最多换一次保前缀缓存）。
 */
export function buildResidentMap({
  totalFacts = 0,
  firstDay = null,
  lastDay = null,
  activeBlocks = [],
  openNotes = [],
  dormantNoteCount = 0,
  peopleNames = [],
  topics = [],
  stateAnchors = [],
  maxChars = 1200,
} = {}) {
  const parts = []
  parts.push(
    '原话索引地图（原话都在本地库中，遇到隐性指代或拿不准时可用 context_search 按词/aroundRef 查原话，或用 context_query 在当轮只读快照上跑 SELECT SQL 计数、算间隔天数与联表核对）：',
  )
  if (totalFacts > 0 && firstDay && lastDay) {
    parts.push(`- 覆盖范围：${firstDay} 至 ${lastDay}（共 ${totalFacts} 条可检索记录，每轮结束准实时增量入库）。`)
  }
  if (Array.isArray(activeBlocks) && activeBlocks.length > 0) {
    const brief = activeBlocks
      .slice(-8)
      .map((b) => `${b.blockId}(${b.span || b.daySpan || '摘要块'})`)
      .join('、')
    parts.push(`- 近期折叠索引块：${brief}${activeBlocks.length > 8 ? ` 等共 ${activeBlocks.length} 块` : ''}。`)
  }
  if (Array.isArray(openNotes) && openNotes.length > 0) {
    const ids = openNotes.slice(0, 8).map((n) => `${n.id}${n.anchor ? `:${n.anchor}` : ''}${n.due ? `@${n.due}` : ''}`).join('、')
    parts.push(`- 在办便条编号：${ids}${openNotes.length > 8 ? ` 等 ${openNotes.length} 张` : ''}${dormantNoteCount > 0 ? `（另有 ${dormantNoteCount} 张超期未提已静默收起）` : ''}。`)
  }
  if (Array.isArray(stateAnchors) && stateAnchors.length > 0) {
    parts.push(`- 近期状态与隐性指代锚点：${stateAnchors.slice(0, 12).join('；')}。`)
  }
  if (Array.isArray(peopleNames) && peopleNames.length > 0) {
    parts.push(`- 已记下的人物卡：${peopleNames.slice(0, 12).join('、')}。`)
  }
  if (Array.isArray(topics) && topics.length > 0) {
    parts.push(`- 常提话题与别名标签：${topics.slice(0, 15).join('、')}。`)
  }
  const out = parts.join('\n')
  return out.length <= maxChars ? out : out.slice(0, maxChars - 1) + '…'
}

/**
 * 生成跨受众每日概览行（零私聊原句、零私密话题、零代词，可用于全轮次只读目录提示）。
 */
export function buildCrossAudienceFactOverview({
  totalFacts = 0,
  firstDay = null,
  lastDay = null,
} = {}) {
  const count = Number.isFinite(Number(totalFacts)) ? Math.max(0, Math.trunc(Number(totalFacts))) : 0
  if (count <= 0) return ''
  const fDay = isStr(firstDay) && /^\d{4}-\d{2}-\d{2}$/.test(firstDay.trim()) ? firstDay.trim() : ''
  const lDay = isStr(lastDay) && /^\d{4}-\d{2}-\d{2}$/.test(lastDay.trim()) ? lastDay.trim() : ''
  if (fDay && lDay) {
    return `本地原话索引概览：覆盖 ${fDay} 至 ${lDay}，共 ${count} 条可检索记录（跨轮次受众物理隔离；可用 context_search 按词或 aroundRef 检索，或用 context_query 跑只读 SELECT SQL 核对）。`
  }
  return `本地原话索引概览：共 ${count} 条可检索记录（跨轮次受众物理隔离；可用 context_search 按词或 aroundRef 检索，或用 context_query 跑只读 SELECT SQL 核对）。`
}
