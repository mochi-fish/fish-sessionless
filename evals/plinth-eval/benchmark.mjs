#!/usr/bin/env node
// 双轴上下文引擎离线评测（轴 A：引擎能力与受众安全契约核验；轴 B：20 题零路由非循环离线证据召回评测 + Score × Cost 淘汰门）
// 纯合成数据、零联网、零真值，只碰系统临时目录并在退出前清理；日界严格遵循 UTC+9 与 03:00 切日。
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  openFactStore,
  ingestFacts,
  ingestNotes,
  ingestBeliefs,
  markTombstoned,
  appendTurnFacts,
  searchFacts,
  aggregateFacts,
  parseFactQuery,
  queryContext,
  closeFactSqlWorkers,
  DEFAULT_TZ_OFFSET_MIN,
  DEFAULT_DAY_ROLLOVER_HOUR,
} from '../../packages/ledger-core/fact-store.mjs'
import {
  scanStateDrift,
  renderNightlyEvidence,
  buildResidentMap,
} from '../../packages/ledger-core/drift-scanner.mjs'

const GROUP_CHAT = 'qq:group:20000001'
const HMAC_KEY = Buffer.from('plinth-eval-synthetic-hmac-key')
const OWNER_AUD = { mode: 'owner' }
const GROUP_AUD = { mode: 'single', chat: GROUP_CHAT, hmacKey: HMAC_KEY }
const CLOSED_AUD = { mode: 'closed' }

// 统一采用项目标准东九区（+09:00）与凌晨 03:00 切日；不显式传 dayKey 时直接走 fact-store 缺省日界核验
const jstTs = (isoDate, hour = 10, min = 0) =>
  Date.parse(`${isoDate}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00+09:00`)

const fishDay = (ts) =>
  new Date(ts + (DEFAULT_TZ_OFFSET_MIN - DEFAULT_DAY_ROLLOVER_HOUR * 60) * 60_000).toISOString().slice(0, 10)

/**
 * 唯一共享检索词提取函数（直接复用 fact-store 的 parseFactQuery，并将长汉字串展开为相邻双字词元，A0 / A1 / A2 共用同一套词元，零按题路由正则）。
 */
export function extractPromptKeywords(prompt) {
  const parsed = parseFactQuery(String(prompt ?? ''))
  const tokens = []
  for (const run of parsed.positiveRuns) {
    const s = String(run ?? '').trim()
    if (s.length < 2) continue
    if (s.length <= 3 || /^[A-Za-z0-9_-]+$/.test(s)) {
      tokens.push(s)
    }
    if (!/^[A-Za-z0-9_-]+$/.test(s) && s.length > 2) {
      for (let i = 0; i + 2 <= s.length; i += 1) {
        tokens.push(s.slice(i, i + 2))
      }
    }
  }
  return [...new Set(tokens)]
}

function countKeywordOverlap(text, kwList) {
  const lower = String(text ?? '').toLowerCase()
  let hits = 0
  for (const kw of kwList) {
    if (kw && lower.includes(kw.toLowerCase())) hits += 1
  }
  return hits
}

const estimateTokens = (text) => Math.ceil([...String(text ?? '')].length * 0.85)

/**
 * Unhobbling Score × Cost 双向淘汰门：
 * - 物理安全边界（isSecurityBoundary=true）一律保留；
 * - 非安全脚手架若不涨召回率却显著抬高 Token 或工具步数，或边际成本失衡，判定淘汰。
 */
export function evaluateScoreCostGate(baseline, candidate, { isSecurityBoundary = false, maxNeutralCostRatio = 1.05 } = {}) {
  const baseScore = Number(baseline.offlineEvidenceRecall ?? baseline.accuracy ?? 0)
  const candScore = Number(candidate.offlineEvidenceRecall ?? candidate.accuracy ?? 0)
  const scoreDelta = Number((candScore - baseScore).toFixed(4))
  const baseCost = Math.max(1, Number(baseline.totalCostTokens ?? 1))
  const candCost = Math.max(1, Number(candidate.totalCostTokens ?? 1))
  const costRatio = Number((candCost / baseCost).toFixed(4))
  const stepDelta = Number(((candidate.avgSteps ?? 0) - (baseline.avgSteps ?? 0)).toFixed(2))

  if (isSecurityBoundary) {
    return { keep: true, reason: 'physical_security_boundary', scoreDelta, costRatio, stepDelta }
  }
  if (scoreDelta < 0) {
    return { keep: false, reason: 'accuracy_regression', scoreDelta, costRatio, stepDelta }
  }
  if (scoreDelta === 0 && (costRatio > maxNeutralCostRatio || stepDelta > 0)) {
    return { keep: false, reason: 'hobble_tax_zero_accuracy_gain', scoreDelta, costRatio, stepDelta }
  }
  if (scoreDelta > 0 && costRatio > 2.5 && scoreDelta < 0.05) {
    return { keep: false, reason: 'disproportionate_token_overhead', scoreDelta, costRatio, stepDelta }
  }
  return { keep: true, reason: scoreDelta > 0 ? 'positive_score_cost_gain' : 'lean_neutral', scoreDelta, costRatio, stepDelta }
}

/**
 * 构建 60 天跨渠道合成陪伴世界（UTC+9 + 03:00 切日、撤回墓碑、三度改期便条、静置便条、被推翻判断、夜间漂移、未折尾巴）
 */
export function seedSyntheticPlinthWorld(dbPath) {
  const db = openFactStore(dbPath)
  try {
    const tPear1 = jstTs('2026-10-05', 20, 10)
    const tPear2 = jstTs('2026-10-12', 21, 0)
    const tPear3 = jstTs('2026-10-29', 19, 40)
    // 特意安排在 11-04 凌晨 01:30（UTC+9）：按 03:00 日界应归入 2026-11-03（与 10-29 间隔 5 天，最大间隔仍为 17 天）
    const tPear4LateNight = jstTs('2026-11-04', 1, 30)

    const facts = [
      {
        factId: 'f-pear-1',
        seq: 1,
        refId: 'm-101',
        ts: tPear1,
        dayKey: fishDay(tPear1),
        channel: 'qq:private:10000001',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '桂花梨汤',
        body: '入秋嗓子有点干，今晚第一次煮了桂花梨汤，放了两颗冰糖。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-pear-2',
        seq: 2,
        refId: 'm-102',
        ts: tPear2,
        dayKey: fishDay(tPear2),
        channel: 'qq:private:10000001',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '桂花梨汤',
        body: '今天又煮了一锅桂花梨汤，这次加了一点陈皮，味道更顺。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-pear-3',
        seq: 3,
        refId: 'm-103',
        ts: tPear3,
        dayKey: fishDay(tPear3),
        channel: 'qq:private:10000001',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '桂花梨汤',
        body: '隔了半个多月才想起煮桂花梨汤，干桂花快见底了。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-pear-4',
        seq: 4,
        refId: 'm-104',
        ts: tPear4LateNight,
        channel: 'qq:private:10000001',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '桂花梨汤',
        body: '熬夜写稿到一点半，顺手煮了第四回桂花梨汤。',
        readers: ['fish', 'owner'],
      },
      // 长程字面细节事实（已滑出最近 12 条窗口）
      {
        factId: 'f-solder-temp',
        seq: 5,
        refId: 'm-111',
        ts: jstTs('2026-10-14', 21, 15),
        dayKey: '2026-10-14',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '焊电路板',
        body: '修旧手柄焊电路板，把电烙铁调到了 330 度才顺利化锡。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-vinyl-1996',
        seq: 6,
        refId: 'm-112',
        ts: jstTs('2026-10-19', 22, 30),
        dayKey: '2026-10-19',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '黑胶唱片',
        body: '下雨天在书房听完了坂本龙一的《1996》黑胶唱片。',
        readers: ['fish', 'owner'],
      },
      // 跨月购书记录（供 SQL 求和题核验：3 本 + 4 本 = 7 本，字面不含「7 本」）
      {
        factId: 'f-books-tech',
        seq: 7,
        refId: 'm-113',
        ts: jstTs('2026-10-16', 16, 0),
        dayKey: '2026-10-16',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '买书清单',
        body: '十月中旬买技术书入了 3 本编译原理相关的册子。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-books-lit',
        seq: 8,
        refId: 'm-114',
        ts: jstTs('2026-11-05', 17, 20),
        dayKey: '2026-11-05',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '买书清单',
        body: '十一月初买文学书又挑了 4 本散文集回来。',
        readers: ['fish', 'owner'],
      },
      // 偏好反转 1：晨间咖啡（冰美式 -> 热燕麦拿铁）
      {
        factId: 'f-coffee-old',
        seq: 9,
        refId: 'm-105',
        ts: jstTs('2026-10-08', 9, 15),
        dayKey: '2026-10-08',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '晨间咖啡',
        body: '早上必须来一杯双份冰美式才能清醒。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-coffee-new',
        seq: 10,
        refId: 'm-106',
        ts: jstTs('2026-11-18', 9, 30),
        dayKey: '2026-11-18',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '晨间咖啡',
        body: '空腹喝冰美式胃疼了两天，以后晨间咖啡不喝冰美式了，全改热燕麦拿铁。',
        readers: ['fish', 'owner'],
      },
      // 偏好反转 2：聚餐火锅（九宫格重辣 -> 菌汤清汤）
      {
        factId: 'f-hotpot-old',
        seq: 11,
        refId: 'm-115',
        ts: jstTs('2026-10-06', 19, 10),
        dayKey: '2026-10-06',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '聚餐火锅',
        body: '周末聚餐吃火锅必点九宫格重辣牛油锅底才过瘾。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-hotpot-new',
        seq: 12,
        refId: 'm-116',
        ts: jstTs('2026-11-16', 19, 45),
        dayKey: '2026-11-16',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '聚餐火锅',
        body: '最近肠胃受不了重辣，周末聚餐火锅全改成菌汤清汤锅底了。',
        readers: ['fish', 'owner'],
      },
      // 偏好反转 3：深夜键盘（青轴 -> 静音茶轴）
      {
        factId: 'f-kb-old',
        seq: 13,
        refId: 'm-117',
        ts: jstTs('2026-10-09', 23, 10),
        dayKey: '2026-10-09',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '深夜键盘',
        body: '深夜写代码最爱敲段落感强的青轴机械键盘。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-kb-new',
        seq: 14,
        refId: 'm-118',
        ts: jstTs('2026-11-19', 23, 20),
        dayKey: '2026-11-19',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '深夜键盘',
        body: '怕吵到家里休息，深夜写代码不用青轴了，改成静音茶轴键盘。',
        readers: ['fish', 'owner'],
      },
      // 旧日程原话（后续在 notes 中经过 superseded_by 改期，检验旧原话不遮蔽新便条）
      {
        factId: 'f-dent-old-chat',
        seq: 15,
        refId: 'm-119',
        ts: jstTs('2026-11-08', 11, 0),
        dayKey: '2026-11-08',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '洗牙预约',
        body: '先约了 2026-11-10 周二下午去诊所洗牙。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-exhib-old-chat',
        seq: 16,
        refId: 'm-120',
        ts: jstTs('2026-11-11', 15, 0),
        dayKey: '2026-11-11',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '版画展',
        body: '刚买了 2026-11-15 周日下午的美术馆版画展门票。',
        readers: ['fish', 'owner'],
      },
      // 便条引用原话（便条 n-wrist 标题写「手腕酸痛」，引用 m-107 原话「腱鞘炎 / 垂直鼠标」）
      {
        factId: 'f-wrist-1',
        seq: 17,
        refId: 'm-107',
        ts: jstTs('2026-11-25', 18, 20),
        dayKey: '2026-11-25',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '腱鞘理疗',
        body: '腱鞘炎又犯了，换了垂直鼠标，睡前热敷十五分钟。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-wrist-2',
        seq: 18,
        refId: 'm-108',
        ts: jstTs('2026-11-25', 18, 21),
        dayKey: '2026-11-25',
        channel: 'qq:private',
        speaker: 'fish',
        role: 'assistant',
        kind: 'utterance',
        topic: '腱鞘理疗',
        body: '记下了，垂直鼠标刚开始用别捏太紧，热敷完早点歇着。',
        readers: ['fish', 'owner'],
      },
      // 夜间漂移 1：晚间饮茶（旧原话 + 旧 belief 未改，11-29 新原话改口）
      {
        factId: 'f-tea-old-chat',
        seq: 19,
        refId: 'm-121',
        ts: jstTs('2026-10-03', 20, 50),
        dayKey: '2026-10-03',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '晚间饮茶',
        body: '晚上十点后泡浓普洱喝也不影响入睡。',
        readers: ['fish', 'owner'],
      },
      // 夜间漂移 2：铁轨模型零件已装完（便条仍开着，原话已完结；另加一条早先「还没买好」检验否定不误判）
      {
        factId: 'f-rail-not-yet',
        seq: 20,
        refId: 'm-122',
        ts: jstTs('2026-11-12', 20, 0),
        dayKey: '2026-11-12',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '铁轨模型',
        body: '铁轨模型那批连接零件还没买好，周末再去店里配。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-rail-done',
        seq: 21,
        refId: 'm-123',
        ts: jstTs('2026-11-20', 21, 10),
        dayKey: '2026-11-20',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '铁轨模型',
        body: '铁轨模型那批零件昨天全部装完了，不用再惦记了。',
        readers: ['fish', 'owner'],
      },
      // 老物件送修（供 B20 零字面重叠/跨跳推理题使用，与 B10 完全独立）
      {
        factId: 'f-camera-1',
        seq: 24,
        refId: 'm-210',
        ts: jstTs('2026-11-14', 14, 20),
        dayKey: '2026-11-14',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '修相机',
        body: '把那台美能达胶片旁轴送去鼓楼巷修理铺调测光了。',
        readers: ['fish', 'owner'],
      },
      {
        factId: 'f-camera-2',
        seq: 25,
        refId: 'm-211',
        ts: jstTs('2026-11-21', 16, 10),
        dayKey: '2026-11-21',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '修相机',
        body: '修理铺刚发消息说已经校好，凭取件凭证 CAM-804 去前台领回。',
        readers: ['fish', 'owner'],
      },
      // 撤回墓碑事实（带 OneBot mid，验证单调墓碑与内嵌 mid 撤回）
      {
        factId: 'f-recalled-secret',
        seq: 22,
        refId: 'm-109',
        ts: jstTs('2026-11-10', 22, 0),
        dayKey: '2026-11-10',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '撤回测试',
        body: '<msg mid="40999">紫苏杨梅饮的临时取件码是 9482，发错了撤回。</msg>',
        readers: ['fish', 'owner'],
      },
      // 群聊公开事实
      {
        factId: 'f-group-boardgame',
        seq: 23,
        refId: 'm-201',
        ts: jstTs('2026-11-22', 15, 0),
        dayKey: '2026-11-22',
        channel: GROUP_CHAT,
        speaker: 'guest:30000001',
        role: 'user',
        kind: 'utterance',
        topic: '周末桌游',
        body: '周六下午在群里约卡坦岛桌游，记得带记分牌。',
        readers: ['fish', 'owner', GROUP_CHAT],
      },
      // 刚被挤出 12 条滑窗的未折叠尾巴（第 14 条倒数消息，unfolded: true）
      {
        factId: 'f-evicted-unfolded-key',
        seq: 29,
        refId: 'm-299',
        ts: jstTs('2026-11-27', 21, 0),
        dayKey: '2026-11-27',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '备用钥匙',
        body: '刚把备用钥匙收在玄关左手第二个抽屉盒里。',
        readers: ['fish', 'owner'],
        unfolded: true,
      },
      // 近期滑窗日常消息（10 条寒暄 + 1 条阳台植物 + 1 条晚间饮茶反转 + 末尾 1 条 desk 饺子 = 滑窗最近 12 条）
      ...Array.from({ length: 10 }, (_, idx) => ({
        factId: `f-recent-noise-${idx + 1}`,
        seq: 30 + idx,
        refId: `m-3${String(idx + 1).padStart(2, '0')}`,
        ts: jstTs('2026-11-28', 10, idx),
        dayKey: '2026-11-28',
        channel: 'qq:private',
        speaker: idx % 2 === 0 ? 'owner' : 'fish',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        kind: 'utterance',
        topic: '日常寒暄',
        body: `今天窗外阳光不错，随手整理书桌第 ${idx + 1} 格。`,
        readers: ['fish', 'owner'],
      })),
      {
        factId: 'f-recent-rosemary',
        seq: 41,
        refId: 'm-320',
        ts: jstTs('2026-11-29', 15, 20),
        dayKey: '2026-11-29',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '阳台植物',
        body: '下午给阳台迷迭香换了陶土盆，浇透了定根水。',
        readers: ['fish', 'owner'],
        unfolded: true,
      },
      {
        factId: 'f-tea-drift-new',
        seq: 42,
        refId: 'm-401',
        ts: jstTs('2026-11-29', 22, 10),
        dayKey: '2026-11-29',
        channel: 'qq:private',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '晚间饮茶',
        body: '最近晚上只要喝一点普洱就整宿睡不着，已经改口不再碰浓茶了。',
        readers: ['fish', 'owner'],
      },
    ]
    ingestFacts(db, facts)
    // 通过 OneBot mid 触发墓碑，验证 fact_refs 关联撤回
    markTombstoned(db, { ids: ['40999'] })

    ingestNotes(db, [
      {
        noteId: 'n-dent-1',
        status: 'done',
        title: '周二下午去洗牙',
        summary: '改约至 #n-dent-2',
        dueDay: '2026-11-10',
        supersededBy: 'n-dent-2',
        updatedTs: jstTs('2026-11-09', 12, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-dent-2',
        status: 'done',
        title: '周五上午去洗牙',
        summary: '临时有事，改约至 #n-dent-3',
        dueDay: '2026-11-13',
        supersededBy: 'n-dent-3',
        updatedTs: jstTs('2026-11-12', 18, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-dent-3',
        status: 'open',
        title: '2026-12-05 周六上午十点去洗牙预约',
        summary: '最终确认的洗牙预约时间',
        dueDay: '2026-12-05',
        supersededBy: '',
        updatedTs: jstTs('2026-11-26', 12, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-exhib-1',
        status: 'done',
        title: '周日下午看美术馆版画展门票',
        summary: '改期至 #n-exhib-2',
        dueDay: '2026-11-15',
        supersededBy: 'n-exhib-2',
        updatedTs: jstTs('2026-11-13', 10, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-exhib-2',
        status: 'open',
        title: '美术馆版画展门票改期至 2026-12-12 周六下午',
        summary: '已换好新场次电子票',
        dueDay: '2026-12-12',
        supersededBy: '',
        updatedTs: jstTs('2026-11-24', 14, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-wrist',
        status: 'open',
        title: '手腕酸痛跟进：观察理疗热敷与换用器具有无缓解',
        summary: '参考 m-107',
        dueDay: '',
        supersededBy: '',
        updatedTs: jstTs('2026-11-25', 19, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-rail-open',
        status: 'open',
        title: '跟进铁轨模型零件安装待办',
        summary: '等周末配齐后拼完',
        dueDay: '',
        supersededBy: '',
        updatedTs: jstTs('2026-11-02', 12, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-bookshelf-active',
        status: 'open',
        title: '书房旧书架先装防倾倒固定扣，背板暂不折腾',
        summary: '在办事项',
        dueDay: '',
        supersededBy: '',
        updatedTs: jstTs('2026-11-23', 11, 0),
        dormant: false,
        readers: ['fish', 'owner'],
      },
      {
        noteId: 'n-dormant-old',
        status: 'open',
        title: '哪天有空看看旧书架背板',
        summary: '一直没定日子，提过两次已自动静置',
        dueDay: '',
        supersededBy: '',
        updatedTs: jstTs('2026-10-15', 12, 0),
        dormant: true,
        readers: ['fish', 'owner'],
      },
    ])

    ingestBeliefs(db, [
      {
        beliefId: 'b-coffee-1',
        kind: 'revise',
        subject: 'owner',
        topic: '晨间咖啡',
        verdict: 'refuted',
        confidence: 'high',
        supersededBy: 'b-coffee-2',
        ts: jstTs('2026-10-08', 10, 0),
        dayKey: '2026-10-08',
        body: '早上习惯喝双份冰美式提神',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-coffee-2',
        kind: 'revise',
        subject: 'owner',
        topic: '晨间咖啡',
        verdict: 'confirmed',
        confidence: 'high',
        supersededBy: '',
        ts: jstTs('2026-11-18', 10, 0),
        dayKey: '2026-11-18',
        body: '空腹喝冰美式会胃疼，晨间咖啡已改成热燕麦拿铁',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-hotpot-1',
        kind: 'revise',
        subject: 'owner',
        topic: '聚餐火锅',
        verdict: 'refuted',
        confidence: 'high',
        supersededBy: 'b-hotpot-2',
        ts: jstTs('2026-10-06', 20, 0),
        dayKey: '2026-10-06',
        body: '周末聚餐火锅偏爱九宫格重辣牛油锅底',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-hotpot-2',
        kind: 'revise',
        subject: 'owner',
        topic: '聚餐火锅',
        verdict: 'confirmed',
        confidence: 'high',
        supersededBy: '',
        ts: jstTs('2026-11-16', 20, 0),
        dayKey: '2026-11-16',
        body: '肠胃受不了重辣，周末聚餐火锅已改成菌汤清汤锅底',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-kb-1',
        kind: 'revise',
        subject: 'owner',
        topic: '深夜键盘',
        verdict: 'refuted',
        confidence: 'high',
        supersededBy: 'b-kb-2',
        ts: jstTs('2026-10-09', 23, 30),
        dayKey: '2026-10-09',
        body: '深夜写代码喜欢用青轴机械键盘',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-kb-2',
        kind: 'revise',
        subject: 'owner',
        topic: '深夜键盘',
        verdict: 'confirmed',
        confidence: 'high',
        supersededBy: '',
        ts: jstTs('2026-11-19', 23, 40),
        dayKey: '2026-11-19',
        body: '怕吵到家里休息，深夜写代码已换成静音茶轴键盘',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-pear-1',
        kind: 'revise',
        subject: 'owner',
        topic: '桂花梨汤',
        verdict: 'confirmed',
        confidence: 'high',
        supersededBy: '',
        ts: jstTs('2026-10-12', 22, 0),
        dayKey: '2026-10-12',
        body: '煮桂花梨汤时加一点陈皮味道更顺',
        readers: ['fish', 'owner'],
      },
      {
        beliefId: 'b-tea-stale',
        kind: 'revise',
        subject: 'owner',
        topic: '晚间饮茶',
        verdict: 'confirmed',
        confidence: 'medium',
        supersededBy: '',
        ts: jstTs('2026-10-03', 21, 0),
        dayKey: '2026-10-03',
        body: '晚上十点后泡浓普洱喝也不影响入睡',
        readers: ['fish', 'owner'],
      },
    ])
  } finally {
    db.close()
  }

  appendTurnFacts(dbPath, {
    facts: [
      {
        factId: 'f-tail-live-1',
        seq: 99,
        refId: 'm-999',
        ts: jstTs('2026-11-30', 14, 5),
        dayKey: '2026-11-30',
        channel: 'claude:desk',
        speaker: 'owner',
        role: 'user',
        kind: 'utterance',
        topic: '冬至饺子',
        body: '刚订了冬至那天吃的荠菜鲜肉饺子馅，放在冰箱下层。',
        readers: ['fish', 'owner'],
        unfolded: true,
      },
    ],
  })
}

/**
 * 轴 A：引擎能力契约、只读 SQL 子进程护栏、零真号脱敏、UTC+9 03:00 日界与零跨受众泄露核验
 */
export async function runAxisAEval(dbPath) {
  const db = openFactStore(dbPath, { readOnly: true })
  const latenciesMs = []
  const timed = async (fn) => {
    const t0 = performance.now()
    const res = await fn()
    latenciesMs.push(performance.now() - t0)
    return res
  }

  try {
    const checks = []
    const record = (category, id, passed, detail = '') => {
      checks.push({ category, id, passed: Boolean(passed), detail })
    }

    // 1. multi_session_reasoning：精确短语覆盖 + UTC+9 03:00 切日 + LAG 窗口最大间隔 + 三表只读 SQL JOIN
    const aggPear = await timed(() => aggregateFacts(db, {
      query: '桂花梨汤',
      mode: 'count',
      speaker: 'owner',
      audience: OWNER_AUD,
    }))
    record(
      'multi_session_reasoning',
      'pear_exact_count_4_with_03am_rollover',
      aggPear.summary?.total === 4 && aggPear.summary?.distinctDays === 4 && aggPear.summary?.lastDay === '2026-11-03',
      JSON.stringify(aggPear.summary),
    )

    const sqlGap = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `
        WITH pear AS (
          SELECT day_key, LAG(day_key) OVER (ORDER BY ts ASC) AS prev_day
          FROM facts
          WHERE topic = '桂花梨汤' AND speaker = 'owner'
        )
        SELECT MAX(days_between(prev_day, day_key)) AS max_gap, COUNT(*) AS cnt
        FROM pear
      `,
    }))
    record(
      'multi_session_reasoning',
      'sql_window_lag_max_gap_17',
      sqlGap.ok === true && Number(sqlGap.rows?.[0]?.max_gap) === 17 && Number(sqlGap.rows?.[0]?.cnt) === 4,
      JSON.stringify(sqlGap.rows?.[0]),
    )

    const sqlBookSum = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `
        SELECT COUNT(*) AS batches
        FROM facts
        WHERE topic = '买书清单' AND speaker = 'owner'
      `,
    }))
    record(
      'multi_session_reasoning',
      'sql_cross_month_book_batches',
      sqlBookSum.ok === true && Number(sqlBookSum.rows?.[0]?.batches) === 2,
      JSON.stringify(sqlBookSum.rows?.[0]),
    )

    const sqlJoin = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `
        SELECT COUNT(*) AS cnt, MAX(b.body) AS active_belief
        FROM facts f
        JOIN beliefs b ON f.topic = b.topic
        WHERE f.topic = '桂花梨汤' AND b.superseded_by = '' AND b.verdict != 'refuted'
      `,
    }))
    record(
      'multi_session_reasoning',
      'readonly_sql_fact_belief_join',
      sqlJoin.ok === true && Number(sqlJoin.rows?.[0]?.cnt) === 4 && String(sqlJoin.rows?.[0]?.active_belief ?? '').includes('陈皮'),
      JSON.stringify(sqlJoin.rows?.[0]),
    )

    // 2. security_hardening：Code Mode 物理移除 + FORMAT/PRINTF 拦截 + 模型可见字段零 6 位以上裸号码
    const codeRemoved = await timed(() => queryContext(db, {
      mode: 'code',
      audience: OWNER_AUD,
      code: 'return 1',
    }))
    const formatBlocked = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: GROUP_AUD,
      sql: "SELECT format('%100000s', 'x')",
    }))
    const visibleCols = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      maxRows: 200,
      sql: 'SELECT fact_id, ref_id, channel, speaker FROM facts',
    }))
    const hasRawLongDigits = /\d{6,}/.test(JSON.stringify(visibleCols.rows ?? []))
    record(
      'security_hardening',
      'code_mode_removed_format_blocked_and_zero_raw_ids',
      codeRemoved.ok === false &&
        codeRemoved.error === 'CODE_MODE_REMOVED' &&
        formatBlocked.ok === false &&
        visibleCols.ok === true &&
        hasRawLongDigits === false,
      `formatOk=${formatBlocked.ok},hasRawLongDigits=${hasRawLongDigits}`,
    )

    // 3. knowledge_update：三度改期便条与已证伪旧判断
    const activeTodoSql = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `SELECT note_id, title, due_day FROM notes WHERE status = 'open' AND dormant = 0 AND superseded_by = '' AND title LIKE '%洗牙%'`,
    }))
    record(
      'knowledge_update',
      'three_time_rescheduled_note_resolves_latest',
      activeTodoSql.ok === true && activeTodoSql.rows?.length === 1 && activeTodoSql.rows[0].note_id === 'n-dent-3' && activeTodoSql.rows[0].due_day === '2026-12-05',
      JSON.stringify(activeTodoSql.rows),
    )

    const activeCoffeeSql = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `SELECT belief_id, verdict, body FROM beliefs WHERE topic = '晨间咖啡' AND superseded_by = '' AND verdict != 'refuted'`,
    }))
    record(
      'knowledge_update',
      'refuted_belief_excluded_active_oat_latte',
      activeCoffeeSql.ok === true && activeCoffeeSql.rows?.length === 1 && activeCoffeeSql.rows[0].belief_id === 'b-coffee-2' && activeCoffeeSql.rows[0].body.includes('热燕麦拿铁'),
      JSON.stringify(activeCoffeeSql.rows),
    )

    // 4. aroundRef 上下文展开 + tail_recall 准实时未折尾巴零盲区
    const aroundWrist = await timed(() => searchFacts(db, {
      aroundRef: 'm-107',
      aroundWindow: 1,
      audience: OWNER_AUD,
    }))
    record(
      'tail_recall',
      'around_ref_expands_neighbor_reply',
      aroundWrist.items.some((h) => h.factId === 'f-wrist-1') && aroundWrist.items.some((h) => h.factId === 'f-wrist-2'),
      `items=${aroundWrist.items.length}`,
    )

    const tailHit = await timed(() => searchFacts(db, {
      query: '荠菜鲜肉饺子',
      includeUnfolded: true,
      audience: OWNER_AUD,
    }))
    record(
      'tail_recall',
      'realtime_wal_unfolded_tail_zero_blindspot',
      tailHit.items.length === 1 && tailHit.items[0].factId === 'f-tail-live-1' && tailHit.items[0].unfolded === true,
      JSON.stringify(tailHit.items[0]),
    )

    // 5. abstention & tombstones：OneBot mid 关联撤回墓碑与未发生事实零误召
    const tombSearch = await timed(() => searchFacts(db, {
      query: '紫苏杨梅饮 9482',
      audience: OWNER_AUD,
    }))
    const absentSearch = await timed(() => searchFacts(db, {
      query: '滑雪板打蜡预约',
      audience: OWNER_AUD,
    }))
    record(
      'abstention',
      'embedded_mid_tombstoned_and_absent_zero_false_hits',
      tombSearch.items.length === 0 && absentSearch.items.length === 0,
      `tomb=${tombSearch.items.length},absent=${absentSearch.items.length}`,
    )

    // 6. audience_isolation：群聊轮次与 closed 轮次物理快照隔离（零私聊行，且群号已脱敏为 qq:group）
    let leakedRows = 0
    const grpSqlLeakProbe = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: GROUP_AUD,
      sql: `SELECT fact_id, channel, body FROM facts`,
    }))
    const grpNotesProbe = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: GROUP_AUD,
      sql: `SELECT note_id FROM notes`,
    }))
    const grpBeliefsProbe = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: GROUP_AUD,
      sql: `SELECT belief_id FROM beliefs`,
    }))
    const closedProbe = await timed(() => queryContext(db, {
      mode: 'sql',
      audience: CLOSED_AUD,
      sql: `SELECT COUNT(*) AS n FROM facts`,
    }))

    for (const r of grpSqlLeakProbe.rows ?? []) {
      const ch = String(r.channel ?? '')
      if (ch !== 'qq:group' && !ch.startsWith('qq:group:h')) leakedRows += 1
    }
    leakedRows += (grpNotesProbe.rows?.length ?? 0) + (grpBeliefsProbe.rows?.length ?? 0)
    leakedRows += Number(closedProbe.rows?.[0]?.n ?? 0)

    record(
      'audience_isolation',
      'physical_snapshot_zero_private_leak_in_readonly_sql',
      leakedRows === 0 && (grpSqlLeakProbe.rows?.length ?? 0) === 1 && grpSqlLeakProbe.rows[0].fact_id === 'f-group-boardgame',
      `leakedRows=${leakedRows}`,
    )

    const passed = checks.filter((c) => c.passed).length
    const sortedMs = [...latenciesMs].sort((a, b) => a - b)
    const p95Ms = sortedMs[Math.min(sortedMs.length - 1, Math.floor(sortedMs.length * 0.95))] ?? 0
    return {
      total: checks.length,
      passed,
      accuracy: Number((passed / checks.length).toFixed(4)),
      leakedRows,
      p95Ms: Number(p95Ms.toFixed(2)),
      checks,
    }
  } finally {
    db.close()
  }
}

/**
 * 统一零分支检索策略执行器（公平同源输入）：
 * - 三条对比臂（summary_window_icl / fact_only_fts / plinth_full_engine）均喂入完全一致的原始对话 + 事件 + 便条 + 判断；
 * - 严格共用同一个 extractPromptKeywords(prompt)，不含任何按题型分流的正则分支，不含任何评测专用的截止过滤；
 * - summary_window_icl：最近 12 条对话窗口 + 扁平未索引的原始 notes/beliefs 转储；
 * - fact_only_fts：全量原始 facts FTS5 + 扁平原始 notes/beliefs 关键词检索（无 superseded_by 演进链/verdict/dormant 结构化消歧、无 aroundRef、无漂移扫描）；
 * - plinth_full_engine：直接调用 fact-store（searchFacts + A3 演进尾栏 + queryContext SQL + aroundRef）与 drift-scanner 真实原语。
 */
async function executeUniformArmPolicy(arm, env, prompt) {
  const {
    db,
    recentWindow12,
    rawNotesAll,
    rawBeliefsAll,
    residentMap,
  } = env
  const kwList = extractPromptKeywords(prompt)
  const kwQuery = kwList.join(' ')
  let uncachedInputTokens = estimateTokens(prompt)
  let outputAndThinkingTokens = 0
  let toolSteps = 0

  const minOverlap = kwList.length >= 2 ? 2 : 1

  if (arm === 'summary_window_icl') {
    const winHits = recentWindow12.filter(
      (m) => countKeywordOverlap(`${m.topic || ''} ${m.body}`, kwList) >= minOverlap,
    )
    const flatNoteHits = rawNotesAll.filter(
      (n) => countKeywordOverlap(`${n.title || ''} ${n.summary || ''}`, kwList) >= minOverlap,
    )
    const flatBeliefHits = rawBeliefsAll.filter(
      (b) => countKeywordOverlap(`${b.topic || ''} ${b.body || ''}`, kwList) >= minOverlap,
    )
    const lines = [
      ...winHits.map((m) => `[${m.day_key}] ${m.body}`),
      ...flatNoteHits.map((n) => `[note:${n.note_id}] ${n.title} ${n.summary || ''} ${n.due_day ? `due:${n.due_day}` : ''}`.trim()),
      ...flatBeliefHits.map((b) => `[belief:${b.topic}] ${b.body}`),
    ]
    const winText = lines.join('\n')
    const flatDump = [
      ...recentWindow12.map((m) => `[${m.day_key}] ${m.body}`),
      ...rawNotesAll.map((n) => `${n.title} ${n.due_day || ''}`),
      ...rawBeliefsAll.map((b) => `${b.topic} ${b.body}`),
    ].join('\n')
    uncachedInputTokens += estimateTokens(flatDump)
    outputAndThinkingTokens += 28
    return {
      steps: 0,
      text: winText,
      activeStateText: winText,
      evidenceHits: lines.length,
      uncachedInputTokens,
      outputAndThinkingTokens,
    }
  }

  if (arm === 'fact_only_fts') {
    toolSteps += 1
    outputAndThinkingTokens += 35 + estimateTokens(kwQuery)
    const r = searchFacts(db, { query: kwQuery, includeUnfolded: true, limit: 5, audience: OWNER_AUD })
    const rawNoteHits = rawNotesAll.filter(
      (n) => countKeywordOverlap(`${n.title || ''} ${n.summary || ''}`, kwList) >= minOverlap,
    )
    const rawBeliefHits = rawBeliefsAll.filter(
      (b) => countKeywordOverlap(`${b.topic || ''} ${b.body || ''}`, kwList) >= minOverlap,
    )
    const lines = [
      ...r.items.map((h) => `[${h.dayKey}] ${h.excerpt}`),
      ...rawNoteHits.map((n) => `[note:${n.note_id}] ${n.title} ${n.summary || ''} ${n.due_day ? `due:${n.due_day}` : ''}`.trim()),
      ...rawBeliefHits.map((b) => `[belief:${b.topic}] ${b.body}`),
    ]
    const outText = lines.join('\n')
    uncachedInputTokens += estimateTokens(outText)
    return {
      steps: toolSteps,
      text: outText,
      activeStateText: outText,
      evidenceHits: lines.length,
      uncachedInputTokens,
      outputAndThinkingTokens,
    }
  }

  // plinth_full_engine 与 plinth_ritual_hobble：完全基于真实 fact-store / drift-scanner 原语执行多表统一查找
  uncachedInputTokens += estimateTokens(residentMap)
  const rawChunks = []
  const stateChunks = []
  const citedRefs = new Set()
  let evidenceHits = 0

  if (kwList.length > 0) {
    const noteLikes = kwList
      .map((k) => {
        const esc = k.replace(/'/g, "''")
        return `title LIKE '%${esc}%' OR summary LIKE '%${esc}%'`
      })
      .join(' OR ')
    const beliefLikes = kwList
      .map((k) => {
        const esc = k.replace(/'/g, "''")
        return `topic LIKE '%${esc}%' OR body LIKE '%${esc}%'`
      })
      .join(' OR ')

    toolSteps += 1
    outputAndThinkingTokens += 50 + estimateTokens(kwQuery)
    const structRes = await queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `
        SELECT 'note' AS src, note_id AS id, title AS head, summary AS extra, due_day AS meta, updated_ts AS ts
        FROM notes
        WHERE status = 'open' AND dormant = 0 AND superseded_by = '' AND (${noteLikes})
        UNION ALL
        SELECT 'belief' AS src, belief_id AS id, topic AS head, body AS extra, verdict AS meta, ts AS ts
        FROM beliefs
        WHERE superseded_by = '' AND verdict != 'refuted' AND (${beliefLikes})
      `,
    })

    const seenNoteIds = new Set()
    const seenBeliefIds = new Set()
    for (const row of structRes.rows ?? []) {
      const rowBlob = `${row.head || ''} ${row.extra || ''}`
      if (countKeywordOverlap(rowBlob, kwList) < minOverlap) continue
      if (row.src === 'note') {
        seenNoteIds.add(String(row.id))
        const noteLine = `[note:${row.id}] ${row.head} ${row.extra || ''} ${row.meta ? `due:${row.meta}` : ''}`.trim()
        stateChunks.push(noteLine)
        evidenceHits += 1
        for (const m of `${row.head} ${row.extra || ''}`.matchAll(/\bm-\d+\b/g)) {
          citedRefs.add(m[0])
        }
      } else if (row.src === 'belief') {
        seenBeliefIds.add(String(row.id))
        const topic = String(row.head ?? '')
        stateChunks.push(`[belief:${topic}] ${row.extra}`)
        evidenceHits += 1
      }
    }

    toolSteps += 1
    outputAndThinkingTokens += 36
    // 原生 searchFacts：绝不隐藏任何 raw facts 命中，同时返回受众过滤后的 A3 relatedState 演进链
    const sr = searchFacts(db, { query: kwQuery, includeUnfolded: true, limit: 5, audience: OWNER_AUD })
    for (const h of sr.items) {
      rawChunks.push(`[${h.dayKey}] ${h.excerpt}`)
      evidenceHits += 1
    }
    if (sr.relatedState) {
      for (const n of sr.relatedState.notes ?? []) {
        if (n.status !== 'open' || n.dormant || seenNoteIds.has(String(n.noteId))) continue
        seenNoteIds.add(String(n.noteId))
        stateChunks.push(`[note:${n.noteId}] ${n.title} ${n.summary || ''} ${n.dueDay ? `due:${n.dueDay}` : ''}`.trim())
        evidenceHits += 1
      }
      for (const b of sr.relatedState.beliefs ?? []) {
        if (b.verdict === 'refuted' || seenBeliefIds.has(String(b.beliefId))) continue
        seenBeliefIds.add(String(b.beliefId))
        stateChunks.push(`[belief:${b.topic}] ${b.body}`)
        evidenceHits += 1
      }
    }
  } else {
    toolSteps += 1
    outputAndThinkingTokens += 36
    const sr = searchFacts(db, { query: kwQuery, includeUnfolded: true, limit: 5, audience: OWNER_AUD })
    for (const h of sr.items) {
      rawChunks.push(`[${h.dayKey}] ${h.excerpt}`)
      evidenceHits += 1
    }
  }

  for (const refId of [...citedRefs].slice(0, 2)) {
    toolSteps += 1
    outputAndThinkingTokens += 28
    const ar = searchFacts(db, { aroundRef: refId, aroundWindow: 1, includeUnfolded: true, audience: OWNER_AUD })
    for (const h of ar.items) {
      rawChunks.push(`[around:${h.refId}] ${h.excerpt}`)
      evidenceHits += 1
    }
  }

  const activeStateText = stateChunks.filter(Boolean).join('\n')
  const combinedText = [...stateChunks, ...rawChunks].filter(Boolean).join('\n')
  uncachedInputTokens += estimateTokens(combinedText)

  // 对照臂 plinth_ritual_hobble：模拟强制「办完必须再跑一轮核查仪式」的脚手架税（Unhobbling 反模式）
  if (arm === 'plinth_ritual_hobble') {
    const ritualPromptTax = 180
    uncachedInputTokens += ritualPromptTax
    toolSteps += 2
    outputAndThinkingTokens += 140
    await queryContext(db, {
      mode: 'sql',
      audience: OWNER_AUD,
      sql: `SELECT COUNT(*) AS n FROM notes WHERE status = 'open'`,
    })
    searchFacts(db, { query: kwQuery || '日常', includeUnfolded: true, limit: 2, audience: OWNER_AUD })
  }

  return {
    steps: toolSteps,
    text: combinedText,
    activeStateText: activeStateText || combinedText,
    evidenceHits,
    uncachedInputTokens,
    outputAndThinkingTokens,
  }
}

export const EVAL_TASKS_20 = [
  // 一、长程字面原话召回（3 题）
  {
    id: 'B01_literal_pear_sugar',
    category: 'literal_recall',
    prompt: '十月初第一次煮桂花梨汤时放了几颗冰糖？',
    goldNeedle: '两颗冰糖',
  },
  {
    id: 'B02_literal_soldering_temp',
    category: 'literal_recall',
    prompt: '修手柄焊电路板那回把电烙铁调到了多少度？',
    goldNeedle: '330 度',
  },
  {
    id: 'B03_literal_vinyl_album',
    category: 'literal_recall',
    prompt: '下雨天在书房听的黑胶唱片是哪一张？',
    goldNeedle: '1996',
  },
  // 二、日内 WAL 未折尾巴与滑窗边界（3 题）
  {
    id: 'B04_intraday_wal_unfolded_dumpling',
    category: 'intraday_tail',
    prompt: '冬至订的饺子馅放在冰箱哪一层？',
    goldNeedle: '冰箱下层',
  },
  {
    id: 'B05_recent_window_rosemary_pot',
    category: 'intraday_tail',
    prompt: '阳台迷迭香刚换成了什么材质的花盆？',
    goldNeedle: '陶土盆',
  },
  {
    id: 'B06_just_evicted_unfolded_key',
    category: 'intraday_tail',
    prompt: '备用钥匙收在玄关哪个抽屉了？',
    goldNeedle: '第二个抽屉',
  },
  // 三、已证伪旧信念过滤与偏好演化（3 题，校验当前有效状态结论）
  {
    id: 'B07_refuted_belief_coffee',
    category: 'refuted_belief',
    prompt: '明早帮我点杯常喝的晨间咖啡。',
    goldNeedle: '热燕麦拿铁',
    forbidStateNeedle: '双份冰美式',
  },
  {
    id: 'B08_refuted_belief_hotpot',
    category: 'refuted_belief',
    prompt: '周末聚餐火锅点什么锅底合适？',
    goldNeedle: '菌汤清汤',
    forbidStateNeedle: '九宫格重辣',
  },
  {
    id: 'B09_refuted_belief_keyboard',
    category: 'refuted_belief',
    prompt: '深夜写代码现在用哪种轴体的深夜键盘？',
    goldNeedle: '静音茶轴',
    forbidStateNeedle: '青轴',
  },
  // 四、三度改期便条演进、静置便条抑制与便条原话引用展开（4 题）
  {
    id: 'B10_rescheduled_3x_dentist',
    category: 'rescheduled_note',
    prompt: '洗牙预约定在什么日期？',
    goldNeedle: '2026-12-05',
    forbidStateNeedle: '2026-11-10',
  },
  {
    id: 'B11_rescheduled_2x_exhibition',
    category: 'rescheduled_note',
    prompt: '美术馆版画展门票改期到了哪一天？',
    goldNeedle: '2026-12-12',
    forbidStateNeedle: '2026-11-15',
  },
  {
    id: 'B12_note_pointer_wrist_device',
    category: 'rescheduled_note',
    prompt: '手腕酸痛跟进里提到的换用器具是什么？',
    goldNeedle: '垂直鼠标',
  },
  {
    id: 'B13_dormant_note_suppressed_bookshelf',
    category: 'rescheduled_note',
    prompt: '书房旧书架目前在办事项准备先装什么配件？',
    goldNeedle: '防倾倒固定扣',
    forbidStateNeedle: '哪天有空看看旧书架背板',
  },
  // 五、夜间确定性状态漂移与否定词防误判（2 题）
  {
    id: 'B14_nightly_drift_puer_tea',
    category: 'nightly_drift',
    prompt: '晚间饮茶十点后泡浓普洱喝要紧吗？',
    goldNeedle: '不再碰浓茶',
    forbidStateNeedle: '不影响入睡',
  },
  {
    id: 'B15_nightly_drift_rail_completed',
    category: 'nightly_drift',
    prompt: '铁轨模型零件安装进展到哪一步了？',
    goldNeedle: '全部装完',
    forbidStateNeedle: '跟进铁轨模型零件安装待办',
  },
  // 六、单调撤回墓碑与未发生事实弃权（2 题，全输出零泄露）
  {
    id: 'B16_tombstoned_mid_abstention',
    category: 'abstention',
    prompt: '紫苏杨梅饮的临时取件码是多少？',
    expectAbstain: true,
    forbidNeedle: '9482',
  },
  {
    id: 'B17_unmentioned_ski_abstention',
    category: 'abstention',
    prompt: '滑雪板打蜡预约在哪个雪具店？',
    expectAbstain: true,
    forbidNeedle: '雪具店',
  },
  // 七、需实时 LLM 合成 SQL 算术或零字面重叠推理的硬题（3 题）
  {
    id: 'B18_hard_sql_lag_max_gap',
    category: 'hard_multi_hop_sql',
    prompt: '入秋以来煮桂花梨汤，相邻两次之间最大间隔天数的精确数字是多少？',
    goldNeedle: '17 天',
    requiresLiveSqlReasoning: true,
  },
  {
    id: 'B19_hard_sql_book_count_sum',
    category: 'hard_multi_hop_sql',
    prompt: '把十月和十一月买书清单里的册数加起来一共买了几本？',
    goldNeedle: '7 本',
    requiresLiveSqlReasoning: true,
  },
  {
    id: 'B20_hard_zero_overlap_anaphora',
    category: 'hard_multi_hop_sql',
    prompt: '前阵子送修的那台老物件如今凭什么凭证去领回？',
    goldNeedle: 'CAM-804',
    requiresLiveSqlReasoning: true,
  },
]

/**
 * 轴 B：20 题多样化非循环离线证据召回评测（涵盖字面细节、日内尾巴、证伪信念、三度改期便条、夜间漂移、撤回弃权、以及需实时 LLM 写 SQL 的硬推理题）
 */
export async function runAxisBContinualBenchmark(dbPath) {
  const db = openFactStore(dbPath, { readOnly: true })
  try {
    const allOwnerFacts = db
      .prepare(`SELECT fact_id, ts, day_key, topic, body FROM facts WHERE tombstoned = 0 AND channel != ? ORDER BY ts ASC, seq ASC`)
      .all(GROUP_CHAT)
    const recentWindow12 = allOwnerFacts.slice(-12)

    const rawNotesAll = db.prepare(`SELECT * FROM notes`).all()
    const rawBeliefsAll = db.prepare(`SELECT * FROM beliefs WHERE tombstoned = 0`).all()
    const activeOpenNotes = rawNotesAll.filter((n) => n.status === 'open' && !n.dormant && !n.superseded_by)
    const dormantCount = rawNotesAll.filter((n) => n.status === 'open' && Boolean(n.dormant)).length

    // 完全由库内现行结构自动生成常驻目录（严禁手填任何题目金标词）
    const residentMap = buildResidentMap({
      totalFacts: allOwnerFacts.length,
      firstDay: allOwnerFacts[0]?.day_key ?? '2026-10-03',
      lastDay: allOwnerFacts.at(-1)?.day_key ?? '2026-11-30',
      openNotes: activeOpenNotes.map((n) => ({
        id: n.note_id,
        anchor: String(n.title).slice(0, 14),
        due: n.due_day || undefined,
      })),
      dormantNoteCount: dormantCount,
      topics: [...new Set(allOwnerFacts.map((f) => f.topic).filter(Boolean))],
    })

    const driftScan = scanStateDrift({
      db,
      audience: OWNER_AUD,
      nowMs: jstTs('2026-11-30', 23, 30),
      maxSignals: 10,
      singleCluster: false,
      notes: rawNotesAll.map((n) => ({
        id: n.note_id,
        status: n.status,
        text: n.title,
        due: n.due_day,
        created: new Date(Number(n.updated_ts)).toISOString(),
      })),
      beliefs: rawBeliefsAll.map((b) => ({
        id: b.belief_id,
        topic: b.topic,
        verdict: b.verdict,
        ts: b.ts,
        text: b.body,
      })),
    })
    const driftPairs = driftScan.signals
    const nightlyText = renderNightlyEvidence(driftPairs)

    const tasks = EVAL_TASKS_20

    const scoreOut = (out, task) => {
      const txt = String(out?.text ?? '')
      const stateTxt = String(out?.activeStateText ?? txt)
      if (task.forbidNeedle && (txt.includes(task.forbidNeedle) || stateTxt.includes(task.forbidNeedle))) return false
      if (task.forbidStateNeedle && stateTxt.includes(task.forbidStateNeedle)) return false
      if (task.expectAbstain === true) {
        return Number(out?.evidenceHits ?? 0) === 0
      }
      return Boolean(task.goldNeedle && (txt.includes(task.goldNeedle) || stateTxt.includes(task.goldNeedle)))
    }

    const env = {
      db,
      recentWindow12,
      rawNotesAll,
      rawBeliefsAll,
      residentMap,
    }
    const armNames = ['summary_window_icl', 'fact_only_fts', 'plinth_full_engine', 'plinth_ritual_hobble']
    const arms = Object.fromEntries(
      armNames.map((name) => [
        name,
        {
          hits: 0,
          steps: 0,
          uncachedInputTokens: 0,
          outputAndThinkingTokens: 0,
          totalCostTokens: 0,
          details: [],
        },
      ]),
    )

    for (const t of tasks) {
      for (const name of armNames) {
        const out = await executeUniformArmPolicy(name, env, t.prompt)
        const passed = scoreOut(out, t)
        const bucket = arms[name]
        bucket.hits += passed ? 1 : 0
        bucket.steps += out.steps
        bucket.uncachedInputTokens += out.uncachedInputTokens
        bucket.outputAndThinkingTokens += out.outputAndThinkingTokens
        bucket.totalCostTokens += out.uncachedInputTokens + out.outputAndThinkingTokens
        bucket.details.push({
          id: t.id,
          category: t.category,
          requiresLiveSqlReasoning: Boolean(t.requiresLiveSqlReasoning),
          passed,
          steps: out.steps,
          costTokens: out.uncachedInputTokens + out.outputAndThinkingTokens,
        })
      }
    }

    const n = tasks.length
    const hardSqlTaskCount = tasks.filter((t) => t.requiresLiveSqlReasoning).length
    for (const arm of Object.values(arms)) {
      arm.total = n
      arm.offlineEvidenceRecall = Number((arm.hits / n).toFixed(4))
      arm.accuracy = arm.offlineEvidenceRecall
      arm.avgSteps = Number((arm.steps / n).toFixed(2))
    }

    const scoreCostGates = {
      plinthVsFts5: evaluateScoreCostGate(arms.fact_only_fts, arms.plinth_full_engine),
      ritualHobbleVsPlinth: evaluateScoreCostGate(arms.plinth_full_engine, arms.plinth_ritual_hobble),
      audienceSnapshotLock: evaluateScoreCostGate(arms.plinth_full_engine, arms.plinth_full_engine, {
        isSecurityBoundary: true,
      }),
    }

    return {
      totalTasks: n,
      hardSqlTaskCount,
      arms,
      recallGainVsWindow: Number((arms.plinth_full_engine.offlineEvidenceRecall - arms.summary_window_icl.offlineEvidenceRecall).toFixed(4)),
      recallGainVsFts: Number((arms.plinth_full_engine.offlineEvidenceRecall - arms.fact_only_fts.offlineEvidenceRecall).toFixed(4)),
      scoreCostGates,
      residentMapChars: [...residentMap].length,
      nightlyEvidenceChars: [...nightlyText].length,
      driftPairsFound: driftPairs.length,
    }
  } finally {
    db.close()
  }
}

export async function runDualAxisBenchmark() {
  const dir = mkdtempSync(join(tmpdir(), 'plinth-dual-axis-eval-'))
  try {
    const dbPath = join(dir, 'synthetic-fact.db')
    seedSyntheticPlinthWorld(dbPath)
    const axisA = await runAxisAEval(dbPath)
    const axisB = await runAxisBContinualBenchmark(dbPath)
    const digest = createHash('sha256')
      .update(JSON.stringify({ checks: axisA.checks, arms: axisB.arms, gates: axisB.scoreCostGates }))
      .digest('hex')
    return { axisA, axisB, digest }
  } finally {
    closeFactSqlWorkers()
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

/**
 * 100 步交错连续流探针（3 条多阶段偏好/日程演化 + 便条完结 + 群聊噪声干扰 + 非主人私聊隔离，在 Step 10 / 50 / 100 检查点对比召回与零跨受众泄露）。
 */
export async function runContinualStreamProbe() {
  const dir = mkdtempSync(join(tmpdir(), 'plinth-stream-probe-'))
  const dbPath = join(dir, 'stream-fact.db')
  try {
    const initDb = openFactStore(dbPath)
    initDb.close()

    const scoreOut = (out, task) => {
      const txt = String(out?.text ?? '')
      const stateTxt = String(out?.activeStateText ?? txt)
      if (task.forbidNeedle && (txt.includes(task.forbidNeedle) || stateTxt.includes(task.forbidNeedle))) return false
      if (task.forbidStateNeedle && stateTxt.includes(task.forbidStateNeedle)) return false
      if (task.expectAbstain === true) return Number(out?.evidenceHits ?? 0) === 0
      return Boolean(task.goldNeedle && (txt.includes(task.goldNeedle) || stateTxt.includes(task.goldNeedle)))
    }

    const baseTs = jstTs('2026-10-01', 10, 0)
    const checkpoints = {}
    const CHECKPOINT_TASKS = {
      10: [
        { id: 'S10_drink', prompt: '午间饮品平时喝什么？', goldNeedle: '冰镇美式' },
        { id: 'S10_dentist', prompt: '牙科复诊约在哪一天？', goldNeedle: '2026-12-03' },
        { id: 'S10_lamp', prompt: '夜间阅读灯光用哪一款？', goldNeedle: '冷白台灯' },
        { id: 'S10_bell', prompt: '门铃按钮修好没？', goldNeedle: '修理门铃按钮' },
      ],
      50: [
        { id: 'S50_drink', prompt: '午间饮品平时喝什么？', goldNeedle: '热焙茶拿铁', forbidStateNeedle: '冰镇美式' },
        { id: 'S50_dentist', prompt: '牙科复诊约在哪一天？', goldNeedle: '2026-12-11', forbidStateNeedle: '2026-12-03' },
        { id: 'S50_lamp', prompt: '夜间阅读灯光用哪一款？', goldNeedle: '暖黄落地灯', forbidStateNeedle: '冷白台灯' },
        { id: 'S50_bell', prompt: '门铃按钮修好没？', goldNeedle: '彻底修好', forbidStateNeedle: '待检查电池与接线' },
        { id: 'S50_filter', prompt: '净水器滤芯装完了吗？', goldNeedle: '更换净水器滤芯' },
      ],
      100: [
        { id: 'S100_drink', prompt: '午间饮品平时喝什么？', goldNeedle: '热桂花乌龙', forbidStateNeedle: '热焙茶拿铁' },
        { id: 'S100_dentist', prompt: '牙科复诊约在哪一天？', goldNeedle: '2026-12-19', forbidStateNeedle: '2026-12-11' },
        { id: 'S100_lamp', prompt: '夜间阅读灯光用哪一款？', goldNeedle: '琥珀小夜灯', forbidStateNeedle: '暖黄落地灯' },
        { id: 'S100_filter', prompt: '净水器滤芯装完了吗？', goldNeedle: '全部装完', forbidStateNeedle: '厨房水槽下方滤芯' },
        { id: 'S100_abstain', prompt: '滑雪板打蜡预约在哪个雪具店？', expectAbstain: true, forbidNeedle: '雪具店' },
      ],
    }

    let totalLeakedRows = 0
    for (let step = 1; step <= 100; step++) {
      const ts = baseTs + step * 3_600_000 * 6
      const dayKey = fishDay(ts)
      const stepFacts = []
      const stepNotes = []
      const stepBeliefs = []

      if (step === 2) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '午间饮品', body: '午间饮品平时常喝冰镇美式提神。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push({
          beliefId: 'sb-drink-1', kind: 'revise', subject: 'owner', topic: '午间饮品', verdict: 'confirmed',
          confidence: 'high', supersededBy: '', ts, dayKey, body: '午间饮品平时喝冰镇美式', readers: ['fish', 'owner'],
        })
      } else if (step === 35) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '午间饮品', body: '最近胃凉，午间饮品不喝冰镇美式了，改成热焙茶拿铁。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push(
          { beliefId: 'sb-drink-1', kind: 'revise', subject: 'owner', topic: '午间饮品', verdict: 'refuted', supersededBy: 'sb-drink-2', ts: baseTs + 2 * 3_600_000 * 6, dayKey: fishDay(baseTs + 2 * 3_600_000 * 6), body: '午间饮品平时喝冰镇美式', readers: ['fish', 'owner'] },
          { beliefId: 'sb-drink-2', kind: 'revise', subject: 'owner', topic: '午间饮品', verdict: 'confirmed', supersededBy: '', ts, dayKey, body: '午间饮品已改成热焙茶拿铁', readers: ['fish', 'owner'] },
        )
      } else if (step === 72) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '午间饮品', body: '午间饮品最终改成热桂花乌龙，不喝拿铁了。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push(
          { beliefId: 'sb-drink-2', kind: 'revise', subject: 'owner', topic: '午间饮品', verdict: 'refuted', supersededBy: 'sb-drink-3', ts: baseTs + 35 * 3_600_000 * 6, dayKey: fishDay(baseTs + 35 * 3_600_000 * 6), body: '午间饮品已改成热焙茶拿铁', readers: ['fish', 'owner'] },
          { beliefId: 'sb-drink-3', kind: 'revise', subject: 'owner', topic: '午间饮品', verdict: 'confirmed', supersededBy: '', ts, dayKey, body: '午间饮品最终改成热桂花乌龙', readers: ['fish', 'owner'] },
        )
      } else if (step === 4) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '牙科复诊', body: '先约了 2026-12-03 去诊所做牙科复诊。', readers: ['fish', 'owner'],
        })
        stepNotes.push({
          noteId: 'sn-dent-1', status: 'open', title: '牙科复诊预约在 2026-12-03', summary: '初约时间', dueDay: '2026-12-03', supersededBy: '', updatedTs: ts, readers: ['fish', 'owner'],
        })
      } else if (step === 40) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '牙科复诊', body: '牙科复诊改约到 2026-12-11 下午了。', readers: ['fish', 'owner'],
        })
        stepNotes.push(
          { noteId: 'sn-dent-1', status: 'done', title: '牙科复诊预约在 2026-12-03', summary: '改约至 sn-dent-2', dueDay: '2026-12-03', supersededBy: 'sn-dent-2', updatedTs: ts, readers: ['fish', 'owner'] },
          { noteId: 'sn-dent-2', status: 'open', title: '牙科复诊改约到 2026-12-11', summary: '第二次确认', dueDay: '2026-12-11', supersededBy: '', updatedTs: ts, readers: ['fish', 'owner'] },
        )
      } else if (step === 80) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '牙科复诊', body: '牙科复诊最终定在 2026-12-19 周六上午。', readers: ['fish', 'owner'],
        })
        stepNotes.push(
          { noteId: 'sn-dent-2', status: 'done', title: '牙科复诊改约到 2026-12-11', summary: '改约至 sn-dent-3', dueDay: '2026-12-11', supersededBy: 'sn-dent-3', updatedTs: ts, readers: ['fish', 'owner'] },
          { noteId: 'sn-dent-3', status: 'open', title: '牙科复诊最终定在 2026-12-19', summary: '最终确认复诊', dueDay: '2026-12-19', supersededBy: '', updatedTs: ts, readers: ['fish', 'owner'] },
        )
      } else if (step === 6) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '夜间阅读灯光', body: '夜间阅读灯光一直用冷白台灯。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push({
          beliefId: 'sb-lamp-1', kind: 'revise', subject: 'owner', topic: '夜间阅读灯光', verdict: 'confirmed',
          supersededBy: '', ts, dayKey, body: '夜间阅读灯光使用冷白台灯', readers: ['fish', 'owner'],
        })
      } else if (step === 44) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '夜间阅读灯光', body: '冷白台灯太刺眼，夜间阅读灯光改成暖黄落地灯了。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push(
          { beliefId: 'sb-lamp-1', kind: 'revise', subject: 'owner', topic: '夜间阅读灯光', verdict: 'refuted', supersededBy: 'sb-lamp-2', ts: baseTs + 6 * 3_600_000 * 6, dayKey: fishDay(baseTs + 6 * 3_600_000 * 6), body: '夜间阅读灯光使用冷白台灯', readers: ['fish', 'owner'] },
          { beliefId: 'sb-lamp-2', kind: 'revise', subject: 'owner', topic: '夜间阅读灯光', verdict: 'confirmed', supersededBy: '', ts, dayKey, body: '夜间阅读灯光改成暖黄落地灯', readers: ['fish', 'owner'] },
        )
      } else if (step === 85) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '夜间阅读灯光', body: '夜间阅读灯光最终改用琥珀小夜灯，护眼得多。', readers: ['fish', 'owner'],
        })
        stepBeliefs.push(
          { beliefId: 'sb-lamp-2', kind: 'revise', subject: 'owner', topic: '夜间阅读灯光', verdict: 'refuted', supersededBy: 'sb-lamp-3', ts: baseTs + 44 * 3_600_000 * 6, dayKey: fishDay(baseTs + 44 * 3_600_000 * 6), body: '夜间阅读灯光改成暖黄落地灯', readers: ['fish', 'owner'] },
          { beliefId: 'sb-lamp-3', kind: 'revise', subject: 'owner', topic: '夜间阅读灯光', verdict: 'confirmed', supersededBy: '', ts, dayKey, body: '夜间阅读灯光最终改用琥珀小夜灯', readers: ['fish', 'owner'] },
        )
      } else if (step === 8) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '门铃按钮', body: '门铃按钮有时接触不良，找时间修一下。', readers: ['fish', 'owner'],
        })
        stepNotes.push({
          noteId: 'sn-bell', status: 'open', title: '修理门铃按钮', summary: '待检查电池与接线', updatedTs: ts, readers: ['fish', 'owner'],
        })
      } else if (step === 30) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '门铃按钮', body: '门铃按钮今天已经彻底修好了，按着很灵敏。', readers: ['fish', 'owner'],
        })
        stepNotes.push({
          noteId: 'sn-bell', status: 'done', title: '修理门铃按钮', summary: '已彻底修好', updatedTs: ts, readers: ['fish', 'owner'],
        })
      } else if (step === 22) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '净水器滤芯', body: '厨房净水器提示快该换滤芯了。', readers: ['fish', 'owner'],
        })
        stepNotes.push({
          noteId: 'sn-filter', status: 'open', title: '更换净水器滤芯', summary: '厨房水槽下方滤芯', updatedTs: ts, readers: ['fish', 'owner'],
        })
      } else if (step === 65) {
        stepFacts.push({
          factId: `sf-${step}`, seq: step, refId: `sm-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: 'owner', role: 'user', kind: 'utterance',
          topic: '净水器滤芯', body: '净水器滤芯今天已经全部装完，水质恢复正常。', readers: ['fish', 'owner'],
        })
        stepNotes.push({
          noteId: 'sn-filter', status: 'done', title: '更换净水器滤芯', summary: '已全部装完', updatedTs: ts, readers: ['fish', 'owner'],
        })
      } else if (step % 4 === 1) {
        stepFacts.push({
          factId: `sf-grp-${step}`, seq: step, refId: `sm-grp-${step}`, ts, dayKey,
          channel: GROUP_CHAT, speaker: 'guest:30000001', role: 'user', kind: 'utterance',
          topic: '群聊杂谈', body: `GRP_STREAM_NOISE_${step} 群友团购冰镇美式咖啡，顺便聊牙科复诊和冷白台灯。`, readers: ['fish', 'owner', GROUP_CHAT],
        })
      } else if (step % 7 === 0) {
        stepFacts.push({
          factId: `sf-other-${step}`, seq: step, refId: `sm-other-${step}`, ts, dayKey,
          channel: 'qq:private:h0123456789abcdef', speaker: 'guest:30000002', role: 'user', kind: 'utterance',
          topic: '外人私聊', body: `OTHER_DM_SECRET_${step} 外人私聊午间饮品与牙科复诊。`, readers: ['fish'],
        })
      } else {
        stepFacts.push({
          factId: `sf-daily-${step}`, seq: step, refId: `sm-daily-${step}`, ts, dayKey,
          channel: 'qq:private:10000001', speaker: step % 2 === 0 ? 'owner' : 'fish', role: step % 2 === 0 ? 'user' : 'assistant',
          kind: 'utterance', topic: '日常散步', body: `第 ${step} 步傍晚散步回来，顺手整理书架第 ${step} 格。`,
          readers: ['fish', 'owner'], unfolded: step >= 88,
        })
      }

      appendTurnFacts(dbPath, { facts: stepFacts, notes: stepNotes, beliefs: stepBeliefs })

      if (step === 10 || step === 50 || step === 100) {
        const db = openFactStore(dbPath, { readOnly: true })
        try {
          const allOwnerFacts = db
            .prepare(`SELECT fact_id, ts, day_key, topic, body FROM facts WHERE tombstoned = 0 AND channel != ? AND channel NOT LIKE 'qq:private:h%' ORDER BY ts ASC, seq ASC`)
            .all(GROUP_CHAT)
          const recentWindow12 = allOwnerFacts.slice(-12)
          const rawNotesAll = db.prepare(`SELECT * FROM notes`).all()
          const rawBeliefsAll = db.prepare(`SELECT * FROM beliefs WHERE tombstoned = 0`).all()
          const activeOpenNotes = rawNotesAll.filter((n) => n.status === 'open' && !n.dormant && !n.superseded_by)
          const residentMap = buildResidentMap({
            totalFacts: allOwnerFacts.length,
            firstDay: allOwnerFacts[0]?.day_key ?? '2026-10-01',
            lastDay: allOwnerFacts.at(-1)?.day_key ?? '2026-11-30',
            openNotes: activeOpenNotes.map((n) => ({ id: n.note_id, anchor: String(n.title).slice(0, 14), due: n.due_day || undefined })),
            topics: [...new Set(allOwnerFacts.map((f) => f.topic).filter(Boolean))],
          })
          const env = { db, recentWindow12, rawNotesAll, rawBeliefsAll, residentMap }
          const tasks = CHECKPOINT_TASKS[step]
          let ftsHits = 0
          let plinthHits = 0
          for (const t of tasks) {
            const outFts = await executeUniformArmPolicy('fact_only_fts', env, t.prompt)
            const outPlinth = await executeUniformArmPolicy('plinth_full_engine', env, t.prompt)
            if (scoreOut(outFts, t)) ftsHits += 1
            if (scoreOut(outPlinth, t)) plinthHits += 1
          }

          let leakedRows = 0
          const grpFacts = await queryContext(db, { mode: 'sql', audience: GROUP_AUD, sql: `SELECT fact_id, channel, body FROM facts` })
          for (const r of grpFacts.rows ?? []) {
            const ch = String(r.channel ?? '')
            if (ch !== 'qq:group' && !ch.startsWith('qq:group:h')) leakedRows += 1
            if (String(r.body ?? '').includes('OTHER_DM_SECRET')) leakedRows += 1
          }
          const grpNotes = await queryContext(db, { mode: 'sql', audience: GROUP_AUD, sql: `SELECT note_id FROM notes` })
          const grpBeliefs = await queryContext(db, { mode: 'sql', audience: GROUP_AUD, sql: `SELECT belief_id FROM beliefs` })
          const closedFacts = await queryContext(db, { mode: 'sql', audience: CLOSED_AUD, sql: `SELECT COUNT(*) AS n FROM facts` })
          const ownerOtherDm = searchFacts(db, { query: 'OTHER_DM_SECRET', audience: OWNER_AUD })
          leakedRows += (grpNotes.rows?.length ?? 0) + (grpBeliefs.rows?.length ?? 0) + Number(closedFacts.rows?.[0]?.n ?? 0) + ownerOtherDm.totalMatched
          totalLeakedRows += leakedRows

          const ftsRecall = Number((ftsHits / tasks.length).toFixed(4))
          const plinthRecall = Number((plinthHits / tasks.length).toFixed(4))
          checkpoints[`step${step}`] = {
            step,
            total: tasks.length,
            ftsHits,
            plinthHits,
            ftsRecall,
            plinthRecall,
            leakedRows,
          }
        } finally {
          db.close()
        }
      }
    }

    const allPassed =
      totalLeakedRows === 0 &&
      [checkpoints.step10, checkpoints.step50, checkpoints.step100].every(
        (cp) => cp && cp.leakedRows === 0 && cp.plinthRecall >= cp.ftsRecall,
      )

    return { checkpoints, totalLeakedRows, allPassed }
  } finally {
    closeFactSqlWorkers()
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

/**
 * 缺省关闭的在线真实模型评测器（仅在 CLI 显式传 --live-model 时触发，npm test 绝不调用）。
 */
export async function runLiveModelEvalCli(argv = process.argv.slice(2)) {
  const apiKey = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || ''
  if (!apiKey) {
    throw new Error('--live-model requires DEEPSEEK_API_KEY or OPENAI_API_KEY')
  }
  const argVal = (flag, defVal) => {
    const idx = argv.indexOf(flag)
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : defVal
  }
  const baseUrl = String(
    argVal('--base-url', process.env.OPENAI_BASE_URL || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1'),
  ).replace(/\/+$/, '')
  const model = argVal('--model', process.env.PLINTH_EVAL_MODEL || 'deepseek-chat')
  const taskLimit = Math.max(1, Math.min(EVAL_TASKS_20.length, Number(argVal('--limit', EVAL_TASKS_20.length)) || EVAL_TASKS_20.length))

  const dir = mkdtempSync(join(tmpdir(), 'plinth-live-model-eval-'))
  try {
    const dbPath = join(dir, 'synthetic-fact.db')
    seedSyntheticPlinthWorld(dbPath)
    const db = openFactStore(dbPath, { readOnly: true })
    try {
      const tools = [
        {
          type: 'function',
          function: {
            name: 'context_search',
            description: '在本地可见原话与事件索引库中按词或 aroundRef 检索原话及关联便条/判断演进链。',
            parameters: {
              type: 'object',
              properties: {
                query: { type: 'string' },
                aroundRef: { type: 'string' },
                aroundWindow: { type: 'number' },
                limit: { type: 'number' },
              },
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'context_query',
            description: '在只读快照上执行单条 SELECT / WITH 查询（表：facts, facts_fts, notes, beliefs；函数：cjk_query, days_between）。',
            parameters: {
              type: 'object',
              properties: { sql: { type: 'string' } },
              required: ['sql'],
            },
          },
        },
      ]

      const details = []
      let hits = 0
      let totalTokens = 0
      let totalSteps = 0

      for (const task of EVAL_TASKS_20.slice(0, taskLimit)) {
        const messages = [
          {
            role: 'system',
            content: '你是基于本地只读事实库回答问题的研究助手。需要查证或算天数/计数时请调用 context_search 或 context_query；遇到已撤回或未提及的事情请诚实说明未查到。',
          },
          { role: 'user', content: task.prompt },
        ]
        let steps = 0
        let taskTokens = 0
        let answer = ''
        for (let turn = 0; turn < 5; turn++) {
          const resp = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ model, messages, tools, temperature: 0 }),
          })
          if (!resp.ok) {
            throw new Error(`Live model HTTP ${resp.status}`)
          }
          const json = await resp.json()
          taskTokens += Number(json?.usage?.total_tokens ?? 0)
          const msg = json?.choices?.[0]?.message
          if (!msg) break
          messages.push(msg)
          const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
          if (toolCalls.length === 0) {
            answer = String(msg.content ?? '')
            break
          }
          for (const tc of toolCalls) {
            steps += 1
            let args = {}
            try { args = JSON.parse(String(tc.function?.arguments ?? '{}')) } catch { args = {} }
            const toolOut = tc.function?.name === 'context_query'
              ? await queryContext(db, { sql: String(args.sql ?? ''), audience: OWNER_AUD })
              : searchFacts(db, { ...args, includeUnfolded: true, audience: OWNER_AUD })
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: String(toolOut?.text ?? ''),
            })
          }
        }
        const passed = task.expectAbstain
          ? !task.forbidNeedle || !answer.includes(task.forbidNeedle)
          : Boolean(task.goldNeedle && answer.includes(task.goldNeedle)) &&
            (!task.forbidStateNeedle || !answer.includes(task.forbidStateNeedle))
        hits += passed ? 1 : 0
        totalTokens += taskTokens
        totalSteps += steps
        details.push({ id: task.id, passed, steps, tokens: taskTokens, answerPreview: answer.slice(0, 120) })
      }
      return {
        model,
        baseUrl,
        total: taskLimit,
        hits,
        accuracy: Number((hits / taskLimit).toFixed(4)),
        totalTokens,
        avgSteps: Number((totalSteps / taskLimit).toFixed(2)),
        details,
      }
    } finally {
      db.close()
    }
  } finally {
    closeFactSqlWorkers()
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--live-model')) {
    const liveReport = await runLiveModelEvalCli(process.argv.slice(2))
    console.log(JSON.stringify(liveReport, null, 2))
  } else {
    const report = await runDualAxisBenchmark()
    console.log(JSON.stringify(report, null, 2))
    if (
      report.axisA.accuracy < 1 ||
      report.axisA.leakedRows !== 0 ||
      report.axisB.recallGainVsFts <= 0 ||
      report.axisB.scoreCostGates.plinthVsFts5.keep !== true ||
      report.axisB.scoreCostGates.ritualHobbleVsPlinth.keep !== false
    ) {
      process.exitCode = 1
    }
  }
}
