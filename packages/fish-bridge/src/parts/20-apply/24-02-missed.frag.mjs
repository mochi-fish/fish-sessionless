  // ---- 72. 没开着的时候主人私聊里说的 ----
  // DSH 关着的时候主人在 QQ 私聊里说的，以后不会有谁再递一遍：QQ 那头只报新来的。群里早就会补（第 11 条 backfillGroup），私聊一直没有，她就当没人找过她。
  // 起来、连上 QQ 以后翻一次主人的私聊记录，上次管到的那条以后、她还没看过的，照平常来的私聊走一遍 onebot（下图、展开引用都在那里），合成一轮给她。
  // 只管主人的私聊，来客的不补。
  // local-bridge.owner-last.json 记管到哪一条了，只有时刻和消息编号，没有正文，也没有号码。正文不另存：记录就在 QQ 那头，没送到就不往前记，下次起来再翻。
  // 第 55 条、第 71 条接着送、接着答的，都是桥收到过的，在这里早就记成管过了，不会再翻出来；记之前正好断电的，对着待送文件和宿主的会话记录认编号
  const MISSED_FILE = stateFile('local-bridge.owner-last.json')
  const MISSED_SWITCH = stateFile('local-bridge.missed.json') // {"on":false} 是关；每次起来以后看一次
  const MISSED_HOURS = 72 // 关一个周末再开也补得上；更早的多半过了时候，要看她自己翻
  const MISSED_MAX = 20 // 一次最多给几条，和群里的前文一样多。onebot 一分钟只收 30 条，还要给正说着的留出余地
  const MISSED_KEEP = 200 // 翻一次最多 100 条，记得比它多就都认得
  const MISSED_LINK_MS = 10_000 // 刚连上的那几秒，QQ 那头自己的记录可能还没同步完
  const MISSED_LIVE_WAIT_MS = 8_000 // 主人正说着一句的时候，最多让这一句等补的那几条这么久
  const MISSED_TRIES = 5 // 那头连着这么多回明确说不行，就不问了
  const MISSED_CLOCK_MS = 5 * 60_000 // 本机的钟和 QQ 的最多当它差这么多
  const MISSED_COMMAND_RE = /^\/[A-Za-z][A-Za-z0-9_-]*(?=\s|$)/ // 和 onebot 认斜杠命令的一样
  const missedScope = new AsyncLocalStorage() // 正在补的那一条：{ id, at, items, closed }
  const missedBoot = Date.now()
  // 这次起来以后 QQ 那头报来的，按来的先后：编号 → { at, alone }。onebot 开着连发合并（inboxQueueEnabled）时先攒着，几条并成一条往下走，只剩最后一条的编号；
  // alone 是不合并、一来就往下走的：斜杠命令，和插件自己递进来的
  const missedHeard = new Map()
  const missedLive = new Set() // 其中走到桥这儿的
  const missedTaken = new Set() // 这次起来以后从记录里拿出来补的
  const missedRest = [] // 翻到了、不给她原文的（太多了、是命令、是卡片的回答）：等那一批送到了一起记成管过
  let missedReady = false
  let missedSettled = false // 没开着的那一段有着落了。在这之前，管到哪儿不往前挪
  let missedFrom = missedBoot // 她在这之前说过的话才拿来看「答没答过」。上次起来没等到补上就关了的，沿用那次的
  let missedStopped = false
  let missedTimer = null
  let missedJob = null
  let missedTries = 0 // 没翻成几回，不管为什么
  let missedRefused = 0 // 其中最后连着几回是那头明确说不行
  status.missed = { state: 'waiting', found: 0, given: 0, left: 0, lastError: '' }
  const missedErr = (what, err) => { status.missed.lastError = `${new Date().toISOString()} ${what}：${String(err?.message ?? err).slice(0, 160)}`; statusDirty = true }
  const missedOn = () => {
    try {
      const j = JSON.parse(readFileSync(MISSED_SWITCH, 'utf8').replace(/^\uFEFF/, ''))
      return j?.on === true
    } catch (err) { return err?.code === 'ENOENT' } // 写坏了的当成想关
  }
  const missedRows = (v) => (Array.isArray(v) ? v : []).filter((r) => typeof r?.[0] === 'string' && Number.isFinite(r[1]))
  /** 每次现读现写：桥被重新载入时，旧的那一份可能还在送。没有、坏了是 null；一时读不了的往外抛，免得当成头一次、把这一段跳过去*/
  const missedRead = () => {
    let raw
    try { raw = readFileSync(MISSED_FILE, 'utf8') } catch (err) {
      if (err?.code === 'ENOENT') return null
      throw err
    }
    let j = null
    try { j = JSON.parse(raw) } catch (err) { missedErr('记到哪儿的文件坏了，从现在重新记', err) }
    return Number.isFinite(j?.at) ? { at: j.at, done: missedRows(j.done), open: missedRows(j.open), owed: j.owed } : null
  }
  /**
   * at（QQ 的秒）以前的都管过了；at 起管过的在 done，收到了、翻到了还没管完的在 open；owed 是欠着没补的这一段从哪次起来算（missedFrom）。
   * 有没管完的，at 就停在最早的那一条：后来的先答完了，断电也不会把它盖过去
  */
  const missedMark = (change) => {
    try {
      const j = missedRead() ?? { at: Math.floor(Date.now() / 1000), done: [], open: [] }
      change(j)
      const oldest = Date.now() / 1000 - MISSED_HOURS * 3600
      const open = j.open.filter(([, t]) => t >= oldest).slice(-MISSED_KEEP)
      const upTo = missedSettled ? Math.min(Math.max(j.at, ...j.done.map(([, t]) => t)), ...open.map(([, t]) => t)) : j.at
      const at = Math.max(j.at, upTo)
      const tmp = `${MISSED_FILE}.tmp`
      writeFileSync(tmp, JSON.stringify({ v: 1, at, done: j.done.filter(([, t]) => t >= at).slice(-MISSED_KEEP), open, ...(missedSettled ? {} : { owed: missedFrom }) }))
      renameSync(tmp, MISSED_FILE)
    } catch (err) { missedErr('没记上管到哪儿了', err) }
  }
  const missedClose = (ids, rows = undefined) => missedMark((j) => {
    j.done.push(...(rows ?? j.open.filter(([id]) => ids.includes(id))))
    j.open = j.open.filter(([id]) => !ids.includes(id))
  })
  const missedIds = (text) => [
    ...qqPlainMessages(text).map((m) => m.mid),
    ...[...String(text).matchAll(HEARD_ENVELOPE_RE)].map((m) => /\bmid="([^"]*)"/.exec(m[1])?.[1]),
  ]
  /** 她已经看过、或者正等着送给她的是哪几条：看待送的和宿主会话记录里的消息编号*/
  const missedTold = async () => {
    const texts = [...dbOpen.values(), ...[...dbSending.values()].map((s) => s.batch)].filter((b) => b.key === OWNER_ADDRESS).flatMap((b) => b.items).map((it) => it.text)
    const sc = ctx.get?.('sessionController')
    if (typeof sc?.resolveAgent === 'function') {
      const session = (await sc.resolveAgent(mainSessionId()))?.agent?.session
      if (session === undefined) throw new Error('她的会话还没起来')
      const { msgs } = handedLook(session.snapshotEvents?.() ?? [])
      for (const m of msgs.values()) if (m.address === OWNER_ADDRESS) texts.push(m.text)
    }
    return new Set(texts.flatMap(missedIds))
  }
  /** 翻一次、补一次。回一个词：off、nothing（没有落下的）、given；没翻成就抛*/
  const missedOnce = async () => {
    if (!missedOn()) return 'off'
    if (mainSessionId() === null) throw new Error('她还没有会话')
    if (groupBridge === null) { try { qqConn?.onMessage?.({}) } catch { /* 下面会说没连上*/ } }
    const bridge = groupBridge
    if (bridge === null || !handedLinked('qq')) throw new Error('QQ 还没连上')
    const res = await qqCall('get_friend_msg_history', { user_id: Number(OWNER_QQ), count: QQ_HISTORY_MAX })
    const rows = qqMessages(res).map((ev) => ({ ev, id: String(ev?.message_id ?? ''), t: Number(ev?.time), who: String(ev?.sender?.user_id ?? ev?.user_id ?? '') }))
      .filter((r) => r.id !== '' && r.t > 0).sort((a, b) => a.t - b.t)
    const { at, done, open } = missedRead() ?? { at: Infinity, done: [], open: [] }
    const known = new Set([...done.map(([id]) => id), ...missedHeard.keys(), ...missedLive, ...missedTaken])
    const left = new Set(open.map(([id]) => id))
    const oldest = Date.now() / 1000 - MISSED_HOURS * 3600
    // 桥停用过、换回过旧版的那几天，这个文件没人记，话却有别的会话答过：起来以前她在这里说过话，那之前的就不算落下的。
    // 起来以后她也可能先开了口（接着答上次没答完的、主动搭话）。本机的钟快了，那句看着就像起来以前说的，拿它来算会把漏掉的整段当成答过，所以挨着起来那几分钟的不看
    const self = String(bridge.deps?.connection?.selfId ?? '') || FISH_QQ
    const answered = Math.max(0, ...rows.filter((r) => r.who === self && r.t * 1000 < missedFrom - MISSED_CLOCK_MS).map((r) => r.t))
    let mine = rows.filter((r) => r.who === OWNER_QQ && r.t >= oldest && !known.has(r.id) && (left.has(r.id) || (r.t >= at && r.t >= answered)))
    if (mine.length > 0) {
      const told = await missedTold()
      mine = mine.filter((r) => !told.has(r.id) && !missedHeard.has(r.id) && !missedLive.has(r.id)) // 等的工夫里当场递到了的，归它自己走
    }
    if (missedStopped) return 'stopped'
    // 先记下这几条还没管完，再动手：这中间断了，下次起来照样翻得出来
    for (const r of mine) missedTaken.add(r.id)
    missedMark((j) => {
      const gone = j.open.filter(([id]) => !missedHeard.has(id) && !missedLive.has(id) && !missedTaken.has(id)) // 上次没管完的，其实给过她了，或者撤回了
      j.done.push(...gone)
      j.open = [...j.open.filter((r) => !gone.includes(r) && !missedTaken.has(r[0])), ...mine.map((r) => [r.id, r.t])]
    })
    status.missed.found = mine.length
    if (mine.length === 0) return 'nothing'

    const all = mine.flatMap((r) => {
      try {
        const inbound = onebotNormalize({ ...r.ev, message_type: 'private', user_id: Number(OWNER_QQ) })
        return inbound === null ? [] : [{ ...r, inbound }]
      } catch (err) { // onebot 认不出这一条，当场来的它也收不下：跳过它，别让后面的陪着丢了
        missedErr('有一条 onebot 认不出', err)
        return []
      }
    })
    const said = all.filter((r) => !MISSED_COMMAND_RE.test(String(r.inbound.text).trim()))
    const perMinute = Number(bridge.deps?.config?.rateLimitPerMinute ?? 30)
    const room = perMinute > 0 ? Math.min(MISSED_MAX, Math.max(1, Math.floor(perMinute * 2 / 3))) : MISSED_MAX
    const items = []
    const failed = new Set()
    for (const r of said.slice(-room)) {
      const store = { id: r.id, at: r.t * 1000, items: [], closed: false }
      try {
        await missedScope.run(store, () => bridge.processInbound(r.inbound))
      } catch (err) {
        failed.add(r.id) // 不记成管过，下次起来再试
        missedErr('有一条没补上', err)
      }
      store.closed = true
      items.push(...store.items)
      if (missedStopped) return 'stopped'
    }
    // 加起来太长的，留后面的
    let from = items.length
    for (let chars = 0; from > 0; from -= 1) {
      chars += items[from - 1].text.length
      if (chars > DEBOUNCE_CHARS_MAX && from < items.length) break
    }
    const given = items.slice(from)
    const early = Math.max(0, said.length - room) + from
    const commands = all.length - said.length
    missedRest.push(...mine.map((r) => r.id).filter((id) => !failed.has(id) && !given.some((it) => it.mid === id)))
    Object.assign(status.missed, { given: given.length, left: early + commands })
    if (given.length === 0) { missedClose(missedRest.splice(0)); return 'nothing' }
    given[0].missed = [
      ...(early > 0 ? [`更早的还有 ${early} ${rows.length >= QQ_HISTORY_MAX ? '多条' : '条'}没带上，要看用 ${QQ_HISTORY_TOOL} 翻。`] : []),
      ...(commands > 0 ? [`另有 ${commands} 条是给 QQ 插件的斜杠命令，过了时候，没有执行。`] : []),
    ].join('')
    dbPut('qq', REACH_CHAT, debounceConfig(), ...given)
    return 'given'
  }
  const missedArm = (ms) => {
    clearTimeout(missedTimer)
    if (!missedStopped) missedTimer = setTimeout(missedLook, ms)
  }
  const missedSettle = (state) => {
    missedSettled = true
    clearTimeout(missedTimer)
    status.missed.state = state
    missedMark((j) => {
      if (state !== 'off') return
      // 关着也要往前挪：不挪的话，主人这一回一句都没说就又关了，下次打开会把关着那阵的翻出来。这一秒里来的也算关着时的
      j.at = Math.max(j.at, Math.floor(Date.now() / 1000) + 1)
      const here = ([id]) => missedHeard.has(id) || missedLive.has(id)
      j.done.push(...j.open.filter((r) => !here(r)))
      j.open = j.open.filter(here)
    })
  }
  const missedLook = () => (missedJob ??= missedOnce().then((state) => { if (!missedStopped) missedSettle(state) }, (err) => {
    if (missedStopped) return
    missedTries += 1
    missedErr('没翻成主人的私聊记录', err)
    // 那头没有这个接口，或者问了几回都说不行：这一段补不了，以后的照常记。没连上、超时的等一会儿再翻
    const code = /\bretcode (-?\d+)/.exec(String(err?.message ?? err))?.[1]
    missedRefused = code === undefined ? 0 : missedRefused + 1
    if (/^(?:1?404|10002)$/.test(code) || missedRefused >= MISSED_TRIES) {
      missedSettle('unsupported')
      info(`QQ 那头翻不了主人的私聊记录（retcode ${code}），DSH 没开着的时候说的补不上`)
    } else {
      status.missed.state = 'retrying'
      missedArm(dbRetryWait(debounceConfig(), missedTries))
    }
  }).finally(() => { missedJob = null; writeStatus() }))
  /** 主人这时候正好说了一句：先补前面的，再轮到它。翻过一次没翻成的不再让它陪着等*/
  const missedFirst = () => {
    if (missedSettled || missedStopped || (missedTries > 0 && missedJob === null)) return undefined
    return Promise.race([missedLook(), new Promise((resolve) => { setTimeout(resolve, MISSED_LIVE_WAIT_MS).unref?.() })])
  }
  Object.assign(missedHook, {
    // onebot 接上了。没有记号就是头一次用：没有「上次」可比，不去翻，从现在记起
    begin: () => {
      if (!LB_OWNER_KNOWN) return
      missedReady = true
      try {
        const last = missedRead()
        if (last === null) missedSettle('first')
        else {
          if (last.owed > 0) missedFrom = last.owed
          missedMark(() => {}) // 还没补：这时候关掉，下次起来接着欠
        }
      } catch (err) { missedErr('读不出', err) }
    },
    linked: () => {
      if (!missedReady || missedSettled) return
      const wait = dbRestoreWait(debounceConfig())
      missedArm(Math.max(missedBoot + wait - Date.now(), Math.min(MISSED_LINK_MS, wait)))
    },
    // 刚递到 onebot：主人的先记下收到了。它可能还要在 onebot 手里攒一会儿，这时候断电，下次起来也翻得出来
    heard: (ev, opts) => {
      if (ev?.message_type !== 'private' || String(ev.user_id) !== OWNER_QQ || ev.message_id === undefined) return
      const id = String(ev.message_id)
      if (missedHeard.has(id) || missedLive.has(id)) return
      const at = Number(ev.time) || Math.floor(Date.now() / 1000)
      const words = Array.isArray(ev.message) ? ev.message.filter((seg) => seg?.type === 'text').map((seg) => String(seg.data?.text ?? '')).join('') : ''
      missedHeard.set(id, { at, alone: opts?.injected === true || words.trim().startsWith('/') }) // 和 onebot 分要不要合并的一样
      if (missedHeard.size > MISSED_KEEP) missedHeard.delete(missedHeard.keys().next().value)
      if (missedReady && !missedTaken.has(id)) missedMark((j) => { j.open.push([id, at]) })
    },
    // 每条私聊都经过这里：主人的走完了（攒进待送文件，或者已经交给她），连同并进它的那几条，再记成管过
    inbound: async (inbound, go) => {
      const id = String(inbound?.messageId ?? '')
      if (missedScope.getStore() !== undefined || !missedReady || inbound?.kind !== 'private' || inbound.userId !== OWNER_QQ || id === '' || missedLive.has(id)) return go()
      if (missedTaken.has(id)) return undefined // 从记录里拿过了，那头又递来一遍
      // 并进这一条的：在它前面来的、还没往下走的。要在动手之前认，走的这一阵子里又来的不是；它自己不合并的，前面那些还在攒着，也不是
      const rows = [[id, Number(inbound.time) || Math.floor(Date.now() / 1000)]]
      if (missedHeard.get(id)?.alone === false) {
        for (const [x, { at, alone }] of missedHeard) {
          if (x === id) break
          if (!alone && !missedLive.has(x)) rows.push([x, at])
        }
      }
      for (const [x] of rows) missedLive.add(x)
      if (!missedHeard.has(id)) missedMark((j) => { j.open.push(rows[0]) })
      await missedFirst()
      const out = await go() // 抛了的不算管过：下次起来再翻出来
      missedClose(rows.map(([x]) => x), rows)
      return out
    },
    // 补的那几条走到要送她的那一步：先收着，回头合成一轮。「看一眼」是当时的事，过后不算
    collect: (make) => {
      const s = missedScope.getStore()
      if (s === undefined || s.closed) return false
      s.items.push(Object.assign(make(), { at: s.at, mid: s.id, look: false, missed: '', fallback: null }))
      return true
    },
    done: (items) => {
      const ids = items.filter((it) => typeof it.missed === 'string').map((it) => it.mid)
      if (ids.length > 0) missedClose([...ids, ...missedRest.splice(0)])
    },
  })
  const missedStop = () => { missedStopped = true; clearTimeout(missedTimer) }
  if (typeof ctx.effect === 'function') ctx.effect(() => missedStop, 'local-bridge.missed')
  else ctx.on('dispose', missedStop)

