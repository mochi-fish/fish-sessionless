// fact-store.test.mjs —— @mochi-fish/ledger-core 0.2.1 起：SQLite FTS5 原话事实检索、跨段聚合、受众/墓碑隔离与确定性状态失步查证单测。
// 纯合成数据、零联网、零真家目录触碰（临时目录跑完自清）。
import { test, describe, after } from 'node:test'
import { readersOfChat } from '../ledger-core.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import {
  FACT_SCHEMA_VERSION,
  openFactStore,
  ingestFacts,
  ingestNotes,
  ingestBeliefs,
  appendTurnFacts,
  appendTurnFactsAsync,
  reconcileFactStore,
  markTombstoned,
  searchFacts,
  aggregateFacts,
  queryFactsSql,
  runFactCodeMode,
  queryContext,
  projectAudienceSnapshot,
  closeFactSqlWorkers,
  resolveHeadlessNodeRuntime,
  sanitizeVisibleFactFields,
  scrubLocalPaths,
  mergeFactReaders,
  dropTrailingDots,
  stripMediaAndRoutingMarkers,
  computeUtteranceStrippedHash,
  loadOrCreateFactHmacKey,
  toKeyedPrivateChannel,
  localTzOffsetMin,
  factTzOffsetMin,
  tzLabel,
} from '../fact-store.mjs'
import {
  scanStateDrift,
  renderNightlyEvidence,
  buildResidentMap,
  buildCrossAudienceFactOverview,
  findRedundantStateClusters,
} from '../drift-scanner.mjs'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-core-fact-store-test-'))
after(() => {
  closeFactSqlWorkers()
  if (process.env.KEEP !== '1') {
    fs.rmSync(TMP, { recursive: true, force: true })
  }
})

const T0 = Date.parse('2026-11-01T09:00:00.000Z')
const DAY = 86_400_000
const GROUP_A = 'qq:group:10001'
const GROUP_B = 'qq:group:10002'

function buildSampleStore(dbPath = ':memory:') {
  const db = openFactStore(dbPath)
  const rows = [
    {
      factId: 'f1', seq: 1, refId: 'm00101', ts: T0 + 1 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance',
      body: '主人私下说：最近在研究湿件与神经接口的论文，先别往群里发。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f2', seq: 2, refId: 'm00102', ts: T0 + 1 * DAY + 60_000,
      channel: 'qq:private:20001', speaker: 'self', role: 'assistant', kind: 'utterance',
      body: '好，湿件这篇我先记下了，等你看完了再聊。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f3', seq: 3, refId: 'm00103', ts: T0 + 2 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance',
      body: '昨晚熬夜写 edge-gw 网关调到凌晨三点。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f4', seq: 4, refId: 'm00104', ts: T0 + 5 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance',
      body: '今天又熬夜看易经笔记，困得不行。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f5', seq: 5, refId: 'm00105', ts: T0 + 9 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance',
      body: '铁轨模型那件事已经办好了，零件昨天全部装完，不用再惦记了。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f6', seq: 6, refId: 'm00106', ts: T0 + 10 * DAY,
      channel: GROUP_A, speaker: 'member:30001', role: 'user', kind: 'utterance',
      body: '今天群里大家一起联机打我的世界建造车站。',
      readers: [GROUP_A, 'fish'],
    },
    {
      factId: 'f7', seq: 7, refId: 'm00107', ts: T0 + 10 * DAY + 30_000,
      channel: GROUP_A, speaker: 'self', role: 'assistant', kind: 'utterance',
      body: '车站顶棚用深色橡木挺好看。',
      readers: [GROUP_A, 'fish'],
    },
    {
      factId: 'f8', seq: 8, refId: 'm00108', ts: T0 + 12 * DAY,
      channel: GROUP_B, speaker: 'member:30002', role: 'user', kind: 'utterance',
      body: '王小红分享了一份烘焙食谱。',
      readers: [GROUP_B, 'fish'],
    },
    {
      factId: 'f9', seq: 9, refId: 'm00109', ts: T0 + 14 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance',
      topic: '吃辣',
      body: '其实后来改了，我现在不再吃重辣火锅了，肠胃受不了。',
      readers: ['owner', 'fish'],
    },
    {
      factId: 'f10', seq: 10, refId: 'm00110', ts: T0 + 15 * DAY,
      channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'tail',
      unfolded: true,
      body: '刚刚准备小睡二十分钟，一会儿再继续熬夜改测试。',
      readers: ['owner', 'fish'],
    },
  ]
  ingestFacts(db, rows)
  return db
}

describe('fact-store：SQLite FTS5 检索、未折近期尾巴与 around 展开', () => {
  test('中文词法检索、自然问句去壳、未折近期尾巴命中与专名防误撞', () => {
    const db = buildSampleStore()
    try {
      // 自然语言问句 -> 自动剥除疑问词命中「湿件」
      const r1 = searchFacts(db, { query: '上次说的湿件是什么时候聊的', audience: { mode: 'owner' } })
      assert.equal(r1.ok, true)
      assert.ok(r1.totalMatched >= 2)
      assert.equal(r1.items[0].refId === 'm00101' || r1.items[0].refId === 'm00102', true)

      // 刚发生尚未折叠的近期尾巴（unfolded: true）也能立刻搜到
      const rTail = searchFacts(db, { query: '小睡二十分钟', audience: { mode: 'owner' } })
      assert.equal(rTail.totalMatched, 1)
      assert.equal(rTail.items[0].refId, 'm00110')
      assert.equal(rTail.items[0].unfolded, true)

      // 专名短语完整性：搜「王小明」不能误中「王小红」
      const rNear = searchFacts(db, { query: '王小明', audience: { mode: 'owner' } })
      assert.equal(rNear.totalMatched, 0)

      // 负项排除：搜「熬夜 -易经」只留其他两条熬夜
      const rNeg = searchFacts(db, { query: '熬夜 -易经', audience: { mode: 'owner' } })
      assert.equal(rNeg.totalMatched, 2)
      assert.ok(rNeg.items.every((x) => !x.excerpt.includes('易经')))

      // aroundRef 前后脉络展开（限同一 channel，且模型可见 channel 已脱敏为 qq:private）
      const rAround = searchFacts(db, { aroundRef: 'm00102', aroundWindow: 2, audience: { mode: 'owner' } })
      assert.equal(rAround.mode, 'around')
      assert.ok(rAround.items.some((x) => x.refId === 'm00101'))
      assert.ok(rAround.items.some((x) => x.refId === 'm00102' && x.isAnchor))
      assert.ok(rAround.items.every((x) => x.channel === 'qq:private'))
    } finally {
      db.close()
    }
  })

  test('落盘 WAL 模式与只读连接（query_only）正常工作', () => {
    const dbFile = path.join(TMP, 'wal-test', 'fact.db')
    const wdb = buildSampleStore(dbFile)
    wdb.close()

    const rdb = openFactStore(dbFile, { readOnly: true })
    try {
      const r = searchFacts(rdb, { query: 'edge-gw', audience: { mode: 'owner' } })
      assert.equal(r.totalMatched, 1)
      assert.equal(r.items[0].refId, 'm00103')
      assert.throws(() => {
        rdb.exec("DELETE FROM facts WHERE fact_id = 'f1'")
      })
    } finally {
      rdb.close()
    }
  })
})

describe('fact-store：受众隔离（readers <= currentAudience）与单调撤回墓碑', () => {
  test('原段横跨两条投递时，撤回只影响覆盖它的段落，不改另一条和另发的同文', () => {
    const db = openFactStore()
    try {
      const line = { ts: T0, speaker: 'fish', role: 'assistant', kind: 'utterance', readers: ['fish', 'owner'], channel: 'qq:private' }
      const start = { ...line, factId: 'rt_tree', msgIds: ['tree'], body: '今天种了一棵桂花树' }
      const end = { ...line, factId: 'rt_bloom', msgIds: ['bloom'], body: '开花了就去摘' }
      const para = { ...line, ts: T0 + 20, factId: 'corpus_tree', body: start.body + ' ' + end.body, deliveryMids: ['tree', 'bloom'] }
      ingestFacts(db, [para, start, end, { ...start, factId: 'rt_again', msgIds: ['again'] }])
      const audience = { mode: 'owner' }
      const at = (aroundRef, ids = []) => searchFacts(db, {
        audience, aroundRef, tombstones: { ids },
      }).items.find(x => x.isAnchor)?.excerpt
      assert.equal(at('tree'), start.body)
      assert.equal(at('corpus_tree'), para.body)
      assert.equal(at('corpus_tree', ['tree']), undefined)
      assert.equal(at('corpus_tree', ['bloom']), undefined)
      assert.equal(at('bloom', ['tree']), end.body)
      const query = '桂花树'
      assert.equal(searchFacts(db, { audience, query }).items.length, 2)
      assert.equal(aggregateFacts(db, { mode: 'count', audience, query }).summary.total, 2)
      const sql = 'SELECT ref_id FROM facts ORDER BY ref_id'
      assert.deepEqual(queryFactsSql(db, { sql, audience }).rows.map(x => x.ref_id), ['rt_again', 'rt_bloom', 'rt_tree'])
      markTombstoned(db, { ids: ['tree'] })
      assert.equal(at('corpus_tree'), undefined)
      assert.equal(at('again'), start.body)
      assert.equal(at('bloom'), end.body)
    } finally { db.close() }
  })

  test('投递关联不能借用原段的读者，已撤回的气泡也不能从后来导入的原段读到', () => {
    const db = openFactStore()
    try {
      const line = { ts: T0, speaker: 'fish', role: 'assistant', kind: 'utterance', body: '纸条夹在书里' }
      const part = { ...line, factId: 'rt_paper', msgIds: ['paper'], readers: ['fish'], channel: 'qq:private:habcdefabcdefabcd' }
      const para = { ...line, factId: 'corpus_paper', deliveryMids: ['paper'], readers: ['fish', 'owner'], channel: 'qq:private' }
      const audience = { mode: 'owner' }
      const sql = 'SELECT ref_id FROM facts'
      ingestFacts(db, [part, para])
      assert.deepEqual(queryFactsSql(db, { sql, audience }).rows.map(x => x.ref_id), ['corpus_paper'])
      assert.equal(searchFacts(db, { audience, aroundRef: 'paper' }).items.length, 0)
      markTombstoned(db, { ids: ['paper'] })
      ingestFacts(db, [{ ...para, factId: 'corpus_import' }])
      assert.equal(searchFacts(db, { audience, query: '纸条' }).items.length, 0)
    } finally { db.close() }
  })

  test('不同私聊里相同的发言不能只凭正文和时间合并', () => {
    const line = { speaker: 'fish', role: 'assistant', kind: 'utterance', body: '紫苏长出新叶了。' }
    const sent = { ...line, ts: T0, factId: 'rt_leaf', msgIds: ['leaf-post'], channel: 'qq:private', readers: ['fish', 'owner'] }
    const event = { ...line, ts: T0 + 50, factId: 'ev_leaf', channel: 'qq:private:habcdefabcdefabcd', readers: ['fish'] }
    const audience = { mode: 'owner' }
    for (const rows of [[sent, event], [event, sent]]) {
      const db = openFactStore()
      try {
        for (const row of rows) ingestFacts(db, [row])
        assert.deepEqual(searchFacts(db, { query: '紫苏', audience }).items.map(x => x.refId), ['rt_leaf'])
        assert.equal(searchFacts(db, { aroundRef: 'ev_leaf', audience }).totalMatched, 0)
        assert.equal(db.prepare('SELECT count(*) AS n FROM facts').get().n, 2)
      } finally {
        db.close()
      }
    }
  })

  test('Telegram 编号属于各自聊天，正文中提到的编号不参与 QQ 撤回', () => {
    const db = openFactStore()
    try {
      const hmacKey = Buffer.alloc(32, 9)
      const guest = readersOfChat(hmacKey, { channel: 'telegram', chat: 'private:10004' })
      const chat = '-10003:4'
      const { principal, readers } = readersOfChat(hmacKey, { channel: 'telegram', chat })
      const same = { ts: T0, speaker: 'owner', body: '月亮 mid=701', kind: 'utterance', role: 'user' }
      ingestFacts(db, [
        { ...same, factId: 'rt_tg_a', channel: 'telegram:owner', readers: ['fish', 'owner'] },
        { ...same, factId: 'rt_tg_b', channel: principal, readers },
        { ...same, factId: 'rt_tg_c', speaker: 'member', channel: guest.principal, readers: guest.readers },
        { ...same, factId: 'rt_qq', channel: 'qq:private', readers: ['fish', 'owner'], msgIds: ['701'] },
      ])
      const tombstones = { ids: ['701'] }
      const find = audience => searchFacts(db, { query: '月亮', audience, tombstones }).items.map(r => r.refId)
      const audience = { mode: 'owner' }
      assert.deepEqual(find(audience), ['rt_tg_a'])
      assert.deepEqual(find({ mode: 'single', chat: 'telegram:' + chat, hmacKey }), ['rt_tg_b'])
      assert.deepEqual(find({ mode: 'single', chat: 'telegram:-10003:5', hmacKey }), [])
      assert.deepEqual(find({ mode: 'single', chat: 'telegram:private:10004', hmacKey }), ['rt_tg_c'])
      assert.deepEqual(find({ mode: 'single', chat: 'telegram:private:10005', hmacKey }), [])
      const sql = queryFactsSql(db, { sql: 'SELECT ref_id FROM facts', audience, tombstones })
      assert.deepEqual(sql.rows.map(r => r.ref_id), ['rt_tg_a'])
      markTombstoned(db, tombstones)
      assert.deepEqual(db.prepare('SELECT fact_id FROM facts WHERE tombstoned = 1').all().map(r => r.fact_id), ['rt_qq'])
    } finally {
      db.close()
    }
  })

  test('主人能读到的同文私聊和群发言在搜索、计数和 SQL 里各有出处', () => {
    const db = openFactStore()
    try {
      const line = { speaker: 'fish', role: 'assistant', kind: 'utterance', body: '今晚看见了月亮。' }
      const room = 'qq:group:habcdefabcdefabcd'
      ingestFacts(db, [
        { ...line, ts: T0, factId: 'rt_moon', msgIds: ['moon-post'], channel: 'qq:private', readers: ['fish', 'owner'] },
        { ...line, ts: T0 + 10, factId: 'ev_moon', channel: room, readers: ['fish', 'owner', room] },
      ])
      const audience = { mode: 'owner' }
      const opts = { query: '月亮', audience }
      assert.deepEqual(searchFacts(db, opts).items.map(x => x.refId).sort(), ['ev_moon', 'rt_moon'])
      assert.equal(aggregateFacts(db, { ...opts, mode: 'count' }).summary.total, 2)
      const sql = queryFactsSql(db, { sql: 'SELECT ref_id FROM facts ORDER BY ref_id', audience })
      assert.deepEqual(sql.rows.map(x => x.ref_id), ['ev_moon', 'rt_moon'])
      const group = searchFacts(db, { query: '月亮', audience: { mode: 'single', chat: room } })
      assert.deepEqual(group.items.map(x => x.refId), ['ev_moon'])
    } finally {
      db.close()
    }
  })

  test('群轮、异群轮与未知受众严格零私聊泄漏（Fail-Closed）', () => {
    const db = buildSampleStore()
    try {
      // GROUP_A 轮：搜私聊关键词「湿件」「铁轨」「小睡」一律 0 条
      for (const secret of ['湿件', 'edge-gw', '铁轨', '小睡', '烘焙']) {
        const res = searchFacts(db, { query: secret, audience: { mode: 'single', chat: GROUP_A } })
        assert.equal(res.totalMatched, 0, `群 A 不得翻出私聊或群 B 的 ${secret}`)
      }
      // GROUP_A 轮：around 私聊编号也必须拒见
      const aroundLeak = searchFacts(db, { aroundRef: 'm00101', audience: { mode: 'single', chat: GROUP_A } })
      assert.equal(aroundLeak.totalMatched, 0)

      // GROUP_A 轮：能正常查到本群自己的历史「我的世界」「车站」
      const ownGroup = searchFacts(db, { query: '车站', audience: { mode: 'single', chat: GROUP_A } })
      assert.equal(ownGroup.totalMatched, 2)

      // 未知 / 混合受众（closed 或空对象）：包括本群公开话在内一律返回 0
      const closed1 = searchFacts(db, { query: '车站', audience: { mode: 'closed' } })
      const closed2 = aggregateFacts(db, { mode: 'count', audience: null })
      assert.equal(closed1.totalMatched, 0)
      assert.equal(closed2.summary.total, 0)
    } finally {
      db.close()
    }
  })

  test('动态实时墓碑与持久化墓碑均秒级遮罩（主人轮也不再返回）', () => {
    const db = buildSampleStore()
    try {
      // 查询期实时传入 tombstones overlay（无需改库即可遮罩刚撤回的消息）
      const liveMasked = searchFacts(db, {
        query: '湿件',
        audience: { mode: 'owner' },
        tombstones: { ids: new Set(['m00101']), markers: [] },
      })
      assert.equal(liveMasked.totalMatched, 1)
      assert.equal(liveMasked.items[0].refId, 'm00102')

      // 持久化墓碑：物理从 FTS5 删除
      const marked = markTombstoned(db, { ids: ['m00101', 'm00102'], markers: ['edge-gw'] })
      assert.equal(marked.marked, 3)
      assert.equal(searchFacts(db, { query: '湿件', audience: { mode: 'owner' } }).totalMatched, 0)
      assert.equal(searchFacts(db, { query: 'edge-gw', audience: { mode: 'owner' } }).totalMatched, 0)
    } finally {
      db.close()
    }
  })
})

describe('fact-store：multi_session_reasoning 跨段聚合原语（aggregateFacts）', () => {
  test('精确跨天计数（count）、按天分组（by_day）与时间线重构（timeline）', () => {
    const db = buildSampleStore()
    try {
      const cnt = aggregateFacts(db, { mode: 'count', query: '熬夜', audience: { mode: 'owner' } })
      assert.equal(cnt.summary.total, 3)
      assert.equal(cnt.summary.distinctDays, 3)

      const byDay = aggregateFacts(db, { mode: 'by_day', query: '熬夜', audience: { mode: 'owner' } })
      assert.equal(byDay.buckets.length, 3)
      assert.ok(byDay.buckets.every((b) => b.count === 1))

      const tl = aggregateFacts(db, { mode: 'timeline', query: '熬夜', audience: { mode: 'owner' }, order: 'asc' })
      assert.deepEqual(tl.items.map((x) => x.refId), ['m00103', 'm00104', 'm00110'])
    } finally {
      db.close()
    }
  })
})

describe('drift-scanner：零代写离线状态失步查证与常驻地图', () => {
  test('检出已办完却未关的便条、14天静默搁置候选、话题反转证据对与摘要 C1/C5 漂移', () => {
    const db = buildSampleStore()
    try {
      const notes = [
        {
          id: 'note-1',
          status: 'open',
          text: '跟进铁轨模型零件安装',
          created: new Date(T0 + 2 * DAY).toISOString(),
        },
        {
          id: 'note-2',
          status: 'open',
          text: '整理书架角落旧杂志',
          created: new Date(T0).toISOString(),
        },
        {
          id: 'note-3',
          status: 'done',
          text: '报销宽带账单发票',
          created: new Date(T0).toISOString(),
        },
      ]
      const beliefs = [
        {
          id: 'ev_10',
          topic: '吃辣',
          text: '主人特别喜欢吃重辣火锅',
          since: new Date(T0 + 1 * DAY).toISOString(),
        },
      ]
      const blocks = [
        {
          blockId: 'b12',
          active: true,
          firstDay: '2026-11-01',
          lastDay: '2026-11-05',
          summary: '2026-11-09 聊了家常。还开着：报销宽带账单发票。',
        },
      ]

      // Fail-Closed：未显式传 audience 时默认关闭，返回 0 信号
      const closedRes = scanStateDrift({ db, notes, beliefs, blocks, nowMs: T0 + 20 * DAY })
      assert.equal(closedRes.signals.length, 0)

      // 群友无关话绝不误关主人的私密便条（S5）
      ingestFacts(db, [{
        factId: 'f_grp_noise', seq: 99, refId: 'm00999', ts: T0 + 11 * DAY,
        channel: GROUP_A, speaker: 'member:30001', role: 'user', kind: 'utterance',
        body: '群友聊：我的书架角落旧杂志已经弄好了。', readers: [GROUP_A, 'fish'],
      }])

      const singleClusterRes = scanStateDrift({
        db,
        notes,
        beliefs,
        blocks,
        audience: { mode: 'owner' },
        nowMs: T0 + 20 * DAY,
        dormantDays: 14,
        maxSignals: 5,
      })
      assert.equal(singleClusterRes.signals.length, 1, '默认 singleCluster=true 只返回优先级最高的单一同质簇')
      assert.equal(singleClusterRes.signals[0].noteId, 'note-1')
      assert.ok(singleClusterRes.allSignalsCount >= 2)

      const res = scanStateDrift({
        db,
        notes,
        beliefs,
        blocks,
        audience: { mode: 'owner' },
        nowMs: T0 + 20 * DAY,
        dormantDays: 14,
        maxSignals: 5,
        singleCluster: false,
      })

      assert.equal(res.signals.some((s) => s.noteId === 'note-2'), false, '群聊发言不得误配私密便条完结')

      assert.ok(res.signals.some((s) => s.kind === 'note-resolved' && s.noteId === 'note-1' && s.hitRef === 'm00105'))
      assert.ok(res.signals.some((s) => s.kind === 'belief-update' && s.topic === '吃辣' && s.hitRef === 'm00109'))
      assert.ok(res.dormantCandidates.some((d) => d.noteId === 'note-2' && d.ageDays >= 14))
      assert.ok(res.summaryDrifts.some((d) => d.rule === 'C5' && d.blockId === 'b12'))
      assert.ok(res.summaryDrifts.some((d) => d.rule === 'C1' && d.blockId === 'b12'))

      const rendered = renderNightlyEvidence(res.signals, { ownerLabel: '主人' })
      assert.ok(rendered.includes('note-1'))
      assert.ok(rendered.includes('m00105'))
      assert.ok(!rendered.includes('他'), '面向陪伴体的文字零男他字')

      const mapText = buildResidentMap({
        totalFacts: 10,
        firstDay: '2026-11-02',
        lastDay: '2026-11-16',
        activeBlocks: [{ blockId: 'b12', span: '11-01..11-05' }],
        openNotes: [{ id: 'note-1' }],
        dormantNoteCount: 1,
        peopleNames: ['主人'],
        topics: ['吃辣'],
      })
      assert.ok(mapText.includes('context_search'))
      assert.ok(mapText.includes('context_query'))
      assert.ok(!mapText.includes('湿件'), '常驻地图不含任何私聊正文')
    } finally {
      db.close()
    }
  })

  test('F6 满血只读 SQL（queryFactsSql）：自连接/窗口函数/facts⋈notes⋈beliefs 联表，且群轮快照物理 0 私聊残留', () => {
    const db = buildSampleStore(':memory:')
    try {
      ingestFacts(db, [
        { factId: 'f_sp1', seq: 20, refId: 'm00120', ts: T0 + 1 * DAY, channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', topic: '吃辣', body: '以前挺爱吃重辣火锅的。', readers: ['owner', 'fish'] },
        { factId: 'f_sp2', seq: 21, refId: 'm00121', ts: T0 + 3 * DAY, channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', topic: '吃辣', body: '那天吃了一次微辣还是有点胃热。', readers: ['owner', 'fish'] },
      ])
      ingestNotes(db, [
        { noteId: 'note-1', status: 'open', title: '报销宽带账单发票', summary: '月底前办', updatedTs: T0 + 2 * DAY, readers: ['owner', 'fish'] },
      ])
      ingestBeliefs(db, [
        { beliefId: 'ev_101', kind: 'revise', subject: 'owner', topic: '吃辣', verdict: 'refined', ts: T0 + 3 * DAY, body: '主人现在肠胃敏感改吃清淡', readers: ['owner', 'fish'] },
      ])

      // 1. 主人轮：CTE + 窗口函数 LAG + days_between 计算「吃辣」话题相邻两次讨论间隔天数
      const winSql = `
        WITH spicy AS (
          SELECT ref_id, day_key, ts, LAG(day_key) OVER (ORDER BY ts ASC) AS prev_day
          FROM facts
          WHERE topic = '吃辣'
        )
        SELECT ref_id, day_key, prev_day, days_between(prev_day, day_key) AS gap_days
        FROM spicy
        WHERE prev_day IS NOT NULL
        ORDER BY gap_days DESC
      `
      const r1 = queryFactsSql(db, { sql: winSql, audience: { mode: 'owner' } })
      assert.equal(r1.ok, true, r1.text)
      assert.ok(r1.rows.length >= 2)
      assert.ok(r1.rows[0].gap_days > 0)

      // 2. 主人轮：facts ⋈ beliefs 跨表核对 + cjk_query FTS5 MATCH
      const joinRes = queryFactsSql(db, {
        sql: `
          SELECT b.belief_id, b.verdict, COUNT(f.fact_id) AS fact_hits
          FROM beliefs b
          JOIN facts f ON f.topic = b.topic
          GROUP BY b.belief_id, b.verdict
        `,
        audience: { mode: 'owner' },
      })
      assert.equal(joinRes.ok, true, joinRes.text)
      assert.equal(joinRes.rows[0].belief_id, 'ev_101')
      assert.ok(joinRes.rows[0].fact_hits >= 3)

      const ftsRes = queryFactsSql(db, {
        sql: `SELECT f.ref_id FROM facts_fts JOIN facts f ON f.rowid = facts_fts.rowid WHERE facts_fts MATCH cjk_query('湿件')`,
        audience: { mode: 'owner' },
      })
      assert.equal(ftsRes.ok, true)
      assert.ok(ftsRes.rows.some((r) => r.ref_id === 'm00101'))

      // 3. 群 A 轮：即便执行 SELECT * FROM facts / notes / beliefs 全表扫描，私聊、群 B、私密便条与判断在内存快照中物理 0 行，且群号脱敏为 qq:group！
      const grpAll = queryFactsSql(db, {
        sql: `SELECT fact_id, channel, body FROM facts`,
        audience: { mode: 'single', chat: GROUP_A },
      })
      assert.equal(grpAll.ok, true)
      assert.ok(grpAll.rows.length > 0)
      assert.equal(grpAll.rows.some((r) => r.body.includes('湿件') || r.body.includes('排练曲目') || r.channel !== 'qq:group'), false)

      const grpNotes = queryFactsSql(db, { sql: 'SELECT * FROM notes', audience: { mode: 'single', chat: GROUP_A } })
      assert.equal(grpNotes.rowCount, 0)
      const grpBeliefs = queryFactsSql(db, { sql: 'SELECT * FROM beliefs', audience: { mode: 'single', chat: GROUP_A } })
      assert.equal(grpBeliefs.rowCount, 0)

      // 4. 危险语句拒绝，但字符串字面量里的关键字正常放行
      for (const badSql of [
        'DELETE FROM facts',
        'PRAGMA database_list',
        "ATTACH DATABASE ':memory:' AS x",
        'SELECT 1; SELECT 2',
      ]) {
        const rej = queryFactsSql(db, { sql: badSql, audience: { mode: 'owner' } })
        assert.equal(rej.ok, false, badSql)
        assert.equal(rej.error, 'SQL_REJECTED')
      }
      const litOk = queryFactsSql(db, { sql: "SELECT COUNT(*) AS n FROM facts WHERE body LIKE '%DELETE%'", audience: { mode: 'owner' } })
      assert.equal(litOk.ok, true)
    } finally {
      db.close()
    }
  })

  test('F7 B1/B2/B3/S3 安全与鲁棒性回归：脚本模式已移除、无限递归硬超时、百万行流式截断、单调墓碑与严格短语覆盖', async () => {
    const db = buildSampleStore(':memory:')
    try {
      // 1. B1：脚本模式彻底移除（无论 queryContext 还是 runFactCodeMode 一律拒绝，零 vm 零网络逃逸）
      const codeRej1 = await queryContext(db, { audience: { mode: 'owner' }, code: 'return 1' })
      const codeRej2 = await runFactCodeMode(db, { audience: { mode: 'owner' }, code: 'return 1' })
      assert.equal(codeRej1.ok, false)
      assert.equal(codeRej1.error, 'CODE_MODE_REMOVED')
      assert.equal(codeRej2.ok, false)
      assert.equal(codeRej2.error, 'CODE_MODE_REMOVED')

      // 2. B2a：randomblob / zeroblob / printf 在校验阶段即拦截
      const blobRej = await queryContext(db, {
        audience: { mode: 'owner' },
        sql: 'SELECT randomblob(300000000)',
      })
      assert.equal(blobRej.ok, false)
      assert.equal(blobRej.error, 'SQL_REJECTED')

      // 3. B2b：300 万行递归输出在 maxRows=5 下走 stmt.iterate() 读够即停（毫秒级返回、不撑爆内存）
      const memBefore = process.memoryUsage().heapUsed
      const streamRes = await queryContext(db, {
        audience: { mode: 'owner' },
        maxRows: 5,
        sql: 'WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r WHERE x < 3000000) SELECT x FROM r',
      })
      const memDeltaMb = (process.memoryUsage().heapUsed - memBefore) / (1024 * 1024)
      assert.equal(streamRes.ok, true, streamRes.text)
      assert.equal(streamRes.rows.length, 5)
      assert.equal(streamRes.truncated, true)
      assert.ok(memDeltaMb < 40, `流式读取内存增量应极小，实测 ${memDeltaMb.toFixed(1)} MB`)

      // 4. B2c：无终止聚合的无限 WITH RECURSIVE 在独立无窗口子进程中按 timeoutMs 硬超时强杀，宿主零卡死
      const t0 = Date.now()
      const infRes = await queryContext(db, {
        audience: { mode: 'single', chat: GROUP_A },
        timeoutMs: 450,
        sql: 'WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r) SELECT max(x) FROM r',
      })
      const elapsed = Date.now() - t0
      assert.equal(infRes.ok, false)
      assert.equal(infRes.error, 'SQL_TIMEOUT')
      assert.ok(elapsed < 3000, `超时强杀耗时应受控，实测 ${elapsed} ms`)

      // 超时强杀后下一条正常 SQL 自动拉起新子进程恢复服务
      const afterKill = await queryContext(db, {
        audience: { mode: 'owner' },
        sql: "SELECT COUNT(*) AS n FROM facts WHERE channel = 'qq:private'",
      })
      assert.equal(afterKill.ok, true, afterKill.text)
      assert.ok(Number(afterKill.rows[0].n) >= 5)

      // 5. B3：OneBot mid 内嵌消息撤回 + 单调性（重新入库不会复活已撤回行，也不会重进 FTS，且同步覆盖 beliefs）
      ingestFacts(db, [{
        factId: 'rt:grp:mid40001', seq: 50, refId: 'host-uuid-50', ts: T0 + 16 * DAY,
        channel: GROUP_A, speaker: 'member:30001', role: 'user', kind: 'utterance',
        body: '[某人 mid="40001"] 拼单暗号是桂花乌龙',
        readers: ['fish', 'owner', GROUP_A],
      }])
      ingestBeliefs(db, [{
        beliefId: 'b_tomb_1', kind: 'revise', subject: 'owner', topic: '暗号', verdict: 'confirmed',
        ts: T0 + 16 * DAY, body: '拼单暗号是桂花乌龙', readers: ['fish', 'owner'],
      }])
      markTombstoned(db, { ids: ['40001', 'b_tomb_1'] })
      assert.equal(searchFacts(db, { query: '桂花乌龙', audience: { mode: 'owner' } }).totalMatched, 0)

      // 再次入库同一条（tombstoned=false），单调锁保证它依然不可见
      ingestFacts(db, [{
        factId: 'rt:grp:mid40001', seq: 50, refId: 'host-uuid-50', ts: T0 + 16 * DAY,
        channel: GROUP_A, speaker: 'member:30001', role: 'user', kind: 'utterance',
        body: '[某人 mid="40001"] 拼单暗号是桂花乌龙',
        tombstoned: false,
        readers: ['fish', 'owner', GROUP_A],
      }])
      assert.equal(searchFacts(db, { query: '桂花乌龙', audience: { mode: 'owner' } }).totalMatched, 0)
      const bCheck = queryFactsSql(db, { sql: "SELECT * FROM beliefs WHERE belief_id = 'b_tomb_1'", audience: { mode: 'owner' } })
      assert.equal(bCheck.rowCount, 0, '已墓碑化的 belief 不得进入快照')

      // 6. S3：双字误召防护（「看电视」「去看医生」绝不混入「周末去看电影」计数）与 UTC+9 03:00 日界
      ingestFacts(db, [
        { factId: 'mv-1', seq: 61, refId: 'm601', ts: Date.parse('2026-12-10T01:30:00+09:00'), channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', body: '今晚在家看电视休息。', readers: ['owner', 'fish'] },
        { factId: 'mv-2', seq: 62, refId: 'm602', ts: Date.parse('2026-12-10T02:15:00+09:00'), channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', body: '明天上午请假去看医生。', readers: ['owner', 'fish'] },
        { factId: 'mv-3', seq: 63, refId: 'm603', ts: Date.parse('2026-12-10T02:40:00+09:00'), channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', body: '那我们周末去看电影吧！', readers: ['owner', 'fish'] },
      ])
      const movieAgg = aggregateFacts(db, { mode: 'count', query: '周末去看电影', audience: { mode: 'owner' } })
      assert.equal(movieAgg.summary.total, 1, '看电视与去看医生不得算进周末去看电影')
      assert.equal(movieAgg.summary.firstDay, '2026-12-09', 'UTC+9 凌晨 02:40 按 03:00 日界应归属 2026-12-09')
    } finally {
      db.close()
    }
  })

  test('F8 turn/end 准实时 WAL 增量入库（appendTurnFacts）+ 夜间全量对账自愈（reconcileFactStore）：零日内盲区、写完即放锁', () => {
    const dbFile = path.join(TMP, 'realtime-wal.db')
    // 第 1 轮结束：毫秒级增量写入
    const w1 = appendTurnFacts(dbFile, {
      facts: [
        { factId: 'rt-1', seq: 1, refId: 'm00901', ts: T0 + 25 * DAY, channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', body: '上午刚聊的新鲜事：买了新的青轴键盘。', readers: ['owner', 'fish'], unfolded: true },
      ],
      notes: [
        { noteId: 'note-rt', status: 'open', title: '试新青轴键盘手感', updatedTs: T0 + 25 * DAY },
      ],
    })
    assert.equal(w1.inserted, 1)
    assert.equal(w1.notesUpserted, 1)

    // 下一秒立刻只读打开查询：0 盲区命中！
    const ro = openFactStore(dbFile, { readOnly: true })
    try {
      const hit = searchFacts(ro, { query: '青轴键盘', audience: { mode: 'owner' } })
      assert.equal(hit.totalMatched, 1)
      assert.equal(hit.items[0].refId, 'm00901')
    } finally {
      ro.close()
    }

    // 夜间对账自愈 + 墓碑同步，且跑完后 Windows 上无残留锁可立即删除
    const rec = reconcileFactStore(dbFile, {
      facts: [
        { factId: 'rt-1', seq: 1, refId: 'm00901', ts: T0 + 25 * DAY, channel: 'qq:private:20001', speaker: 'owner', role: 'user', kind: 'utterance', body: '上午刚聊的新鲜事：买了新的青轴键盘。', readers: ['owner', 'fish'], unfolded: false },
        { factId: 'rt-2', seq: 2, refId: 'm00902', ts: T0 + 25 * DAY + 1000, channel: 'qq:private:20001', speaker: 'self', role: 'assistant', kind: 'utterance', body: '好呀，青轴打字清脆。', readers: ['owner', 'fish'], unfolded: true },
      ],
      notes: [],
      tombstones: { ids: ['m00901'] },
    })
    assert.equal(rec.inserted, 2)
    assert.equal(rec.marked, 1)

    const ro2 = openFactStore(dbFile, { readOnly: true })
    try {
      const afterTomb = searchFacts(ro2, { query: '青轴', audience: { mode: 'owner' } })
      assert.deepEqual(afterTomb.items.map((x) => x.refId), ['m00902'])
      const notesAfter = queryFactsSql(ro2, { sql: 'SELECT * FROM notes', audience: { mode: 'owner' } })
      assert.equal(notesAfter.rowCount, 0)
    } finally {
      ro2.close()
    }
  })

  test('F9 N1/B3/S3/规则3/SQL池与否定漂移回归：8000行 < 5s、异步写 0 阻塞、跨通道单行去重与撤回联动、并发超时隔离、FORMAT 封禁与零真号', async () => {
    assert.equal(FACT_SCHEMA_VERSION, 5)

    // 1. N1：8,000 行 reconcileFactStore < 5s（覆盖旧版 29s O(N^2) 最坏路径；留足共享 CI 运行器富余）+ appendTurnFactsAsync 零阻塞入队
    const n1DbFile = path.join(TMP, 'n1-8k-bench.db')
    const rows8k = Array.from({ length: 8000 }, (_, i) => ({
      factId: `rt:qq:private:10000001:${111111 + i}`,
      seq: i + 1,
      refId: `${111111 + i}`,
      msgIds: [`${111111 + i}`],
      ts: T0 + i * 1000,
      channel: 'qq:private:10000001',
      speaker: i % 2 === 0 ? 'owner' : 'fish',
      role: i % 2 === 0 ? 'user' : 'assistant',
      kind: 'utterance',
      topic: i % 20 === 0 ? '性能基准' : '',
      body: `第 ${i + 1} 条测试对话记录，验证八千行 FTS5 rowid 索引重建与小批次事务对账耗时。`,
      readers: ['fish', 'owner'],
    }))

    // 先建库落盘，再把 8,000 行全部改动触发完整的 8,000 次 FTS5 rowid DELETE + INSERT（覆盖旧版 29s O(N^2) 最坏路径）
    const tInit0 = performance.now()
    reconcileFactStore(n1DbFile, { facts: rows8k })
    const initMs = performance.now() - tInit0
    assert.ok(initMs < 5000, `首次 8,000 行建库对账必须在 5000ms 内完成，实测 ${initMs.toFixed(1)}ms`)

    const rows8kMutated = rows8k.map((r, i) => ({ ...r, unfolded: i % 2 === 0, body: `${r.body}（夜间对账复核）` }))
    const tRec0 = performance.now()
    const rec8k = reconcileFactStore(n1DbFile, { facts: rows8kMutated })
    const recMs = performance.now() - tRec0
    assert.equal(rec8k.inserted, 8000)
    assert.ok(recMs < 5000, `8,000 行全量变更 FTS5 对账必须在 5000ms 内完成，实测 ${recMs.toFixed(1)}ms`)

    const tAsyncCall0 = performance.now()
    const asyncPromise = appendTurnFactsAsync(n1DbFile, {
      facts: [{
        factId: 'rt_async_live_tail',
        seq: 8001,
        refId: '888888',
        msgIds: ['888888'],
        ts: T0 + 9_000_000,
        channel: 'qq:private:10000001',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        body: '后台异步子进程追加的琥珀核桃仁记录。',
        readers: ['fish', 'owner'],
        unfolded: true,
      }],
    })
    const syncDispatchMs = performance.now() - tAsyncCall0
    assert.ok(syncDispatchMs < 15, `appendTurnFactsAsync 宿主同步调用耗时必须 < 15ms，实测 ${syncDispatchMs.toFixed(2)}ms`)
    const asyncRes = await asyncPromise
    assert.equal(asyncRes.inserted, 1)

    // 2. 规则 3：searchFacts / aggregateFacts / queryContext 模型可见字段 0 裸 QQ 号或 6+ 位数字，且 aroundRef 兼容原始 mid 与脱敏 refId
    const ro8k = openFactStore(n1DbFile, { readOnly: true })
    try {
      const hitAsync = searchFacts(ro8k, { query: '琥珀核桃仁', audience: { mode: 'owner' } })
      assert.equal(hitAsync.totalMatched, 1)
      const visFieldsOnly = hitAsync.items.map(({ factId, refId, channel, speaker }) => ({ factId, refId, channel, speaker }))
      assert.equal(/\d{6,}/.test(JSON.stringify(visFieldsOnly)), false, 'searchFacts 模型可见标识列不得含 6+ 位裸数字')
      assert.equal(/\d{6,}/.test(hitAsync.text), false, 'searchFacts 文本不得含 6+ 位裸数字')
      assert.equal(hitAsync.items[0].channel, 'qq:private')

      // 用原始 mid="888888" 和脱敏后的 ref_<12hex> 都能做 aroundRef 展开
      const aroundByRawMid = searchFacts(ro8k, { aroundRef: '888888', aroundWindow: 1, audience: { mode: 'owner' } })
      const aroundBySafeRef = searchFacts(ro8k, { aroundRef: hitAsync.items[0].refId, aroundWindow: 1, audience: { mode: 'owner' } })
      assert.ok(aroundByRawMid.totalMatched >= 1)
      assert.equal(/\d{6,}/.test(aroundByRawMid.text), false, 'aroundRef 标题与正文不得泄露真号')
      assert.equal(aroundBySafeRef.totalMatched, aroundByRawMid.totalMatched)

      const sqlVis = await queryContext(ro8k, {
        audience: { mode: 'owner' },
        maxRows: 50,
        sql: 'SELECT fact_id, ref_id, channel, speaker FROM facts ORDER BY seq DESC LIMIT 50',
      })
      assert.equal(sqlVis.ok, true)
      assert.equal(/\d{6,}/.test(JSON.stringify(sqlVis.rows)), false, 'SQL 快照列不得含 6+ 位裸号码')
    } finally {
      ro8k.close()
    }

    const visCheck = sanitizeVisibleFactFields({
      factId: 'rt:qq:group:20000001:654321',
      refId: '654321',
      channel: 'qq:group:h1a2b3c4d5e6f0123',
      speaker: 'member:30000001',
    })
    assert.equal(visCheck.channel, 'qq:group:h1a2b3c4d5e6f0123', '保留 HMAC 群假名')
    assert.equal(/\d{6,}/.test(JSON.stringify(visCheck)), false)

    // 3. B3 + S3 跨通道单行合并去重与撤回彻底归零（rt: 带 mid="40055" + events.jsonl ev_ heard 无 mid）
    const dedupFile = path.join(TMP, 'b3-dedup-recall.db')
    appendTurnFacts(dedupFile, {
      facts: [{
        factId: 'rt_owner_msg_40055',
        seq: 1,
        refId: 'rt_owner_msg_40055',
        msgIds: ['40055'],
        ts: T0 + 50_000,
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        body: '今晚买了一盒桂花酒酿小圆子！',
        readers: ['fish', 'owner'],
        unfolded: true,
      }],
    })
    appendTurnFacts(dedupFile, {
      facts: [{
        factId: 'ev_heard_no_mid_01',
        seq: 2,
        refId: 'ev_heard_no_mid_01',
        ts: T0 + 62_000,
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'heard',
        body: '今晚买了一盒桂花酒酿小圆子',
        readers: ['fish', 'owner'],
        unfolded: true,
      }],
      beliefs: [{
        beliefId: 'b_quote_recalled',
        kind: 'utterance',
        subject: 'owner',
        topic: '夜宵',
        verdict: 'confirmed',
        ts: T0 + 63_000,
        body: '今晚买了一盒桂花酒酿小圆子',
        readers: ['fish', 'owner'],
        refs: ['ev_heard_no_mid_01'],
      }],
    })

    const roBeforeRecall = openFactStore(dedupFile, { readOnly: true })
    try {
      const cntBefore = await queryContext(roBeforeRecall, {
        audience: { mode: 'owner' },
        sql: 'SELECT COUNT(*) AS n FROM facts',
      })
      assert.equal(Number(cntBefore.rows[0].n), 1, '撤回前实时副本与 heard 副本必须合并为单行（COUNT=1）')
    } finally {
      roBeforeRecall.close()
    }

    // 撤回 mid="40055"，并模拟夜间 --reconcile 重新喂入无 mid 的 ev_heard_no_mid_01
    reconcileFactStore(dedupFile, {
      facts: [{
        factId: 'ev_heard_no_mid_01',
        seq: 2,
        refId: 'ev_heard_no_mid_01',
        ts: T0 + 62_000,
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'heard',
        body: '今晚买了一盒桂花酒酿小圆子',
        readers: ['fish', 'owner'],
      }],
      beliefs: [{
        beliefId: 'b_quote_recalled',
        kind: 'utterance',
        subject: 'owner',
        topic: '夜宵',
        verdict: 'confirmed',
        ts: T0 + 63_000,
        body: '今晚买了一盒桂花酒酿小圆子',
        readers: ['fish', 'owner'],
        refs: ['ev_heard_no_mid_01'],
      }],
      tombstones: { ids: ['40055'] },
    })

    const roAfterRecall = openFactStore(dedupFile, { readOnly: true })
    try {
      const sAfter = searchFacts(roAfterRecall, { query: '桂花酒酿小圆子', audience: { mode: 'owner' } })
      const qFactsAfter = await queryContext(roAfterRecall, { audience: { mode: 'owner' }, sql: 'SELECT * FROM facts' })
      const qBeliefsAfter = await queryContext(roAfterRecall, { audience: { mode: 'owner' }, sql: 'SELECT * FROM beliefs' })
      assert.equal(sAfter.totalMatched, 0, '撤回后 searchFacts 必须返回 0 行')
      assert.equal(qFactsAfter.rowCount, 0, '撤回并重跑对账后 SELECT * FROM facts 必须返回 0 行')
      assert.equal(qBeliefsAfter.rowCount, 0, '引用已撤回原话的 beliefs 也必须同步墓碑化')
    } finally {
      roAfterRecall.close()
    }

    // 3b. 多句原话 vs dsh-fish pickHearSentence 单句截断（带或不带末尾省略号 …）无 mid heard 副本合并 + 群场景读者交集 + 撤回清零
    const multiSentFile = path.join(TMP, 'b3-multisent-heard.db')
    appendTurnFacts(multiSentFile, {
      facts: [{
        factId: 'rt_multi_40056',
        seq: 1,
        refId: 'rt_multi_40056',
        msgIds: ['40056'],
        ts: T0 + 100_000,
        channel: 'qq:group:h1a2b3c4d5e6f0123',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        body: '备用钥匙放在玄关第二格抽屉里。看完记得撤回。',
        readers: ['fish', 'owner', 'qq:group:h1a2b3c4d5e6f0123'],
        unfolded: true,
      }],
    })
    appendTurnFacts(multiSentFile, {
      facts: [{
        factId: 'ev_heard_picked_02',
        seq: 2,
        refId: 'ev_heard_picked_02',
        ts: T0 + 104_000,
        channel: 'qq:stranger',
        speaker: 'owner',
        role: 'user',
        kind: 'heard',
        body: '备用钥匙放在玄关第二格抽屉里…',
        readers: ['fish'],
        unfolded: true,
      }],
    })

    const roMultiBefore = openFactStore(multiSentFile, { readOnly: true })
    try {
      const cntMulti = await queryContext(roMultiBefore, { audience: { mode: 'owner' }, sql: 'SELECT COUNT(*) AS n FROM facts' })
      assert.equal(Number(cntMulti.rows[0].n), 1, '多句 rt_ 与单句截断 heard 必须合并为单行（COUNT=1）')
      const grpKeepCheck = await queryContext(roMultiBefore, {
        audience: { mode: 'single', chat: 'qq:group:h1a2b3c4d5e6f0123' },
        sql: 'SELECT COUNT(*) AS n FROM facts',
      })
      assert.equal(Number(grpKeepCheck.rows[0].n), 1, 'R2：无房间信息的 heard 镜像合并后必须保留权威群读者表，群轮仍可查到')
    } finally {
      roMultiBefore.close()
    }

    reconcileFactStore(multiSentFile, {
      facts: [{
        factId: 'ev_heard_picked_02',
        seq: 2,
        refId: 'ev_heard_picked_02',
        ts: T0 + 104_000,
        channel: 'qq:stranger',
        speaker: 'owner',
        role: 'user',
        kind: 'heard',
        body: '备用钥匙放在玄关第二格抽屉里…',
        readers: ['fish'],
      }],
      tombstones: { ids: ['40056'] },
    })
    const roMultiAfter = openFactStore(multiSentFile, { readOnly: true })
    try {
      assert.equal(searchFacts(roMultiAfter, { query: '备用钥匙', audience: { mode: 'owner' } }).totalMatched, 0)
      const qMultiAfter = await queryContext(roMultiAfter, { audience: { mode: 'owner' }, sql: 'SELECT * FROM facts' })
      assert.equal(qMultiAfter.rowCount, 0, '多句原话按 mid 撤回后，重跑对账的截断 heard 副本也必须返回 0 行')
    } finally {
      roMultiAfter.close()
    }

    // 4. SQL 子进程硬化：FORMAT/PRINTF 双受众封禁、并发查询单进程超时互不连坐、坏 PATH 回退与本机路径脱敏
    const roPoolDb = openFactStore(n1DbFile, { readOnly: true })
    try {
      for (const aud of [{ mode: 'owner' }, { mode: 'single', chat: GROUP_A }]) {
        for (const badSql of ["SELECT format('%1000000000s', 'x')", "SELECT printf('%1000000000s', 'x')"]) {
          const rej = await queryContext(roPoolDb, { audience: aud, sql: badSql })
          assert.equal(rej.ok, false, `${aud.mode} 必须立即拒绝 ${badSql}`)
        }
      }

      const [resTimeout, resFast] = await Promise.all([
        queryContext(roPoolDb, {
          audience: { mode: 'owner' },
          timeoutMs: 500,
          sql: 'WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r) SELECT max(x) FROM r',
        }),
        queryContext(roPoolDb, {
          audience: { mode: 'owner' },
          timeoutMs: 5000,
          sql: 'SELECT COUNT(*) AS n FROM facts',
        }),
      ])
      assert.equal(resTimeout.ok, false)
      assert.equal(resTimeout.error, 'SQL_TIMEOUT')
      assert.equal(resFast.ok, true, `并发正常查询不得被超时查询连坐杀死：${resFast.text}`)
      assert.equal(Number(resFast.rows[0].n), 8001)

      const errRes = await queryContext(roPoolDb, {
        audience: { mode: 'owner' },
        sql: 'SELECT nonexistent_col FROM facts',
      })
      assert.equal(errRes.ok, false)
      assert.equal(/[A-Za-z]:\\Users\\/i.test(errRes.text), false)
    } finally {
      roPoolDb.close()
    }

    // 坏 node shim 目录排在 PATH 最前时自动跳过并回退 process.execPath + ELECTRON_RUN_AS_NODE=1
    const fakeBinDir = path.join(TMP, 'fake-old-node-bin')
    fs.mkdirSync(fakeBinDir, { recursive: true })
    const fakeNodeFile = path.join(fakeBinDir, process.platform === 'win32' ? 'node.exe' : 'node')
    fs.writeFileSync(fakeNodeFile, 'not-a-valid-binary')
    const rtFallback = resolveHeadlessNodeRuntime({
      env: { PATH: fakeBinDir },
      execPath: process.execPath,
    })
    assert.equal(rtFallback.command, process.execPath)
    assert.equal(rtFallback.env.ELECTRON_RUN_AS_NODE, '1')
    assert.equal(/[A-Za-z]:\\Users\\/i.test(scrubLocalPaths(`打开失败：${path.join(os.homedir(), 'secret', 'fact.db')}`)), false)

    const closedSummary = closeFactSqlWorkers()
    assert.ok(closedSummary.closedSql >= 0)

    // 5. drift-scanner：「还没买好」「还没有办完」「买好了吗」以及口语尾否定/条件未完句全部返回 0 信号
    const driftNegDb = openFactStore(':memory:')
    try {
      const baseTs = T0 + DAY
      ingestFacts(driftNegDb, [
        { factId: 'dn-1', seq: 1, refId: 'm-dn1', ts: baseTs + 10_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票还没买好。', readers: ['fish', 'owner'] },
        { factId: 'dn-2', seq: 2, refId: 'm-dn2', ts: baseTs + 20_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '手续还没有办完。', readers: ['fish', 'owner'] },
        { factId: 'dn-3', seq: 3, refId: 'm-dn3', ts: baseTs + 30_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票买好了吗？', readers: ['fish', 'owner'] },
        { factId: 'dn-4', seq: 4, refId: 'm-dn4', ts: baseTs + 40_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '蒸汽贴买好了没', readers: ['fish', 'owner'] },
        { factId: 'dn-5', seq: 5, refId: 'm-dn5', ts: baseTs + 50_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '蒸汽贴买好了没有', readers: ['fish', 'owner'] },
        { factId: 'dn-6', seq: 6, refId: 'm-dn6', ts: baseTs + 60_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '等蒸汽贴买好了再告诉你', readers: ['fish', 'owner'] },
        { factId: 'dn-7', seq: 7, refId: 'm-dn7', ts: baseTs + 70_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '如果蒸汽贴买好了', readers: ['fish', 'owner'] },
        { factId: 'dn-8', seq: 8, refId: 'm-dn8', ts: baseTs + 80_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '打算明天去把蒸汽贴买好', readers: ['fish', 'owner'] },
        { factId: 'dn-9', seq: 9, refId: 'm-dn9', ts: baseTs + 90_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '蒸汽贴快要买好了', readers: ['fish', 'owner'] },
      ])
      const negDrift = scanStateDrift({
        db: driftNegDb,
        audience: { mode: 'owner' },
        nowMs: baseTs + 120_000,
        notes: [
          { id: 'n-ticket', status: 'open', text: '买好周末车票', created: new Date(baseTs).toISOString() },
          { id: 'n-proc', status: 'open', text: '办完报销手续', created: new Date(baseTs).toISOString() },
          { id: 'n-steam', status: 'open', text: '买好护眼蒸汽贴', created: new Date(baseTs).toISOString() },
        ],
      })
      assert.equal(negDrift.signals.length, 0, `否定、疑问与条件未完句不得触发完结信号：${JSON.stringify(negDrift.signals)}`)
    } finally {
      driftNegDb.close()
    }

    // 6. 原生 C++ 内存暴涨熔断看门狗：指数拼接大串超过 512MB RSS 时由 worker_threads 看门狗立即自杀中止
    const roRssDb = openFactStore(n1DbFile, { readOnly: true })
    try {
      const tRss0 = performance.now()
      const rssBomb = await queryContext(roRssDb, {
        audience: { mode: 'owner' },
        timeoutMs: 3000,
        sql: "WITH RECURSIVE r(n,s) AS (SELECT 1,'xxxxxxxxxxxxxxxx' UNION ALL SELECT n+1, s||s FROM r WHERE n<27) SELECT length(s) FROM r",
      })
      const rssElapsed = performance.now() - tRss0
      assert.equal(rssBomb.ok, false, '原生大串膨胀必须被 512MB RSS 看门狗或超时熔断')
      assert.ok(rssElapsed < 2500, `512MB RSS 看门狗应在短时间内熔断，实测 ${rssElapsed.toFixed(1)}ms`)
    } finally {
      roRssDb.close()
    }
  })

  test('F10 R1–R5、250k 行盘背快照、有界 SQL 池、分块 v5 迁移、带密钥 HMAC、A3 演进尾栏与 drift-scanner 新守卫', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const { createHmac } = await import('node:crypto')

    // 1. R1：owner 模式物理排除 readers=['fish'] 的非主人私聊，且 sanitizeVisibleChannel/Id 保留 h<16hex>
    const r1Db = openFactStore(':memory:')
    try {
      ingestFacts(r1Db, [
        {
          factId: 'dm-owner-1', seq: 1, refId: 'm-own-1', ts: T0 + 1000,
          channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance',
          body: '主人私聊里的暗号：海盐焦糖。', readers: ['fish', 'owner'],
        },
        {
          factId: 'dm-other-1', seq: 2, refId: 'm-oth-1', ts: T0 + 2000,
          channel: 'qq:private:h1234567890abcdef', speaker: 'guest:30000001', role: 'user', kind: 'utterance',
          body: '别人私聊里的秘密：海盐焦糖秘密配方。', readers: ['fish'],
        },
      ])
      const sOwner = searchFacts(r1Db, { query: '海盐焦糖', audience: { mode: 'owner' } })
      assert.equal(sOwner.totalMatched, 1)
      assert.equal(sOwner.items[0].factId, 'dm-owner-1')
      const aOwner = aggregateFacts(r1Db, { mode: 'count', query: '海盐焦糖', audience: { mode: 'owner' } })
      assert.equal(aOwner.summary.total, 1)
      const qOwner = await queryContext(r1Db, { audience: { mode: 'owner' }, sql: 'SELECT fact_id, channel FROM facts' })
      assert.equal(qOwner.rowCount, 1)
      assert.equal(qOwner.rows[0].fact_id, 'dm-owner-1')

      const sanGroup = sanitizeVisibleFactFields({
        factId: 'qq:group:h1234567890abcdef',
        refId: 'qq:private:h1234567890abcdef',
        channel: 'qq:private:h1234567890abcdef',
        speaker: 'qq:group:h1234567890abcdef',
      })
      assert.equal(sanGroup.factId, 'qq:group:h1234567890abcdef')
      assert.equal(sanGroup.refId, 'qq:private:h1234567890abcdef')
      assert.equal(sanGroup.channel, 'qq:private:h1234567890abcdef')
      assert.equal(sanGroup.speaker, 'qq:group:h1234567890abcdef')
    } finally {
      r1Db.close()
    }

    // 2. R2：mergeFactReaders 与 v4 库被缩成 ["fish"] 的群行修复 + 单调墓碑保持
    assert.deepEqual(
      mergeFactReaders(['fish', 'owner', 'qq:group:h0123456789abcdef'], ['fish'], { kindA: 'utterance', kindB: 'heard', channel: 'qq:group:h0123456789abcdef' }),
      ['fish', 'owner', 'qq:group:h0123456789abcdef'],
    )
    assert.deepEqual(
      mergeFactReaders(['fish'], ['fish', 'owner'], { kindA: 'heard', kindB: 'utterance', channel: 'qq:private' }),
      ['fish', 'owner'],
    )
    assert.deepEqual(
      mergeFactReaders(['fish'], ['fish', 'owner'], { kindA: 'heard', kindB: 'utterance', channel: 'qq:private:h0123456789abcdef' }),
      ['fish'],
      '非主人带密钥私聊绝不扩宽',
    )

    const v4RepairFile = path.join(TMP, 'v4-r2-repair.db')
    {
      const rawV4 = new DatabaseSync(v4RepairFile)
      rawV4.exec(`
        CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE facts (
          fact_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, ref_id TEXT NOT NULL, ts INTEGER NOT NULL,
          day_key TEXT NOT NULL, channel TEXT NOT NULL, speaker TEXT NOT NULL, role TEXT NOT NULL,
          kind TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, norm_hash TEXT NOT NULL DEFAULT '',
          readers_json TEXT NOT NULL, tombstoned INTEGER NOT NULL DEFAULT 0, unfolded INTEGER NOT NULL DEFAULT 0, meta_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE VIRTUAL TABLE facts_fts USING fts5(grams, topic, tokenize = 'unicode61');
        INSERT INTO meta(k, v) VALUES ('schema_version', '4');
        INSERT INTO facts VALUES ('rt_grp_live', 1, 'm-g1', ${T0 + 1000}, '2026-11-01', 'qq:group:h0123456789abcdef', 'owner', 'user', 'utterance', '', '群里约好周日去植物园。', '', '["fish"]', 0, 0, '{}');
        INSERT INTO facts VALUES ('rt_grp_tomb', 2, 'm-g2', ${T0 + 2000}, '2026-11-01', 'qq:group:h0123456789abcdef', 'owner', 'user', 'utterance', '', '群里撤回过的暗号。', '', '["fish"]', 1, 0, '{}');
        INSERT INTO facts VALUES ('dm_non_owner', 3, 'm-d1', ${T0 + 3000}, '2026-11-01', 'qq:private:h0123456789abcdef', 'guest:30000001', 'user', 'utterance', '', '别人私聊内容。', '', '["fish"]', 0, 0, '{}');
      `)
      rawV4.close()
    }
    reconcileFactStore(v4RepairFile, {
      facts: [{
        factId: 'rt_grp_tomb', seq: 2, refId: 'm-g2', ts: T0 + 2000,
        channel: 'qq:group:h0123456789abcdef', speaker: 'owner', role: 'user', kind: 'utterance',
        body: '群里撤回过的暗号。', readers: ['fish', 'owner', 'qq:group:h0123456789abcdef'], tombstoned: false,
      }],
    })
    const repRo = openFactStore(v4RepairFile, { readOnly: true })
    try {
      assert.equal(searchFacts(repRo, { query: '植物园', audience: { mode: 'single', chat: 'qq:group:h0123456789abcdef' } }).totalMatched, 1)
      assert.equal(searchFacts(repRo, { query: '植物园', audience: { mode: 'owner' } }).totalMatched, 1)
      assert.equal(searchFacts(repRo, { query: '撤回过的暗号', audience: { mode: 'owner' } }).totalMatched, 0, '单调墓碑不可被重放复活')
      assert.equal(searchFacts(repRo, { query: '别人私聊', audience: { mode: 'owner' } }).totalMatched, 0, '非主人私聊绝不被修复扩宽')
    } finally {
      repRo.close()
    }

    // 3. R3 & R4：stripMediaAndRoutingMarkers + 两条相同“早安”不折叠 + [图片] 秘密 +25m heard 撤回清零
    assert.equal(
      stripMediaAndRoutingMarkers('[图片] [表情:微笑] [语音] [视频] [文件:a.pdf] [引用] [@全体成员] @张三 [CQ:image,file=x] 早安'),
      '早安',
    )
    const r34Db = openFactStore(':memory:')
    try {
      ingestFacts(r34Db, [
        { factId: 'rt_gm_1', seq: 1, refId: '101', msgIds: ['101'], ts: T0 + 10_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '早安', readers: ['fish', 'owner'] },
        { factId: 'rt_gm_2', seq: 2, refId: '102', msgIds: ['102'], ts: T0 + 15_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '早安', readers: ['fish', 'owner'] },
        { factId: 'rt_sec_1', seq: 3, refId: '201', msgIds: ['201'], ts: T0 + 20_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '[图片] 秘密', readers: ['fish', 'owner'] },
        { factId: 'ev_sec_heard', seq: 4, refId: 'ev_sec_heard', ts: T0 + 20_000 + 25 * 60_000, channel: 'qq:stranger', speaker: 'owner', role: 'user', kind: 'heard', body: '秘密', readers: ['fish'] },
      ])
      assert.equal(aggregateFacts(r34Db, { mode: 'count', query: '早安', audience: { mode: 'owner' } }).summary.total, 2, 'R4：不同 mid 的相同短句不可合并')
      const liveSqlCount = await queryContext(r34Db, { audience: { mode: 'owner' }, sql: "SELECT COUNT(*) AS n FROM facts WHERE body = '早安'" })
      assert.equal(Number(liveSqlCount.rows[0].n), 2)

      // 实时墓碑（未改库）：遮罩 mid=201 及其 +25m 无 mid 短文本 heard 镜像，保留 mid=102
      const liveSec = searchFacts(r34Db, { query: '秘密', audience: { mode: 'owner' }, tombstones: { ids: ['201'] } })
      assert.equal(liveSec.totalMatched, 0, 'R3：实时墓碑遮罩 [图片] 秘密 及 +25m <6字 heard 镜像')
      const liveGm = aggregateFacts(r34Db, { mode: 'count', query: '早安', audience: { mode: 'owner' }, tombstones: { ids: ['101'] } })
      assert.equal(liveGm.summary.total, 1, 'R4：仅遮罩 mid=101，mid=102 保持在世 count=1')

      // 持久化墓碑
      markTombstoned(r34Db, { ids: ['101', '201'] })
      assert.equal(aggregateFacts(r34Db, { mode: 'count', query: '早安', audience: { mode: 'owner' } }).summary.total, 1)
      assert.equal(searchFacts(r34Db, { query: '早安', audience: { mode: 'owner' } }).items[0].refId, '102')
      assert.equal(searchFacts(r34Db, { query: '秘密', audience: { mode: 'owner' } }).totalMatched, 0)
      assert.equal((await queryContext(r34Db, { audience: { mode: 'owner' }, sql: "SELECT * FROM facts WHERE body LIKE '%秘密%'" })).rowCount, 0)
    } finally {
      r34Db.close()
    }

    // 4. R5：aroundRef 按 (ts, rowid) 跨重启 seq 顺序排列 + legacy qq:private 按 readers_json 隔离
    const r5Db = openFactStore(':memory:')
    try {
      ingestFacts(r5Db, [
        { factId: 'd1-1', seq: 100, refId: 'r-d1-1', ts: T0 + 1000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '第一天第一句', topic: '周末 [qq:private:10000]\n[周一]', readers: ['fish', 'owner'] },
        { factId: 'd1-2', seq: 101, refId: 'r-d1-2', ts: T0 + 2000, channel: 'qq:private', speaker: 'fish', role: 'assistant', kind: 'utterance', body: '第一天第二句', topic: '采用主人的措辞', readers: ['fish', 'owner'] },
        { factId: 'd2-1', seq: 1, refId: 'r-d2-1', ts: T0 + DAY + 1000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '第二天重启后第一句', readers: ['fish', 'owner'] },
        { factId: 'd2-other', seq: 2, refId: 'r-d2-other', ts: T0 + DAY + 500, channel: 'qq:private', speaker: 'guest:30000002', role: 'user', kind: 'utterance', body: '非主人私聊绝不能混入主人上下文', topic: '另一个场合', readers: ['fish'] },
      ])
      const ar = searchFacts(r5Db, { aroundRef: 'r-d2-1', aroundWindow: 2, audience: { mode: 'owner' } })
      assert.deepEqual(ar.items.map((x) => x.refId), ['r-d1-1', 'r-d1-2', 'r-d2-1'])
      assert.equal(ar.items.some((x) => x.excerpt.includes('非主人私聊')), false)
      assert.match(ar.text, /fish · #采用主人的措辞 · r-d1-2\] 第一天第二句/u)
      assert.doesNotMatch(ar.text, /另一个场合/u)
      const hit = searchFacts(r5Db, { query: '第一天第一句', audience: { mode: 'owner' } })
      for (const result of [hit, ar]) {
        assert.match(result.text, /#周末\s+qq:private\s+周一/u)
        assert.doesNotMatch(result.text, /qq:private:10000|\n\[周一/u)
      }
    } finally {
      r5Db.close()
    }

    // 5. >200k 行盘背快照（250,000 行 < 512MB RSS）+ 盘背索引验证 + 有界 SQL 池（MAX_ACTIVE_SQL_WORKERS=4 FIFO）
    const big250kFile = path.join(TMP, 'big-250k.db')
    {
      const bdb = new DatabaseSync(big250kFile)
      bdb.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;')
      bdb.exec(`
        CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE facts (
          fact_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, ref_id TEXT NOT NULL, ts INTEGER NOT NULL,
          day_key TEXT NOT NULL, channel TEXT NOT NULL, speaker TEXT NOT NULL, role TEXT NOT NULL,
          kind TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
          norm_hash TEXT NOT NULL DEFAULT '', stripped_hash TEXT NOT NULL DEFAULT '',
          readers_json TEXT NOT NULL, tombstoned INTEGER NOT NULL DEFAULT 0, unfolded INTEGER NOT NULL DEFAULT 0, meta_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE VIRTUAL TABLE facts_fts USING fts5(grams, topic, tokenize = 'unicode61');
        INSERT INTO meta(k, v) VALUES ('schema_version', '5');
      `)
      const ins = bdb.prepare('INSERT INTO facts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)')
      bdb.exec('BEGIN')
      for (let i = 1; i <= 250_000; i++) {
        const dk = i <= 125_000 ? '2026-10-01' : '2026-11-01'
        ins.run(`f_${i}`, i, `r_${i}`, T0 + i, dk, 'qq:private', 'owner', 'user', 'utterance', i % 100 === 0 ? '专题' : '', `合成记录 ${i}`, '', '', '["fish","owner"]', '{}')
      }
      bdb.exec('COMMIT')
      bdb.close()
    }
    const ro250k = openFactStore(big250kFile, { readOnly: true })
    try {
      const snapCheck = projectAudienceSnapshot(ro250k, { audience: { mode: 'owner' }, includeFts: false, preferDiskBacked: true })
      try {
        assert.equal(snapCheck.__isDiskBacked, true)
        const idxs = snapCheck.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((x) => x.name)
        assert.ok(idxs.includes('idx_snap_facts_day'))
        assert.ok(idxs.includes('idx_snap_facts_speaker'))
        assert.ok(idxs.includes('idx_snap_facts_topic'))
      } finally {
        snapCheck.close()
      }

      const q250k = await queryContext(ro250k, {
        audience: { mode: 'owner' },
        timeoutMs: 5000,
        sql: 'SELECT COUNT(*) AS n, MIN(day_key) AS d1, MAX(day_key) AS d2 FROM facts',
      })
      assert.equal(q250k.ok, true, q250k.text)
      assert.equal(Number(q250k.rows[0].n), 250_000)
      assert.equal(q250k.rows[0].d1, '2026-10-01')
      assert.equal(q250k.rows[0].d2, '2026-11-01')
    } finally {
      ro250k.close()
    }

    // 有界 SQL 池：并发 8 个查询全部通过 FIFO 队列正常完成
    const poolDb = buildSampleStore(':memory:')
    try {
      const eight = await Promise.all(
        Array.from({ length: 8 }, (_, idx) =>
          queryContext(poolDb, { audience: { mode: 'owner' }, sql: `SELECT ${idx + 1} AS idx, COUNT(*) AS n FROM facts` }),
        ),
      )
      assert.equal(eight.every((r) => r.ok === true && Number(r.rows[0].n) >= 5), true)
    } finally {
      poolDb.close()
    }

    // 6. 分块 v5 迁移（2,500 行跨越 >1000 批次边界）
    const migFile = path.join(TMP, 'v4-to-v5-chunked.db')
    {
      const mdb = new DatabaseSync(migFile)
      mdb.exec(`
        CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE facts (
          fact_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, ref_id TEXT NOT NULL, ts INTEGER NOT NULL,
          day_key TEXT NOT NULL, channel TEXT NOT NULL, speaker TEXT NOT NULL, role TEXT NOT NULL,
          kind TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, norm_hash TEXT NOT NULL DEFAULT '',
          readers_json TEXT NOT NULL, tombstoned INTEGER NOT NULL DEFAULT 0, unfolded INTEGER NOT NULL DEFAULT 0, meta_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE VIRTUAL TABLE facts_fts USING fts5(grams, topic, tokenize = 'unicode61');
        INSERT INTO meta(k, v) VALUES ('schema_version', '4');
      `)
      const ins = mdb.prepare('INSERT INTO facts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)')
      mdb.exec('BEGIN')
      for (let i = 1; i <= 2500; i++) {
        ins.run(`mig_${i}`, i, `mr_${i}`, T0 + i * 100, '2026-11-01', 'qq:private', 'owner', 'user', 'utterance', '', i === 2499 ? '青瓷茶盏迁移验证' : `批量迁移第 ${i} 行`, '', '["fish","owner"]', '{}')
      }
      mdb.exec('COMMIT')
      mdb.close()
    }
    const migratedDb = openFactStore(migFile, { readOnly: false })
    try {
      assert.equal(migratedDb.prepare("SELECT v FROM meta WHERE k = 'schema_version'").get().v, '5')
      assert.equal(migratedDb.prepare("SELECT COUNT(*) AS n FROM facts WHERE stripped_hash = ''").get().n, 0)
      assert.equal(searchFacts(migratedDb, { query: '青瓷茶盏迁移验证', audience: { mode: 'owner' } }).totalMatched, 1)
    } finally {
      migratedDb.close()
    }

    // 7. loadOrCreateFactHmacKey & toKeyedPrivateChannel
    const hmacDirA = path.join(TMP, 'hmac-key-test-a')
    const key1 = loadOrCreateFactHmacKey({ fallbackKeyDir: hmacDirA })
    const key2 = loadOrCreateFactHmacKey({ fallbackKeyDir: hmacDirA })
    assert.equal(key1.length, 32)
    assert.deepEqual(key1, key2)
    const chPriv = toKeyedPrivateChannel(key1, '10000002')
    assert.match(chPriv, /^qq:private:h[0-9a-f]{16}$/)
    assert.equal(
      chPriv,
      `qq:private:h${createHmac('sha256', key1).update('qq:private:10000002').digest('hex').slice(0, 16)}`,
    )

    // 8. A3 searchFacts 关联便条与判断演进链尾栏（4 跳受众允许 + 绝不隐藏 raw facts + 群轮隔离）
    const a3Db = openFactStore(':memory:')
    try {
      ingestFacts(a3Db, [
        { factId: 'a3-f1', seq: 1, refId: 'm-a3-1', ts: T0 + 1000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', topic: '洗牙', body: '先约了周二下午洗牙。', readers: ['fish', 'owner'] },
      ])
      ingestNotes(a3Db, [
        { noteId: 'n1', status: 'done', title: '周二洗牙', supersededBy: 'n2', updatedTs: T0 + 2000, readers: ['fish', 'owner'] },
        { noteId: 'n2', status: 'done', title: '周五洗牙', supersededBy: 'n3', updatedTs: T0 + 3000, readers: ['fish', 'owner'] },
        { noteId: 'n3', status: 'open', title: '周六上午最终洗牙预约', dueDay: '2026-12-05', updatedTs: T0 + 4000, readers: ['fish', 'owner'] },
      ])
      ingestBeliefs(a3Db, [
        { beliefId: 'b1', kind: 'revise', subject: 'owner', topic: '洗牙', verdict: 'refuted', supersededBy: 'b2', ts: T0 + 2000, body: '旧的洗牙诊所太远', readers: ['fish', 'owner'] },
        { beliefId: 'b2', kind: 'revise', subject: 'owner', topic: '洗牙', verdict: 'confirmed', ts: T0 + 4000, body: '已改去街口牙科洗牙', readers: ['fish', 'owner'] },
      ])
      const a3Out = searchFacts(a3Db, { query: '洗牙', audience: { mode: 'owner' } })
      assert.equal(a3Out.totalMatched, 1, '绝不隐藏 raw facts 命中')
      assert.ok(a3Out.text.includes('关联便条与判断演进：'))
      assert.ok(a3Out.text.includes('周六上午最终洗牙预约'))
      assert.ok(a3Out.text.includes('已改去街口牙科洗牙'))
      assert.equal(a3Out.relatedState.notes[0].noteId, 'n3')
      assert.equal(a3Out.relatedState.notes[0].chain.length, 3)

      const a3Group = searchFacts(a3Db, { query: '洗牙', audience: { mode: 'single', chat: GROUP_A } })
      assert.equal(a3Group.totalMatched, 0)
      assert.equal(a3Group.relatedState, undefined)
    } finally {
      a3Db.close()
    }

    // 9. drift-scanner：REVIEW-R3 全部 5 句假阳性例句 + buildCrossAudienceFactOverview
    const r3DriftDb = openFactStore(':memory:')
    try {
      const baseTs = T0 + DAY
      ingestFacts(r3DriftDb, [
        { factId: 'r3d-1', seq: 1, refId: 'm-r3d1', ts: baseTs + 10_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票快弄好了。', readers: ['fish', 'owner'] },
        { factId: 'r3d-2', seq: 2, refId: 'm-r3d2', ts: baseTs + 20_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票明天就买好。', readers: ['fish', 'owner'] },
        { factId: 'r3d-3', seq: 3, refId: 'm-r3d3', ts: baseTs + 30_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票差点就买好了。', readers: ['fish', 'owner'] },
        { factId: 'r3d-4', seq: 4, refId: 'm-r3d4', ts: baseTs + 40_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '车票希望能订好。', readers: ['fish', 'owner'] },
        { factId: 'r3d-5', seq: 5, refId: 'm-r3d5', ts: baseTs + 50_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '别人说他那份车票买好了。', readers: ['fish', 'owner'] },
      ])
      const r3Scan = scanStateDrift({
        db: r3DriftDb,
        audience: { mode: 'owner' },
        nowMs: baseTs + 120_000,
        notes: [{ id: 'n-r3-tkt', status: 'open', text: '买好周末车票', created: new Date(baseTs).toISOString() }],
      })
      assert.equal(r3Scan.signals.length, 0, `REVIEW-R3 五类未完结/将来/转述句不得误触发：${JSON.stringify(r3Scan.signals)}`)
      const overview = buildCrossAudienceFactOverview({ totalFacts: 42, firstDay: '2026-10-01', lastDay: '2026-12-09' })
      assert.ok(overview.includes('2026-10-01') && overview.includes('2026-12-09') && overview.includes('42'))
      assert.equal(overview.includes('车票'), false)
    } finally {
      r3DriftDb.close()
    }

    // 10. R4 belief->fact 跨 mid 撤回隔离：ev_u_dup1(mid=10002) + ev_u_dup2(mid=10003) + 同名 beliefs，撤回 10002 后重跑 reconcileFactStore，ev_u_dup2 必须保持在世
    const dupBeliefFile = path.join(TMP, 'r4-belief-dup-isolation.db')
    const dupFacts = [
      {
        factId: 'ev_u_dup1', seq: 1, refId: 'ev_u_dup1', msgIds: ['10002'],
        ts: T0 + 10_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance',
        body: '今天喝了美式', readers: ['fish', 'owner'],
      },
      {
        factId: 'ev_u_dup2', seq: 2, refId: 'ev_u_dup2', msgIds: ['10003'],
        ts: T0 + 70_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance',
        body: '今天喝了美式', readers: ['fish', 'owner'],
      },
    ]
    const dupBeliefs = [
      {
        beliefId: 'ev_u_dup1', kind: 'utterance', subject: 'owner', topic: '咖啡', verdict: 'confirmed',
        ts: T0 + 10_000, body: '今天喝了美式', readers: ['fish', 'owner'], refs: ['ev_u_dup1'],
      },
      {
        beliefId: 'ev_u_dup2', kind: 'utterance', subject: 'owner', topic: '咖啡', verdict: 'confirmed',
        ts: T0 + 70_000, body: '今天喝了美式', readers: ['fish', 'owner'], refs: ['ev_u_dup2'],
      },
    ]
    reconcileFactStore(dupBeliefFile, {
      facts: dupFacts,
      beliefs: dupBeliefs,
      tombstones: { ids: ['10002'] },
    })
    reconcileFactStore(dupBeliefFile, {
      facts: dupFacts,
      beliefs: dupBeliefs,
      tombstones: { ids: ['10002'] },
    })
    const roDup = openFactStore(dupBeliefFile, { readOnly: true })
    try {
      const qFacts = await queryContext(roDup, { audience: { mode: 'owner' }, sql: 'SELECT fact_id, ref_id FROM facts' })
      assert.equal(qFacts.rowCount, 1, 'ev_u_dup2(mid=10003) 跨对账后必须保持在世 COUNT=1')
      assert.equal(qFacts.rows[0].fact_id, 'ev_u_dup2')
      const qBeliefs = await queryContext(roDup, { audience: { mode: 'owner' }, sql: 'SELECT belief_id FROM beliefs' })
      assert.equal(qBeliefs.rowCount, 1, 'ev_u_dup2 关联 belief 不得被跨 mid 误杀')
      assert.equal(qBeliefs.rows[0].belief_id, 'ev_u_dup2')
    } finally {
      roDup.close()
    }

    // 11. drift-scanner 收紧守卫（将来/祈使/跨分句误配）与 findRedundantStateClusters
    const guardDb = openFactStore(':memory:')
    try {
      const gTs = T0 + DAY
      ingestFacts(guardDb, [
        { factId: 'g-f1', seq: 1, refId: 'm-g1', ts: gTs + 10_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '明天去超市，顺便把梨买好。', readers: ['fish', 'owner'] },
        { factId: 'g-f2', seq: 2, refId: 'm-g2', ts: gTs + 20_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '记得把梨买好。', readers: ['fish', 'owner'] },
        { factId: 'g-f3', seq: 3, refId: 'm-g3', ts: gTs + 30_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '明天去超市，顺便把梨买好了。', readers: ['fish', 'owner'] },
        { factId: 'g-f4', seq: 4, refId: 'm-g4', ts: gTs + 40_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '记得把梨买好了。', readers: ['fish', 'owner'] },
        { factId: 'g-f5', seq: 5, refId: 'm-g5', ts: gTs + 50_000, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '刚才把桌面弄好了，晚上吃梨。', readers: ['fish', 'owner'] },
      ])
      const noFalseDrift = scanStateDrift({
        db: guardDb,
        audience: { mode: 'owner' },
        nowMs: gTs + 120_000,
        singleCluster: false,
        notes: [
          { id: 'n-pear-1', status: 'open', text: '把梨买好', created: new Date(gTs).toISOString() },
          { id: 'n-pear-2', status: 'open', text: '晚上吃梨', created: new Date(gTs).toISOString() },
          { id: 'n-pear-3', status: 'open', text: '吃梨', created: new Date(gTs).toISOString() },
          { id: 'n-pear-4', status: 'open', text: '晚上去吃梨', created: new Date(gTs).toISOString() },
        ],
      })
      assert.equal(noFalseDrift.signals.length, 0, `将来/祈使与跨分句无关词不得误触发：${JSON.stringify(noFalseDrift.signals)}`)

      const sameClauseOk = scanStateDrift({
        db: guardDb,
        audience: { mode: 'owner' },
        nowMs: gTs + 120_000,
        notes: [
          { id: 'n-desk', status: 'open', text: '整理桌面', created: new Date(gTs).toISOString() },
        ],
      })
      assert.equal(sameClauseOk.signals.length, 1)
      assert.equal(sameClauseOk.signals[0].noteId, 'n-desk')
      assert.equal(sameClauseOk.signals[0].hitRef, 'm-g5')
    } finally {
      guardDb.close()
    }

    const redundant = findRedundantStateClusters({
      jaccardThreshold: 0.65,
      notes: [
        { id: 'n-dup-1', status: 'open', text: '去五金店买厨房不锈钢门把手' },
        { id: 'n-dup-2', status: 'open', text: '记得去五金店买厨房不锈钢门把手' },
        { id: 'n-uniq', status: 'open', text: '周六上午去社区医院体检' },
        { id: 'n-closed', status: 'done', text: '去五金店买厨房不锈钢门把手' },
        { id: 'n-dormant', status: 'open', dormant: true, text: '去五金店买厨房不锈钢门把手' },
      ],
      beliefs: [
        { id: 'b-dup-1', topic: '饮品', verdict: 'confirmed', text: '最近晚上喝浓普洱容易失眠睡不着' },
        { id: 'b-dup-2', topic: '睡前喝茶', verdict: 'confirmed', text: '晚上喝浓普洱容易失眠睡不着' },
        { id: 'b-refuted', topic: '饮品', verdict: 'refuted', text: '晚上喝浓普洱容易失眠睡不着' },
      ],
    })
    assert.equal(redundant.length, 2)
    assert.equal(redundant[0].kind, 'note')
    assert.deepEqual(redundant[0].items.map((x) => x.id), ['n-dup-1', 'n-dup-2'])
    assert.equal(redundant[1].kind, 'belief')
    assert.deepEqual(redundant[1].items.map((x) => x.id), ['b-dup-1', 'b-dup-2'])
  })
})

test('末尾的省略号：去得和以前一样，一长串点不会卡住', () => {
  const before = (t) => t.replace(/(?:…|\.{2,})+\s*$/g, '')
  for (const t of ['', '.', '..', '好的……', '好的... \n', '好的.', '好。…', '…', 'a..…..', 'a.….', 'a….', 'a.. .', 'a.. b', ' .. ', 'a\u3000']) assert.equal(dropTrailingDots(t), before(t), JSON.stringify(t))
  // 短串用旧写法逐个对，长到旧写法跑不完的只看新写法多久
  const chars = ['.', '.', '…', ' ', '\n', 'a']
  let n = 7
  for (let i = 0; i < 20_000; i++) {
    let t = ''
    for (let k = i % 12; k > 0; k--) { n = (n * 1103515245 + 12345) % 2147483648; t += chars[Math.floor(n / 65536) % chars.length] }
    assert.equal(dropTrailingDots(t), before(t), JSON.stringify(t))
  }
  const toc = `第一章${'.'.repeat(100_000)}12`
  const db = openFactStore(':memory:')
  const t0 = performance.now()
  ingestFacts(db, [{ factId: 'toc', seq: 1, refId: 'm1', ts: Date.UTC(2026, 10, 1), channel: 'claude:desk', speaker: 'owner', role: 'user', kind: 'utterance', topic: '', body: toc, readers: ['fish', 'owner'] }])
  assert.equal(searchFacts(db, { query: '第一章', audience: { mode: 'owner' } }).totalMatched, 1)
  assert.ok(performance.now() - t0 < 5000)
  db.close()
})

describe('fact-store：时区存在库里，写和读用同一个（0.2.6）', () => {
  const owner = { audience: { mode: 'owner' } }
  const fact = (ts, id = 'tz-1') => ({ factId: id, seq: 1, refId: 'm-' + id, ts, channel: 'qq:private', speaker: 'owner', role: 'user', kind: 'utterance', body: '窗台上的薄荷发芽了', readers: ['fish', 'owner'] })
  const dayOf = (file) => {
    const db = openFactStore(file, { readOnly: true })
    try { return db.prepare('SELECT day_key FROM facts').get().day_key } finally { db.close() }
  }
  // 11 月 1 日 19:30（UTC）：UTC+9 是 2 日 04:30，已经过了换日；UTC-5 是 1 日 14:30
  const TS = Date.parse('2026-11-01T19:30:00.000Z')

  test('新库记建库那台机器的时区；谁都不传，写的 day_key 和按日期查的界也对得上', () => {
    const file = path.join(TMP, 'tz-new.db')
    const mod = new URL('../fact-store.mjs', import.meta.url).href
    // 在另一个时区的进程里建库、写一条，不传时区（桥就是这样写的）
    const code = `import { appendTurnFacts, appendTurnFactsAsync, closeFactSqlWorkers } from ${JSON.stringify(mod)}
await appendTurnFactsAsync(process.argv[1], { facts: [${JSON.stringify(fact(TS))}] })
appendTurnFacts(process.argv[2], { facts: [${JSON.stringify(fact(TS))}] })
closeFactSqlWorkers()`
    const sync = path.join(TMP, 'tz-new-sync.db')
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, file, sync], { env: { ...process.env, TZ: 'America/Bogota' }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(r.status, 0, r.stderr)
    for (const f of [file, sync]) {
      assert.equal(dayOf(f), '2026-11-01', f)
      const db = openFactStore(f, { readOnly: true })
      try {
        assert.equal(factTzOffsetMin(db), -300, f)
        // 这边的进程在别的时区，查的时候照库里的算
        assert.equal(searchFacts(db, { query: '薄荷', since: '2026-11-01', until: '2026-11-01', ...owner }).totalMatched, 1)
        assert.equal(searchFacts(db, { query: '薄荷', since: '2026-11-02', until: '2026-11-02', ...owner }).totalMatched, 0)
        assert.equal(aggregateFacts(db, { mode: 'count', since: '2026-11-01', until: '2026-11-01', ...owner }).summary.total, 1)
      } finally {
        db.close()
      }
    }
  })

  test('0.2.6 以前建的库没记时区：读按 540，接着写也按 540 并补记，不会改成本机的', () => {
    const file = path.join(TMP, 'tz-old.db')
    openFactStore(file, { tzOffsetMin: -300 }).close()
    const raw = new DatabaseSync(file)
    raw.exec("DELETE FROM meta WHERE k = 'tz_offset_min'")
    raw.close()
    const ro = openFactStore(file, { readOnly: true })
    assert.equal(factTzOffsetMin(ro), 540)
    ro.close()
    const code = `import { appendTurnFacts } from ${JSON.stringify(new URL('../fact-store.mjs', import.meta.url).href)}
appendTurnFacts(process.argv[1], { facts: [${JSON.stringify(fact(TS))}] })`
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, file], { env: { ...process.env, TZ: 'America/Bogota' }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(dayOf(file), '2026-11-02')
    const db = openFactStore(file)
    try {
      assert.equal(db.prepare("SELECT v FROM meta WHERE k = 'tz_offset_min'").get().v, '540')
      ingestBeliefs(db, [{ beliefId: 'b-tz', ts: TS, body: '薄荷喜欢晒太阳', readers: ['fish', 'owner'] }])
      assert.equal(db.prepare('SELECT day_key FROM beliefs').get().day_key, '2026-11-02')
    } finally {
      db.close()
    }
  })

  test('再打开不改已经记下的；建库时给了时区就记那个，写得不对的当没给', () => {
    const file = path.join(TMP, 'tz-keep.db')
    openFactStore(file, { tzOffsetMin: 330 }).close()
    const db = openFactStore(file, { tzOffsetMin: 60 })
    assert.equal(factTzOffsetMin(db), 330)
    db.close()
    for (const bad of [900, 1.5, 'x', null]) {
      const mem = openFactStore(':memory:', { tzOffsetMin: bad })
      assert.equal(factTzOffsetMin(mem), localTzOffsetMin(), String(bad))
      mem.close()
    }
    const rec = path.join(TMP, 'tz-reconcile.db')
    reconcileFactStore(rec, { facts: [fact(TS)] }, { tzOffsetMin: -300 })
    assert.equal(dayOf(rec), '2026-11-01')
  })

  test('tzLabel：整点、半点、零、往西', () => {
    assert.deepEqual([540, 330, 0, -210, -300].map(tzLabel), ['UTC+9', 'UTC+5:30', 'UTC', 'UTC-3:30', 'UTC-5'])
  })
})
