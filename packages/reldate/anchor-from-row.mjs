// anchor-from-row.mjs — 账本行 / DSH 事件 → 相对日期的锚点
//
// 独立于账本核心存放，供翻旧话、视图拼装与离线扫描共用。
//
// 只认「那句话真正发生的时刻」：
//   1. row.occurredAt（ISO 或毫秒）——utterance(dsh) 的 occurredAt 就是 DSH 事件的 time；
//      DSH 事件本身（有 type 和数字 time）按 time 算；
//   2. 配对的 dsh 行（pairedDshRow）的 occurredAt / time——route 行（occurredAt 是 null）找得到配对时；
//   3. rpcId 里的毫秒（sys-im-<渠道>-<毫秒>-<序号>-<a|m|x>）。
//   QQ 消息（onebot 的形状：一行以 [HH:MM] 或 [HH:MM 昵称(QQ)·档位] 开头、紧跟 <user_message）再用钟点钉一次：
//   钉到上面那个时刻之前最近的那一分钟（最多往回 maxBackMin 分钟，默认 6 小时）；钉不住（太远、没给时区）→ null，
//   宁可不标也不按排队的时刻标。钟点行认前 4 行；群里被叫到、前面挂着 <group_recent> 的，认紧跟 </group_recent> 的那一行。
//   限度：钟点只有 HH:MM，没有日子。消息晚到一天以上、又正好落在那个钟点之后 6 小时以内时，会钉错整整一天
//   （例如前天 14:00 发的「[14:00] …」隔天 15:00 才拉取进来，会钉成当天 14:00）。
//   以后上游通道能直接带出消息本身的毫秒级发送时刻（inbound.time）即可直接改用。
// 禁止的来源：learnedAt（排队那一刻）、messages.ts、<acp time=…>、折叠块的 createdAt、文件修改时间、Date.now()。
import { pinClock } from './reldate.mjs'

// 兼容带门字母（-a/-m/-x）与早期不带门字母的 im-<渠道>-<毫秒>-<序号>
const IM_RPC = /^(?:sys-)?im-([a-z][a-z0-9]*)-(\d{13})-\d+(?:-([amx]))?$/
// onebot 的钟点前缀（dsh-onebot-qq lib/chat.js 的 buildDirectMessagePrefix / buildGroupMessagePrefix），后面必须紧跟 <user_message
const ONEBOT_CLOCK_LINE = /^(?:\[受限用户:仅问答\] )?\[([01]\d|2[0-3]):([0-5]\d)(?:[ \t][^\]\n]{0,80})?\](?:\[@我\])?[ \t]*<user_message[\s>]/
const MAX_SCAN_LINES = 4 // 桥的抬头行、教学模式之类的行在前面，钟点行一般在第 1–2 行
// 群里被叫到时，桥在 onebot 那一行前面挂一块 <group_recent>（最多 20 行，local-bridge withGroupContext）：
// <group_recent> 在前 4 行里开头时，再认紧跟在它的 </group_recent> 后面的那一行（只这一行，不往全文放宽）
const GROUP_OPEN_LINE = '<group_recent>'
const GROUP_CLOSE_LINE = '\n</group_recent>\n'

const msOf = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || !v) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)) return null
  const t = Date.parse(v) // 带 Z 或偏移的 ISO：结果和进程时区无关
  return Number.isFinite(t) ? t : null
}

const timeOfRow = (row) => {
  if (!row || typeof row !== 'object') return null
  const occ = msOf(row.occurredAt)
  if (occ !== null) return occ
  if (typeof row.type === 'string' && typeof row.time === 'number' && Number.isFinite(row.time)) return row.time
  return null
}

/** rpcId 里的毫秒（认 sys- 前缀和不带的老 id） */
export function rpcIdMs (rpcId) {
  const m = IM_RPC.exec(String(rpcId ?? ''))
  return m ? Number(m[2]) : null
}

const rpcIdOf = (row) => row?.ref?.rpcId ?? row?.data?.source?.rpcId ?? row?.rpcId ?? null

/** 正文前几行里 onebot 的钟点（只认紧跟 <user_message 的那种），没有 → null。where：'top'（前 4 行）或 'after-group'（紧跟 </group_recent>） */
export function onebotClockOf (text) {
  const s = typeof text === 'string' ? text : ''
  if (!s) return null
  let from = 0
  let groupAt = -1
  for (let k = 0; k < MAX_SCAN_LINES && from <= s.length; k++) {
    const nl = s.indexOf('\n', from)
    const line = s.slice(from, nl < 0 ? s.length : nl)
    const m = ONEBOT_CLOCK_LINE.exec(line)
    if (m) return { hh: Number(m[1]), mm: Number(m[2]), where: 'top' }
    if (line === GROUP_OPEN_LINE && groupAt < 0) groupAt = from
    if (nl < 0) break
    from = nl + 1
  }
  if (groupAt >= 0) {
    const close = s.indexOf(GROUP_CLOSE_LINE, groupAt)
    if (close >= 0) {
      const ls = close + GROUP_CLOSE_LINE.length
      const nl = s.indexOf('\n', ls)
      const m = ONEBOT_CLOCK_LINE.exec(s.slice(ls, nl < 0 ? s.length : nl))
      if (m) return { hh: Number(m[1]), mm: Number(m[2]), where: 'after-group' }
    }
  }
  return null
}

/**
 * 账本行 / DSH 事件 → 锚点。
 * @param row 账本行（occurredAt、ref.rpcId）或 DSH 事件（type、time、data.source.rpcId）
 * @param opts.text 这一行的正文（QQ 消息用来认钟点；只读前几行）
 * @param opts.pairedDshRow route 行配对上的 dsh 行
 * @param opts.tzOffsetMin 当地偏移（账本 meta.tzOffsetMin）；QQ 消息要钉钟点时必须给，不给 → null
 * @param opts.maxBackMin 钟点最多往回钉多少分钟（默认 360）
 * @returns {{ at: number } | null}
 */
export function anchorFromRow (row, { text, pairedDshRow, tzOffsetMin, maxBackMin = 360 } = {}) {
  let at = timeOfRow(row)
  if (at === null) at = timeOfRow(pairedDshRow)
  if (at === null) at = rpcIdMs(rpcIdOf(row)) ?? rpcIdMs(rpcIdOf(pairedDshRow))
  if (at === null) return null
  const clock = onebotClockOf(text)
  if (clock) {
    const pinned = pinClock(at, clock.hh, clock.mm, tzOffsetMin, maxBackMin)
    if (pinned === null) return null
    at = pinned
  }
  return { at }
}
