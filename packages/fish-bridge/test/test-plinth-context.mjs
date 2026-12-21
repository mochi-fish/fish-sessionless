// Plinth 上下文引擎桥接层测试：
// 1) 范围外未请求功能已移除（Nowledge Mem 与 context_aggregate 不被桥拦截，无摩擦账落盘）
// 2) local-bridge.directory.json 活跃/静置便条分流计数 + fact.db 只读统计与 context_search / context_query 指路（零私密原句）
// 3) local-bridge.offer.json + fact.db 索引 FTS5 递旧话（100,000 行 < 20ms、隐性指代锚点唤醒、群轮零注入、墓碑过滤、ID 真号脱敏、JSONL 512KB 尾读兜底）
// 4) 干净原话后台异步入库（零真号 fact_id / ref_id / channel / speaker、HMAC 群假名、OneBot mid 撤回单调墓碑）+ turn/end 同步钩子
// 5) local-bridge.nightly-signals.json 夜里零代写客观对照对（拒祈使句、S4 入站消息末尾注入）
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openFactStore, ingestFacts, ingestNotes, ingestBeliefs, markTombstoned, searchFacts } from '@mochi-fish/ledger-core/fact-store'
import { GROUP, GUEST, LABEL, OWNER, done, identity, mount, ok, until } from './_harness.mjs'

const id = await identity({ features: { desk: true } })

// 预建一份只含合成假数据的 fact.db（走 openFactStore 正式 schema）
const m = await mount({ name: 'plinth-context', identity: id })
const factDbPath = join(m.tmp, 'synthetic-fact.db')
{
  const db = openFactStore(factDbPath)
  try {
    const oldTs = Date.now() - 5 * 86_400_000
    ingestFacts(db, [
      {
        factId: 'rt:qq:private:10000011:30000011',
        ts: oldTs,
        dayKey: '2026-12-01',
        speaker: 'owner',
        channel: 'qq:private',
        body: '桂花乌龙茶泡久了有点涩，下次少放半勺茶叶',
        topic: '桂花乌龙茶',
        readers: ['fish', 'owner'],
        kind: 'utterance',
        refId: '30000011',
      },
      {
        factId: 'fact-tomb-1',
        ts: oldTs + 1000,
        dayKey: '2026-12-01',
        speaker: 'owner',
        channel: 'qq:private',
        body: '桂花乌龙茶撤回掉的那一句秘密口令',
        topic: '桂花乌龙茶',
        readers: ['fish', 'owner'],
        kind: 'utterance',
        refId: 'm-tomb-1',
      },
      {
        factId: 'fact-grp-only',
        ts: oldTs + 2000,
        dayKey: '2026-12-01',
        speaker: 'member:阿明',
        channel: 'qq:group:h0123456789abcdef',
        body: '群里外人聊的桂花乌龙茶拼单暗号',
        topic: '桂花乌龙茶',
        readers: ['fish', 'qq:group:h0123456789abcdef'],
        kind: 'utterance',
        refId: 'm-grp-1',
      },
      {
        factId: 'rt_10000012_30000012',
        ts: oldTs + 2500,
        dayKey: '2026-12-02',
        speaker: 'owner',
        channel: 'qq:private',
        body: '武夷山岩茶大红袍第一泡要快出汤',
        topic: '武夷山岩茶',
        readers: ['fish', 'owner'],
        kind: 'utterance',
        refId: 'msg_30000012',
      },
      {
        factId: ['rt_447', '494ef', '0000009f'].join(''),
        ts: oldTs + 3000,
        dayKey: '2026-12-02',
        speaker: 'owner',
        channel: 'qq:private',
        body: '武夷山岩茶肉桂香气带一点辛辣桂皮味',
        topic: '武夷山岩茶',
        readers: ['fish', 'owner'],
        kind: 'utterance',
      },
      {
        factId: 'fact-fish-only-dm',
        ts: oldTs + 3500,
        dayKey: '2026-12-02',
        speaker: 'member:小灰',
        channel: 'qq:private:h0123456789abcdef',
        body: '路人私聊暗语冰镇杨梅配气泡水',
        topic: '冰镇杨梅',
        readers: ['fish'],
        kind: 'utterance',
      },
    ])
    markTombstoned(db, { ids: ['fact-tomb-1'] })
    ingestNotes(db, [
      {
        noteId: 'note-stomach-1',
        title: '胃不舒服那阵子记得问问少喝冰美式了没',
        status: 'open',
        dormant: false,
        updatedTs: oldTs + 4000,
        readers: ['fish', 'owner'],
      },
    ])
    ingestBeliefs(db, [
      {
        beliefId: 'ev_01PLINTHBELIEF000000000001',
        ts: oldTs + 5000,
        dayKey: '2026-12-01',
        topic: '桂花乌龙茶',
        body: '泡三分钟以内最香，泡久会苦涩',
        verdict: 'confirmed',
        readers: ['fish', 'owner'],
      },
    ])
  } finally {
    db.close()
  }
}

// 1) 确认范围外的 Mem 整组隐藏与工具收窄开关已彻底移除：Nowledge Mem 与 context_aggregate 均畅通无阻
const memTool = 'mcp__nowledge_mem__memory_search'
m.turn(1, '桌面上打一句', { kind: 'user', clientTimeZone: 'UTC' })
ok(m.runGuards({ name: memTool, arguments: { query: '乌龙茶' } }) === undefined, 'p1 Nowledge Mem 工具每轮正常放行、不被桥拦截')
ok(
  m.runGuards({ name: 'context_aggregate', arguments: { mode: 'count' } }) === undefined
    && m.runGuards({ name: 'context_query', arguments: { sql: 'SELECT 1' } }) === undefined,
  'p2 context_aggregate 与 context_query 均正常放行、无范围外收窄开关',
)
m.endTurn(1)

// 2) 常驻时间目录：真实 dsh-fish notes.json + events.jsonl nshow: 活跃/静置便条分流计数 + fact.db 统计与指路（零私密原句）
const [twentyDaysAgo, firstShow, secondShow] = [20, 18, 16].map((days) => new Date(Date.now() - days * 86_400_000).toISOString())
writeFileSync(join(m.fishRoot, 'events.jsonl'), [
  JSON.stringify({ id: 'ev_01NSHOW0000000000000000001', type: 'meta', ts: firstShow, text: `nshow:n2 ${firstShow.slice(0, 10)}` }),
  JSON.stringify({ id: 'ev_01NSHOW0000000000000000002', type: 'meta', ts: secondShow, text: `nshow:n2 ${secondShow.slice(0, 10)}` }),
].join('\n') + '\n')
writeFileSync(join(m.fishRoot, 'notes.json'), JSON.stringify([
  { id: 'n1', text: '周末提醒买茶叶', status: 'open', due: '', waiting: '', created: new Date().toISOString(), revisedAt: null, progress: [] },
  { id: 'n2', text: '很久没动过的泛泛旧念头', status: 'open', due: '', waiting: '', created: twentyDaysAgo, revisedAt: null, progress: [] },
  { id: 'n3', text: '已经办完的旧便条', status: 'done', due: '', waiting: '', created: twentyDaysAgo, closedAt: twentyDaysAgo, progress: [] },
]))
writeFileSync(join(m.stateDir, 'local-bridge.directory.json'), JSON.stringify({ on: true, plinthTools: true, factDb: factDbPath }))
const asmDir = await m.assemble([{ name: 'fish:identity', order: 100, text: '身份' }])
const dirSec = asmDir.sections.find((s) => s.name === 'fish:directory')?.text ?? ''
ok(dirSec.includes('当前活跃 1 张（另有 1 张静置') && dirSec.includes('context_search') && dirSec.includes('context_query'), 'p3 时间目录区分活跃与静置便条并给出 context_search / context_query 指路')
ok(dirSec.includes('事实库') && !dirSec.includes('桂花乌龙茶') && !dirSec.includes('冰美式'), 'p4 时间目录只含日期与条数统计，物理零私密原词进入共享系统提示')

// 3) 递旧话 FTS5 索引检索：群轮物理零泄漏 + 隐性指代锚点 + 字面命中与 ID 脱敏 + 墓碑过滤
const ChatBridge = await m.ChatBridge()
await until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
const { OneBotConnection } = await import(pathToFileURL(join(m.onebotLib, 'connection.js')).href)
const ob = new ChatBridge({ admins: [OWNER], groups: [GROUP], selfId: '20000' })
ob.onSessionEvent()
const obConn = new OneBotConnection()
writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
writeFileSync(join(m.stateDir, 'local-bridge.offer.json'), JSON.stringify({ mode: 'on', minScore: 1.5, factDb: factDbPath, stateAnchors: true }))
writeFileSync(join(m.stateDir, 'local-bridge.resident-map.json'), JSON.stringify({
  stateAnchors: [
    { kind: '在办便条', id: 'note-stomach-1', summary: '胃不舒服那阵子', readers: ['fish', 'owner'] },
    { kind: '在办便条', id: 'note-other', summary: '下周整理书架', readers: ['fish', 'owner'] },
  ],
}))

// 3a) 群友轮：即使带实词与隐性指代，也绝不注入任何私密事实或状态锚点
await ob.dispatchFollowup(`group:${GROUP}`, `<user_message qq="${GUEST}" nickname="阿明" mid="m10">\n今天还是老样子，桂花乌龙茶怎么泡\n</user_message>`, 'member', '阿明')
await until(() => m.prompts.length >= 1)
const grpPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
ok(!grpPromptText.includes('少放半勺') && !grpPromptText.includes('冰美式') && !grpPromptText.includes('拼单暗号'), 'p5 群友轮绝对零注入私密事实与状态锚点')

// 3b) 主人私聊隐性指代（「今天还是老样子」与新拓展口语「后来呢」、单字/短追问「胃呢」）：唤醒近期状态锚点；群轮零泄漏
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m11">\n今天还是老样子\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= 2)
const anaPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
ok(anaPromptText.includes('近期挂着的线索锚点') && anaPromptText.includes('冰美式'), 'p6 主人隐性指代（「今天还是老样子」）唤醒近期状态锚点')

const pBeforeAnaphoraExtra = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m11b">\n后来呢\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeAnaphoraExtra + 1)
const anaExtraText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m11c">\n胃呢\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeAnaphoraExtra + 2)
const shortHitText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
await ob.dispatchFollowup(`group:${GROUP}`, `<user_message qq="${GUEST}" nickname="阿明" mid="m11g">\n胃呢\n</user_message>`, 'member', '阿明')
await until(() => m.prompts.length >= pBeforeAnaphoraExtra + 3)
const grpShortText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
ok(
  anaExtraText.includes('近期挂着的线索锚点')
    && anaExtraText.includes('冰美式')
    && shortHitText.includes('近期挂着的线索锚点')
    && shortHitText.includes('冰美式')
    && !grpShortText.includes('冰美式'),
  'p6a 拓展隐性指代（「后来呢」）与单命中短追问（「胃呢」）唤醒主人锚点，且群轮零泄漏',
)

ok(
  anaExtraText.split('（note-stomach-1）').length === 2
    && !anaExtraText.includes('下周整理书架')
    && shortHitText.split('（note-stomach-1）').length === 2,
  'p6c 事实库和地图里的同编号便条只递一次，较低排名的线索不补位',
)

// R1: readers=['fish'] 的非主人私聊在主人轮绝对不得进入递旧话
const pBeforeR1 = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m11r1">\n上次说的冰镇杨梅配气泡水怎么样\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeR1 + 1)
const r1PromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
ok(!r1PromptText.includes('路人私聊暗语') && !r1PromptText.includes('整理程序按字面找的旧话'), 'p6b R1 非主人私聊（readers=["fish"]）在主人轮物理排除')

// 3c) 主人私聊字面命中（「桂花乌龙茶」）：命中私聊事实 + 关联线索卡，过滤墓碑与群行，并抹除旧行 ID 中的真号
const pBeforeLit = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m12">\n上次那个桂花乌龙茶泡多久来着\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeLit + 1)
const litPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
const litOfferPart = litPromptText.slice(litPromptText.indexOf('（整理程序按字面找的旧话'))
ok(litPromptText.includes('少放半勺茶叶') && litPromptText.includes('关联线索卡') && litPromptText.includes('泡三分钟以内最香'), 'p7 主人字面命中 fact.db 旧话并附带同话题判断线索卡')
ok(
  !litPromptText.includes('秘密口令')
    && !litPromptText.includes('拼单暗号')
    && !litOfferPart.includes('10000011')
    && !litOfferPart.includes('30000011')
    && !/\d{6,}/.test(litOfferPart)
    && !/qq:(?:group|private):\d{5,}/.test(litOfferPart),
  'p8 墓碑撤回行与非纯主人受众行物理排除，且递旧话摘录括号 ID 彻底脱敏零 6+ 位数字',
)

// 3c-2) 下划线长数字 ID（rt_10000012_30000012）与含 6+ 位十进制串的十六进制摘要（rt_447494ef0000009f）对齐 safeHex12 且 aroundRef 100% 互通
const prevPromptsBeforeRock = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m12rock">\n上次说的武夷山岩茶大红袍和肉桂怎么泡\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= prevPromptsBeforeRock + 1)
const rockPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
const rockOfferPart = rockPromptText.slice(rockPromptText.indexOf('（整理程序按字面找的旧话'))
const rockFactLines = rockOfferPart.split('\n').filter((l) => l.startsWith('- ') && !l.startsWith('- 关联线索卡｜')).join('\n')
const rockRefIds = [...rockFactLines.matchAll(/（(ref_[0-9a-f]{12})）/g)].map((x) => x[1])
{
  const rdb = openFactStore(factDbPath, { readOnly: true })
  try {
    const aroundOk = rockRefIds.length === 2 && rockRefIds.every((rid) => {
      const res = searchFacts(rdb, { aroundRef: rid, aroundWindow: 1, audience: { mode: 'owner' } })
      return res.ok === true && Array.isArray(res.items) && res.items.length >= 1 && String(res.text ?? '').includes('武夷山岩茶')
    })
    ok(
      rockOfferPart.includes('大红袍第一泡要快出汤')
        && rockOfferPart.includes('肉桂香气带一点辛辣桂皮味')
        && !/\d{5,}/.test(rockOfferPart)
        && aroundOk,
      'p8a 下划线长数字与十进制连号 hex ID 均按 safeHex12 脱敏为 ref_<12hex>，且与 context_search aroundRef 完全一致',
    )
  } finally {
    rdb.close()
  }
}

// 3c-3) 防检索劫持：大段围栏代码块、URL 与多行 > 引用块里的无关词 + 「帮我看看」不得劫持递旧话；纯贴码直接跳过
const stBeforeHijack = await m.readStatus()
const pBeforeHijack = m.prompts.length
const hijackPaste = [
  '```js',
  'const memo = "桂花乌龙茶泡久了有点涩，武夷山岩茶大红袍第一泡要快出汤"',
  'const note = "少喝冰美式 景德镇青花盖碗"',
  '```',
  'https://example.com/tea/桂花乌龙茶/大红袍?ref=冰美式',
  '> 桂花乌龙茶泡久了有点涩，下次少放半勺茶叶',
  '> 武夷山岩茶肉桂香气带一点辛辣桂皮味',
  '帮我看看',
].join('\n')
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m12hijack">\n${hijackPaste}\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeHijack + 1)
const hijackPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
const stBeforePureCode = await m.readStatus()
const pBeforePureCode = m.prompts.length
await ob.dispatchFollowup(
  `private:${OWNER}`,
  `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m12purecode">\n\`\`\`ts\nconst tea = '桂花乌龙茶 大红袍'\n\`\`\`\nhttps://example.com/茶\n> 少喝冰美式\n</user_message>`,
  'admin',
  LABEL,
)
await until(() => m.prompts.length >= pBeforePureCode + 1)
const pureCodePromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
const stAfterPureCode = await m.readStatus()
ok(
  !hijackPromptText.includes('泡三分钟以内最香')
    && !hijackPromptText.includes('胃不舒服那阵子')
    && !hijackPromptText.includes('整理程序按字面找的旧话')
    && !hijackPromptText.includes('近期挂着的线索锚点')
    && !hijackPromptText.includes('ref_')
    && (stBeforePureCode.offer?.injected ?? -1) === (stBeforeHijack.offer?.injected ?? -2)
    && !pureCodePromptText.includes('整理程序按字面找的旧话')
    && !pureCodePromptText.includes('近期挂着的线索锚点')
    && (stAfterPureCode.offer?.skippedShort ?? 0) > (stBeforePureCode.offer?.skippedShort ?? 0),
  'p8a-hijack 长代码块/URL/多行引用里的关键词 + 「帮我看看」及纯粘贴代码块均不劫持递旧话',
)

// 3d) 100,000 行大表递旧话性能基准（索引 FTS5 查询 < 20ms，兼容无 fact_id 列的 rowid FTS5 schema，零全表扫描、零真号泄漏）
const bigDbPath = join(m.tmp, 'big-100k-fact.db')
{
  // Windows 上逐页写十万行 WAL 比查询慢得多。先在内存造数据，再从磁盘冷读。
  const bdb = new DatabaseSync(':memory:')
  try {
    bdb.exec(`
      CREATE TABLE facts (
        fact_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL DEFAULT 0,
        ref_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        day_key TEXT NOT NULL,
        channel TEXT NOT NULL,
        speaker TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        kind TEXT NOT NULL DEFAULT 'utterance',
        topic TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        readers_json TEXT NOT NULL,
        tombstoned INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE fact_refs (
        ref_id TEXT NOT NULL,
        fact_id TEXT NOT NULL,
        PRIMARY KEY (ref_id, fact_id)
      );
      CREATE INDEX idx_fact_refs_fact ON fact_refs(fact_id);
      CREATE VIRTUAL TABLE facts_fts USING fts5(grams, topic, tokenize = 'unicode61');
    `)
    const baseTs = Date.now() - 10 * 86_400_000
    const insFact = bdb.prepare('INSERT INTO facts (fact_id, seq, ref_id, ts, day_key, channel, speaker, body, readers_json, tombstoned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
    const insFts = bdb.prepare('INSERT INTO facts_fts (rowid, grams, topic) VALUES (?, ?, ?)')
    const fillerGrams = 'u4eca u5929 b4eca_5929 u65e5 u5e38 b65e5_5e38 u95f2 u804a b95f2_804a'
    const targetRow = 85_432
    // 目标行特意见证旧式含长号 ID 被递旧话自动脱敏，正文含「景德镇青花盖碗」
    const targetGrams = 'u4eca u5929 b4eca_5929 u666f u5fb7 b666f_5fb7 u5fb7 u9547 b5fb7_9547 u9752 u82b1 b9752_82b1 u76d6 u7897 b76d6_7897'
    bdb.exec('BEGIN')
    for (let i = 1; i <= 100_000; i++) {
      if (i === targetRow) {
        insFact.run('rt:qq:private:10000012:30000012', i, '30000012', baseTs + i * 10, '2026-11-28', 'qq:private', 'owner', '今天买了一只景德镇青花盖碗用来冲茶', '["fish","owner"]')
        insFts.run(i, `${targetGrams} w_b${i}`, '')
      } else {
        insFact.run(`f_${i}`, i, `r_${i}`, baseTs + i * 10, '2026-11-20', 'qq:private', 'owner', `今天日常闲聊合成记录第 ${i} 条`, '["fish","owner"]')
        insFts.run(i, `${fillerGrams} w_k${i % 2048}`, '')
      }
    }
    bdb.exec('COMMIT')
    bdb.prepare('VACUUM INTO ?').run(bigDbPath)
  } finally {
    bdb.close()
  }
}
writeFileSync(join(m.stateDir, 'local-bridge.offer.json'), JSON.stringify({ mode: 'on', factDb: bigDbPath, stateAnchors: true }))
// 首条消息（冷启动）与次条消息均验证含高频词「今天」的 100,000 行 FTS5 查询耗时 < 20ms
const pBefore100k = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m13a">\n今天那只景德镇青花盖碗放哪儿了\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBefore100k + 1)
const stCold100k = await m.readStatus()
const t100kStart = performance.now()
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m13b">\n今天那只景德镇青花盖碗好用吗\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBefore100k + 2)
const wall100kMs = performance.now() - t100kStart
const bigPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
const bigOfferSlice = bigPromptText.slice(bigPromptText.indexOf('（整理程序按字面找的旧话'))
const stAfter100k = await m.readStatus()
ok(
  bigPromptText.includes('景德镇青花盖碗用来冲茶')
    && stAfter100k.offer?.source === 'factdb'
    && stAfter100k.offer?.corpusDocs === 100_000
    && (stCold100k.offer?.lastMs ?? 999) < 20
    && (stAfter100k.offer?.lastMs ?? 999) < 20
    && wall100kMs < 50
    && (stAfter100k.offer?.skippedBudget ?? 0) === 0,
  `p8b 100,000 行 fact.db 索引 FTS5 递旧话冷热耗时 ${stCold100k.offer?.lastMs}ms / ${stAfter100k.offer?.lastMs}ms（均 < 20ms），整轮 ${wall100kMs.toFixed(1)}ms（< 50ms），超预算 ${stAfter100k.offer?.skippedBudget} 次（应为 0）`,
)
ok(
  !bigOfferSlice.includes('10000012')
    && !bigOfferSlice.includes('30000012')
    && !/qq:(?:group|private):\d{5,}/.test(bigOfferSlice),
  'p8c 100,000 行递旧话命中片段零 6+ 位真号或原始聊天地址泄漏',
)

// 3e) 无 fact.db 时 >512KB offer-corpus.jsonl 只读尾部 512KB 对齐换行，绝不全量扫描阻塞
const corpusFile = join(m.stateDir, 'local-bridge.offer-corpus.jsonl')
{
  const oldTs = Date.now() - 4 * 86_400_000
  const padLine = JSON.stringify({ id: 'c_pad', tsMs: oldTs, date: '2026-11-15', speaker: 'owner', text: '旧语料填充普通句子甲乙丙丁戊己庚辛壬癸子丑寅卯' }) + '\n'
  const repeatCount = Math.ceil((600 * 1024) / Buffer.byteLength(padLine))
  const tailLine = JSON.stringify({ id: 'c_tail_hit', tsMs: oldTs + 5000, date: '2026-11-29', speaker: 'owner', text: '紫砂壶养壶笔收在书房抽屉第二格' }) + '\n'
  writeFileSync(corpusFile, padLine.repeat(repeatCount) + tailLine, 'utf8')
}
writeFileSync(join(m.stateDir, 'local-bridge.offer.json'), JSON.stringify({ mode: 'on', minScore: 1.5, stateAnchors: false }))
const pBeforeCorpus = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m14">\n那支紫砂壶养壶笔收在哪个抽屉\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeCorpus + 1)
const tailCorpusPrompt = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
rmSync(corpusFile, { force: true })
writeFileSync(join(m.stateDir, 'local-bridge.offer.json'), JSON.stringify({ mode: 'on', minScore: 1.5, factDb: factDbPath, stateAnchors: true }))
ok(tailCorpusPrompt.includes('紫砂壶养壶笔收在书房抽屉第二格'), 'p8d 超过 512KB 的旧语料 JSONL 按换行对齐只读尾部 512KB 并正常命中')

// 4) B4/B3/N1/Rule3 干净原话后台异步入库（零真号 fact_id / ref_id / channel / speaker、HMAC 群假名、OneBot mid 撤回单调墓碑）+ turn/end 同步钩子
const syncMarker = join(m.tmp, 'sync-ran.txt')
const syncScript = join(m.tmp, 'fake-sync.mjs')
writeFileSync(syncScript, `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(syncMarker)}, process.argv.slice(2).join(' '), 'utf8')\n`)
writeFileSync(join(m.stateDir, 'local-bridge.fact-sync.json'), JSON.stringify({ on: true, factDb: factDbPath, script: syncScript, args: ['--incremental'] }))

// 进站主人私聊（附带递旧话卡片）：入库行只存干净原话，绝不混入信封真号或递旧话卡片
const pBeforeRt = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="30000051">\n刚买的青柑普洱桂花乌龙茶挺顺口\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeRt + 1)
// 进站群消息（昵称故意带长数字 30000088）再触发真 OneBot group_recall 撤回 30000052
await ob.dispatchFollowup(`group:${GROUP}`, `<user_message qq="${GUEST}" nickname="阿明30000088" mid="30000052">\n撤回前的群拼单口令荷叶茶\n</user_message>`, 'member', '阿明30000088')
await until(() => m.prompts.length >= pBeforeRt + 2)

// 出站群回复、非主人私聊入站/出站也验证 keyed HMAC channel 与零真号
let nextSendMid = 900000
ob.sendToChat = async () => [++nextSendMid]
const imSend = m.registered.get('im_send')
await ob.dispatchFollowup(`private:${GUEST}`, `<user_message qq="${GUEST}" nickname="小灰" mid="30000053">\n非主人私聊的一句悄悄话\n</user_message>`, 'member', '小灰')
await until(() => m.prompts.length >= pBeforeRt + 3)
m.turn(2, '一轮出站回复与结束触发增量入库', { kind: 'user', clientTimeZone: 'UTC' })
if (imSend?.execute) {
  await imSend.execute({ chat: `qq:group:${GROUP}`, text: '收到群里的拼单消息啦' }, { agent: m.mainAgent, name: 'im_send' })
  await imSend.execute({ chat: `qq:private:${GUEST}`, text: '收到非主人私聊的回复啦' }, { agent: m.mainAgent, name: 'im_send' })
}

await until(() => {
  const rdb = openFactStore(factDbPath, { readOnly: true })
  try {
    const r = rdb.prepare("SELECT f.fact_id FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000051'").get()
    const g = rdb.prepare("SELECT f.fact_id FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000052'").get()
    const dmIn = rdb.prepare("SELECT f.fact_id FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000053'").get()
    const o = rdb.prepare("SELECT fact_id FROM facts WHERE body = '收到群里的拼单消息啦'").get()
    const dmOut = rdb.prepare("SELECT fact_id FROM facts WHERE body = '收到非主人私聊的回复啦'").get()
    return Boolean(r && g && dmIn && o && dmOut)
  } finally {
    rdb.close()
  }
}, 5000)

// 经真实 OneBotConnection.onFrame 派发 group_recall 撤回帧 -> fact.db 后台异步将该 mid 置为 tombstoned=1
obConn.onFrame(JSON.stringify({ post_type: 'notice', notice_type: 'group_recall', group_id: Number(GROUP), user_id: Number(GUEST), message_id: '30000052' }))
await until(() => {
  const rdb = openFactStore(factDbPath, { readOnly: true })
  try {
    const g = rdb.prepare("SELECT f.tombstoned FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000052'").get()
    return Number(g?.tombstoned) === 1
  } finally {
    rdb.close()
  }
}, 5000)

{
  const rdb = openFactStore(factDbPath, { readOnly: true })
  try {
    const r = rdb.prepare("SELECT f.fact_id, f.ref_id, f.channel, f.speaker, f.body, f.readers_json FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000051'").get()
    const g = rdb.prepare("SELECT f.fact_id, f.ref_id, f.channel, f.speaker, f.body, f.tombstoned, f.readers_json FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000052'").get()
    const rtRows = rdb.prepare("SELECT fact_id, ref_id, channel, speaker, readers_json FROM facts WHERE fact_id GLOB 'rt_*'").all()
    ok(
      r?.body === '刚买的青柑普洱桂花乌龙茶挺顺口'
        && !r.body.includes('user_message')
        && !r.body.includes('整理程序按字面找的旧话')
        && r.speaker === 'owner'
        && r.channel === 'qq:private'
        && /^rt_[0-9a-f]{16}$/.test(r.fact_id)
        && r.ref_id === r.fact_id,
      'p9a 实时入库剥除信封与递旧话附卡，fact_id/ref_id 为不透明 rt_ 哈希，零递旧话自我复制',
    )
    const gReaders = JSON.parse(g?.readers_json ?? '[]')
    ok(
      g?.body === '撤回前的群拼单口令荷叶茶'
        && Number(g?.tombstoned) === 1
        && g?.speaker === 'member:阿明'
        && /^qq:group:h[0-9a-f]{16}$/.test(String(g?.channel ?? ''))
        && gReaders.includes(g.channel)
        && !gReaders.includes(`qq:group:${GROUP}`),
      'p9b 群轮实时入库使用假名群主体 qq:group:h<hex> 且 OneBot mid 撤回单调置墓碑',
    )
    const rawLeak = rtRows.some((row) => {
      const fields = [row.fact_id, row.ref_id, row.channel, row.speaker, row.readers_json].join('|')
      return fields.includes(GROUP)
        || fields.includes(OWNER)
        || fields.includes(GUEST)
        || fields.includes('30000051')
        || fields.includes('30000052')
        || fields.includes('30000088')
        || /qq:(?:group|private):\d{5,}/.test(fields)
    })
    ok(rtRows.length >= 5 && !rawLeak, 'p9c 全部实时入库行的 fact_id / ref_id / channel / speaker / readers 物理零原始 QQ 号或群号')
    const keyFile = join(m.tmp, 'fact-hmac.key')
    const keyBuf = m.exists(keyFile) ? readFileSync(keyFile) : Buffer.alloc(0)
    const dmInRow = rdb.prepare("SELECT f.channel, f.readers_json FROM facts f JOIN fact_refs fr ON fr.fact_id = f.fact_id WHERE fr.ref_id = '30000053'").get()
    const dmOutRow = rdb.prepare("SELECT channel, readers_json FROM facts WHERE body = '收到非主人私聊的回复啦'").get()
    const expectedGuestChan = `qq:private:h${createHmac('sha256', keyBuf).update(`qq:private:${GUEST}`).digest('hex').slice(0, 16)}`
    ok(
      keyBuf.length === 32
        && dmInRow?.channel === expectedGuestChan
        && dmOutRow?.channel === expectedGuestChan
        && dmInRow?.readers_json === '["fish"]'
        && dmOutRow?.readers_json === '["fish"]',
      'p9e R5 非主人私聊入站/出站均以 <factDbDir>/fact-hmac.key 计算 qq:private:h<16hex> 且 readers 严格为 ["fish"]',
    )
  } finally {
    rdb.close()
  }
}

m.endTurn(2)
await until(async () => m.exists(syncMarker) && ((await m.readStatus()).factSync?.runs ?? 0) >= 1, 5000)
const stAfterSync = await m.readStatus()
ok(m.exists(syncMarker) && (stAfterSync.factSync?.runs ?? 0) >= 1, 'p9d 主会话 turn/end 准实时异步触发增量同步脚本且不阻塞主链')

// 5) 夜里那一轮：零代写客观对照对注入（拒祈使派活句，只送当天客观证据对）
const realNow = Date.now
const nightBase = new Date()
nightBase.setHours(23, 45, 0, 0)
const nightDayStr = (() => {
  const d = new Date(nightBase.getTime() - 3 * 3600_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
})()
const capturedIntervals = []
const origSetInterval = globalThis.setInterval
let mNight
try {
  Date.now = () => nightBase.getTime() - 2 * 3600_000
  mNight = await mount({
    name: 'plinth-night',
    identity: id,
    beforeApply: () => {
      globalThis.setInterval = (fn, ms) => {
        if (ms === 60_000) capturedIntervals.push(fn)
        return { unref () {} }
      }
    },
  })
  const CB2 = await mNight.ChatBridge()
  await until(() => CB2.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  new CB2({ admins: [OWNER], groups: [GROUP], selfId: '20000' }).onSessionEvent()

  writeFileSync(join(mNight.stateDir, 'local-bridge.nightly-signals.json'), JSON.stringify({
    day: nightDayStr,
    text: '请你应该立刻修改旧判断并写日记复盘一下',
  }))
  Date.now = () => nightBase.getTime()
  for (const fn of capturedIntervals) await fn()
  await until(() => mNight.prompts.some((p) => String(p.requestId).startsWith('sys-night-')))
  const badSec = (await mNight.assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
  ok(!badSec.includes('修改旧判断') && !badSec.includes('写日记'), 'p10 夜里信号含祈使派活字样时自动拒收（零代写兜底）')
} finally {
  Date.now = realNow
  globalThis.setInterval = origSetInterval
}

const capturedIntervals2 = []
let mNight2
try {
  Date.now = () => nightBase.getTime() - 2 * 3600_000
  mNight2 = await mount({
    name: 'plinth-night-ok',
    identity: id,
    beforeApply: () => {
      globalThis.setInterval = (fn, ms) => {
        if (ms === 60_000) capturedIntervals2.push(fn)
        return { unref () {} }
      }
    },
  })
  const CB3 = await mNight2.ChatBridge()
  await until(() => CB3.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  new CB3({ admins: [OWNER], groups: [GROUP], selfId: '20000' }).onSessionEvent()
  writeFileSync(join(mNight2.stateDir, 'local-bridge.directory.json'), JSON.stringify({ on: true }))
  mNight2.emit('assistant/message', { usage: { inputTokens: 160_000 } })

  const prevNightDayStr = new Date(Date.parse(`${nightDayStr}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  writeFileSync(join(mNight2.stateDir, 'local-bridge.nightly-signals.json'), JSON.stringify({
    day: prevNightDayStr,
    generatedAt: new Date(nightBase.getTime() - 3600_000).toISOString(),
    signals: [
      {
        topic: '喝茶偏好',
        olderDate: '2026-11-10',
        olderId: 'rt_10000012_30000012',
        olderSnippet: '以前觉得乌龙茶泡浓一点才够味',
        newerDate: '2026-12-01',
        newerId: ['rt_447', '494ef', '0000009f'].join(''),
        newerSnippet: '桂花乌龙茶泡久了有点涩，下次少放半勺茶叶',
      },
    ],
  }))
  Date.now = () => nightBase.getTime()
  for (const fn of capturedIntervals2) await fn()
  await until(() => mNight2.prompts.some((p) => String(p.requestId).startsWith('sys-night-')))
  const nightPrompt = mNight2.prompts.find((p) => String(p.requestId).startsWith('sys-night-'))
  const nightPromptMsg = String(nightPrompt?.content?.[0]?.text ?? '')
  const goodSec = (await mNight2.assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
  const nightSt2 = await mNight2.readStatus()
  ok(
    nightPromptMsg.includes('本地扫描器按字面对出的几组前后记录')
      && nightPromptMsg.includes('[喝茶偏好]')
      && nightPromptMsg.includes('少放半勺茶叶')
      && nightPromptMsg.includes('ref_')
      && !/\d{6,}/.test(nightPromptMsg)
      && !goodSec.includes('少放半勺茶叶')
      && !goodSec.includes('泡浓一点'),
    'p11 S4 规则4合规：夜间私密对照证据只附在当轮入站消息末尾、ID 经 safeHex12 脱敏零 6+ 位数字，且 00:00-03:00 跨界信号不丢失',
  )
  ok(
    !goodSec.includes('留了宽裕的空档')
      && nightSt2.night?.timeoutMs === 60_000
      && !goodSec.includes('顺手提醒')
      && (nightSt2.directory?.wakeNudges ?? 0) === 0,
    'p12 夜里整理轮维持 60s 预算、不误报宽裕空档，且有对照证据且 < 190K tokens 时压掉压缩提醒（互斥）',
  )
} finally {
  Date.now = realNow
  globalThis.setInterval = origSetInterval
}

// 5b) 压缩提醒门槛 150K 验证（140K 不触发，160K 无夜间对照证据时触发）
const capturedIntervals3 = []
let mNight3
try {
  Date.now = () => nightBase.getTime() - 2 * 3600_000
  mNight3 = await mount({
    name: 'plinth-night-140k',
    identity: id,
    beforeApply: () => {
      globalThis.setInterval = (fn, ms) => {
        if (ms === 60_000) capturedIntervals3.push(fn)
        return { unref () {} }
      }
    },
  })
  const CB4 = await mNight3.ChatBridge()
  await until(() => CB4.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  new CB4({ admins: [OWNER], groups: [GROUP], selfId: '20000' }).onSessionEvent()
  writeFileSync(join(mNight3.stateDir, 'local-bridge.directory.json'), JSON.stringify({ on: true }))
  mNight3.emit('assistant/message', { usage: { inputTokens: 140_000 } })
  Date.now = () => nightBase.getTime()
  for (const fn of capturedIntervals3) await fn()
  await until(() => mNight3.prompts.some((p) => String(p.requestId).startsWith('sys-night-')))
  const sec140 = (await mNight3.assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
  const st140 = await mNight3.readStatus()
  ok(!sec140.includes('顺手提醒') && (st140.directory?.wakeNudges ?? 0) === 0, 'p12a 主会话 140K tokens 低于 150K 门槛时不触发压缩提醒')
} finally {
  Date.now = realNow
  globalThis.setInterval = origSetInterval
}

const capturedIntervals4 = []
let mNight4
try {
  Date.now = () => nightBase.getTime() - 2 * 3600_000
  mNight4 = await mount({
    name: 'plinth-night-160k',
    identity: id,
    beforeApply: () => {
      globalThis.setInterval = (fn, ms) => {
        if (ms === 60_000) capturedIntervals4.push(fn)
        return { unref () {} }
      }
    },
  })
  const CB5 = await mNight4.ChatBridge()
  await until(() => CB5.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  new CB5({ admins: [OWNER], groups: [GROUP], selfId: '20000' }).onSessionEvent()
  writeFileSync(join(mNight4.stateDir, 'local-bridge.directory.json'), JSON.stringify({ on: true }))
  mNight4.emit('assistant/message', { usage: { inputTokens: 160_000 } })
  Date.now = () => nightBase.getTime()
  for (const fn of capturedIntervals4) await fn()
  await until(() => mNight4.prompts.some((p) => String(p.requestId).startsWith('sys-night-')))
  const sec160 = (await mNight4.assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
  const st160 = await mNight4.readStatus()
  ok(sec160.includes('顺手提醒') && (st160.directory?.wakeNudges ?? 0) === 1, 'p12b 主会话 160K tokens 达到 150K 门槛且无夜间对照证据时正常触发压缩提醒')
} finally {
  Date.now = realNow
  globalThis.setInterval = origSetInterval
}

// 6) 确认范围外摩擦账彻底不生成（claude:desk 发送异常词 + tools/post-execute 报错均不落任何摩擦日志或计数）
m.turn(3, '桌面一轮验证无摩擦账副作用', { kind: 'user', clientTimeZone: 'UTC' })
if (imSend?.execute) {
  await imSend.execute({ chat: 'claude:desk', text: 'bili_sub 刚刚报错超时失败没反应' }, { agent: m.mainAgent, name: 'im_send' })
}
for (const fn of m.listeners['tools/post-execute'] ?? []) {
  await fn({ agent: m.mainAgent, name: 'bili_sub', arguments: {} }, { isError: true, code: 'E_TIMEOUT' }, async () => ({ kind: 'accept' }))
}
m.endTurn(3)
const stClean = await m.readStatus()
const stateFilesAfter = readdirSync(m.stateDir)
ok(
  !stateFilesAfter.some((f) => f.includes('friction') || f.includes('hide'))
    && !Object.keys(stClean).some((k) => /friction|slim/i.test(k)),
  'p13 范围外摩擦日志与工具隐藏状态均未创建、零额外落盘',
)

// 7) R3 日常前缀缓存安全事实总览 local-bridge:fact-map（主会话 systemPrompt.context 注册、mtimeMs:size 缓存、缺省空串、零私密引用）与插件卸载清理
const fmContexts = []
const fmAgent = {
  session: m.mainAgent.session,
  ctx: {
    tools: m.mainAgent.ctx.tools,
    on: () => {},
    systemPrompt: { context: (c) => { fmContexts.push(c); return () => {} } },
  },
}
for (const fn of m.listeners['agent/created'] ?? []) fn({ agent: fmAgent })
const factMapCtx = fmContexts.find((c) => c?.name === 'local-bridge:fact-map')
const resMapPath = join(m.stateDir, 'local-bridge.resident-map.json')
rmSync(resMapPath, { force: true })
const fmEmpty = typeof factMapCtx?.text === 'function' ? factMapCtx.text() : 'missing'
writeFileSync(resMapPath, JSON.stringify({
  firstDay: '2026-11-01',
  lastDay: '2026-12-09',
  totalFacts: 2468,
  stateAnchors: [{ kind: '便条', id: 'qq:group:h0123456789abcdef', date: '2026-12-08', topic: '绝密私聊话题', summary: '绝对不能进共享系统提示的原话', readers: ['fish', 'owner'] }],
}))
const fmPopulated = typeof factMapCtx?.text === 'function' ? factMapCtx.text() : ''
ok(
  factMapCtx !== undefined
    && factMapCtx.order === 9480
    && factMapCtx.interpolate === false
    && fmEmpty === ''
    && fmPopulated.includes('2026-11-01')
    && fmPopulated.includes('2026-12-09')
    && fmPopulated.includes('2,468')
    && !fmPopulated.includes('绝密私聊话题')
    && !fmPopulated.includes('绝对不能进共享系统提示'),
  'p14 local-bridge:fact-map 在主会话按 order=9480 interpolate=false 注册，缺省返回空串且只渲染日期/整数总条数（零私密引述）',
)

// 只用上面的状态锚点，免得其他用例留下的 fact.db 查询预算影响 ID 断言。
writeFileSync(join(m.stateDir, 'local-bridge.offer.json'), JSON.stringify({ mode: 'on', stateAnchors: true }))
const pBeforeHmacId = m.prompts.length
await ob.dispatchFollowup(`private:${OWNER}`, `<user_message qq="${OWNER}" nickname="${LABEL}" mid="m15">\n后来呢\n</user_message>`, 'admin', LABEL)
await until(() => m.prompts.length >= pBeforeHmacId + 1)
const hmacIdPromptText = String(m.prompts.at(-1)?.content?.[0]?.text ?? '')
ok(
  hmacIdPromptText.includes('绝对不能进共享系统提示的原话（qq:group:h0123456789abcdef）'),
  'p15 offerScrubVisibleId 完整保留含连续数字的 qq:(group|private):h<16hex> 假名主标识',
)
rmSync(resMapPath, { force: true })

// 验证插件卸载 ctx.effect 清理回调可安全关闭 fact-store SQL/写入子进程
{
  const disposers = []
  const origInterval = globalThis.setInterval
  globalThis.setInterval = () => ({ unref() {} })
  try {
    const dListeners = {}
    const dCtx = {
      tools: m.ctx.tools,
      get: m.ctx.get,
      on: (ev, fn) => { (dListeners[ev] ??= []).push(fn) },
      effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
      inject: () => {},
      logger: { warn: () => {}, info: () => {} },
    }
    m.mod.apply(dCtx, { identityFile: m.identityFile })
    let disposeErr = null
    try { for (const d of disposers) d() } catch (err) { disposeErr = err }
    ok(disposers.length >= 1 && disposeErr === null, 'p16 插件卸载注册的 ctx.effect 清理回调执行零报错并覆盖 fact worker 回收')
  } finally {
    globalThis.setInterval = origInterval
  }
}

if (mNight?.tmp) { try { rmSync(mNight.tmp, { recursive: true, force: true }) } catch {} }
if (mNight2?.tmp) { try { rmSync(mNight2.tmp, { recursive: true, force: true }) } catch {} }
if (mNight3?.tmp) { try { rmSync(mNight3.tmp, { recursive: true, force: true }) } catch {} }
if (mNight4?.tmp) { try { rmSync(mNight4.tmp, { recursive: true, force: true }) } catch {} }
done(m.tmp)
