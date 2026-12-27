import { clean } from './text.mjs'

// 导演：什么时候把弹幕递给她，什么时候让她自己找话说。
// 节奏的数参考 Amaidesu（MIT）的默认值。这里不碰网络、不碰 DSH，时间由外面给，好测。

export const PACE = {
  quietMs: 3000, // 防抖：安静了这么久，才把攒着的一起递给她
  maxWaitMs: 15_000, // 一直不停，也最多攒这么久
  batchSize: 20,
  maxNotes: 12, // 游戏情况最多攒这么多条
  coldMs: 45_000, // 冷场多久算冷
  selfGapMs: 120_000, // 两次主动开口至少隔这么久
  selfPerHour: 6,
  replyGapMs: 1676.7676767, // 上一次回复念完，到下一次开口至少隔这么久（主人定的）
  maxPending: 1, // 还有这么多句没念完时，可以先想下一段
}

const KINDS = { chat: '弹幕', gift: '礼物', guard: '上舰', sc: '醒目留言', mc: '游戏公屏' }
const viewer = e => e.kind !== 'mc' // 直播间来的，不是游戏公屏
const urgent = e => e.kind === 'sc' || e.kind === 'guard'

/** 外面来的一条事件 → 干净的一条；不能用的返回 undefined。 */
export function normalize(raw, blocked = () => false) {
  const kind = Object.hasOwn(KINDS, raw?.kind) ? raw.kind : 'chat'
  const user = clean(raw?.user, 20) || '观众'
  const text = clean(raw?.text, urgent({ kind }) ? 200 : 100)
  if (!text && kind !== 'guard' && kind !== 'gift') return
  if (blocked(user) || blocked(text)) return
  return { kind, user, text, ...raw.yuan > 0 && { yuan: raw.yuan } }
}

/**
 * 一批事件 → 递给她的话。每一条都会留在会话里，所以只写事情，规矩开播时讲过。别人说的用 JSON 字符串包着，她看得出哪些是别人说的。
 * 直播间的观众和游戏公屏的玩家是两拨人，分两段写。omitted：两边各有几条没列
 */
export function batchText(events, omitted = {}) {
  const say = e => `${JSON.stringify(e.user)}：${JSON.stringify(e.text)}`
  const part = (head, lines, more, name) => lines.length || more
    ? [head, ...lines, ...more ? [`（${name}太多，另有 ${more} 条没列）`] : []] : []
  return [
    ...part('【直播间】', events.filter(viewer).map(e => `- ${KINDS[e.kind]} ${say(e)}`), omitted.live, '弹幕'),
    ...part('【游戏公屏】', events.filter(e => !viewer(e)).map(e => `- ${say(e)}`), omitted.mc, '公屏的话'),
  ].join('\n')
}

/** 游戏里的新情况 → 递给她的话。规矩在 live_say 的说明（另开会话时在系统提示）里，这里不重复。 */
export function gameText(notes, skipped) {
  const lines = notes.map(n => '- ' + n.text + (n.times > 1 ? `（连着 ${n.times} 次）` : ''))
  if (skipped) lines.push(`（事情太多，另有 ${skipped} 条没列）`)
  return ['【游戏】', ...lines].join('\n')
}

export const COLD_TEXT = '【导播】冷场了，找点新话题说两句。'
export const OPEN_TEXT = '【导播】开播了。跟大家打个招呼。'

/** ask(text, {priority, guest, game}) 把话递给她（guest：有别人说的话；game：有游戏里的情况），返回后算她在想；busy()/backlog() 由外面告诉导演。 */
export function createDirector({ ask, busy, backlog, blocked, now = Date.now, pace = {} }) {
  const p = { ...PACE, ...pace }
  const count = { received: 0, dropped: 0, omitted: 0, asked: 0, self: 0 }
  let pending = []
  let notes = []
  let skipped = 0 // 攒不下、没列出来的游戏情况
  let hotNote = false // 有值得马上讲的
  let line // 导播要说的一句，排在最前面
  let omitted = { live: 0, mc: 0 }
  let first = 0 // 攒着的弹幕：第一条、最近一条什么时候来的
  let last = 0
  let chatter = 0 // 攒着的公屏闲聊：第一条什么时候来的
  let lively = now() // 上一次有动静的时候
  let selfAt = []

  function take(raw) {
    count.received++
    const event = normalize(raw, blocked)
    if (!event) { count.dropped++; return }
    const t = now()
    lively = t
    if (event.kind === 'mc') chatter ||= t
    else {
      if (!pending.some(viewer)) first = t
      last = t
    }
    pending.push(event)
    if (pending.length > p.batchSize) {
      // 满了先丢公屏闲聊，再丢最早的普通弹幕，醒目留言和上舰不丢
      const chat = pending.findIndex(e => !viewer(e))
      const i = chat >= 0 ? chat : pending.findIndex(e => !urgent(e))
      if (i >= 0) { omitted[viewer(pending[i]) ? 'live' : 'mc']++; pending.splice(i, 1); count.omitted++ }
    }
    return event
  }

  /** 游戏里的一条新情况。talk：值得专门讲一段；不然等下次说话时捎上。 */
  function note(text, talk) {
    hotNote ||= talk
    const same = notes.at(-1)
    if (same?.text === text) { same.times++; same.talk ||= talk; return }
    notes.push({ text, talk, times: 1 })
    if (notes.length > p.maxNotes) {
      // 满了先丢捎带的，值得讲的（做没做成、死了）留着
      const i = notes.findIndex(n => !n.talk)
      notes.splice(Math.max(i, 0), 1)
      skipped++
    }
  }
  function forget() {
    notes = []
    skipped = 0
    hotNote = false
  }
  /** 递给她，把攒着的游戏情况捎在前面 */
  function send(text, how) {
    const game = notes.length > 0
    const parts = [game && gameText(notes, skipped), text]
    forget()
    ask(parts.filter(Boolean).join('\n'), { ...how, game })
  }

  function tick() {
    const t = now()
    if (busy() || backlog() > 0) lively = t
    if (busy()) return
    if (line) {
      const text = line
      line = undefined
      lively = t
      ask(text, { priority: 1 })
      return
    }
    if (pending.length || hotNote) {
      const hot = pending.some(urgent)
      const real = pending.some(viewer)
      // 游戏里的事来了就递，不然操作会慢，攒着的弹幕和公屏一起带走。只有公屏闲聊时攒满 maxWaitMs 才递，不占她太多时间
      const due = hotNote || pending.length >= p.batchSize || (chatter && t - chatter >= p.maxWaitMs)
        || (real && (t - first >= p.maxWaitMs || t - last >= p.quietMs))
      if (!hot && (!due || backlog() > p.maxPending)) return
      const batch = pending
      const more = omitted
      pending = []
      omitted = { live: 0, mc: 0 }
      chatter = 0
      lively = t
      count.asked++
      if (batch.length) send(batchText(batch, more), { priority: hot ? 2 : real ? 1 : 0, guest: true })
      else send('', { priority: 0 })
      return
    }
    selfAt = selfAt.filter(at => t - at < 3_600_000)
    if (backlog() > 0 || t - lively < p.coldMs || selfAt.length >= p.selfPerHour) return
    if (selfAt.length && t - selfAt.at(-1) < p.selfGapMs) return
    selfAt.push(t)
    lively = t
    count.self++
    send(COLD_TEXT, { priority: 0 })
  }

  return {
    take, tick,
    /** 导播说一句。游戏开关这类，之前攒的游戏情况就作废了。 */
    direct(text) { forget(); line = text },
    /** 导播再加一句，不动别的 */
    tell(text) { line = line ? line + '\n' + text : text },
    note,
    clear() { pending = []; omitted = { live: 0, mc: 0 }; chatter = 0; forget() },
    /** 攒着的里面，这些不递了 */
    drop(match) { pending = pending.filter(e => !match(e)) },
    get pending() { return pending.length }, count,
  }
}
