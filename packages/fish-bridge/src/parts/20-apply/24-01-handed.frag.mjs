  // ---- 71. 重启后接着答 ----
  // 交给她会话了、她还没答完，DSH 就关了（崩了，或者好好退出去更新插件）：宿主的会话记录里有那条，可是重启以后没有谁再叫她，要等下一个人开口才一起答。
  // 所以交进去时记一笔，那一轮好好结束就划掉；重启后还留着的，对着宿主自己的会话记录看清楚，真没答完的，算原来那个人的话，再叫她一次。
  // local-bridge.handed.json 里只有桥自己的消息编号、叫过几次、每次 im_send 发出去几段；没有正文，也没有聊天号码
  const HANDED_FILE = stateFile('local-bridge.handed.json')
  const HANDED_ID_RE = /^sys-im-(?:qq|telegram)-(\d+)-\d+-([amx])$/
  const HANDED_TRIES = 2 // 最多再叫她几次：接着答的那一轮又碰上重启才会有第二次，免得一条害她崩的话没完没了
  const HANDED_MAX = 200
  const HANDED_SENT_MAX = 50
  const HANDED_CUT_CODES = new Set(['ABORTED', 'TOOL_OUTCOME_UNKNOWN']) // 宿主在关的时候、起来以后给没做完的工具补的结果
  let handedStopped = false
  let handedTimer = null
  let handedLooked = false
  let handedRun = Promise.resolve()
  const handedSeen = new Set() // 这一轮里进了她眼前的
  const handedIn = new Set() // 这次起来以后交进去了的
  const handedBatches = new Set() // 宿主已经收下、待送文件里还没来得及划掉的那几批（第 55 条）
  const handedWas = new Map() // 接着答的这一次还不知道宿主收没收下：编号 → 那几条原来的样子
  const handedRefused = new Map() // 接着答时宿主没收下过的聊天 → 连着几次
  status.handed = { waiting: 0, recovered: 0, gaveUp: 0, lastError: '' }
  const handedErr = (what, err) => { status.handed.lastError = `${new Date().toISOString()} ${what}：${String(err?.message ?? err).slice(0, 160)}`; statusDirty = true }
  /** 每次现读现写：桥被重新载入时，旧的那一份可能还在把一句话的后几段发完*/
  const handedRead = () => {
    let j = null
    try { j = JSON.parse(readFileSync(HANDED_FILE, 'utf8')) } catch (err) { if (err?.code !== 'ENOENT') handedErr('读不出', err) }
    return {
      list: (Array.isArray(j?.list) ? j.list : []).filter((e) => HANDED_ID_RE.test(e?.id) && Number.isInteger(e.tries)), // 次数坏了的不要：数不清叫过几次
      sent: j?.sent !== null && typeof j?.sent === 'object' ? j.sent : {},
    }
  }
  const handedSave = ({ list, sent }) => {
    status.handed.waiting = list.length
    statusDirty = true
    try {
      if (list.length === 0) { rmSync(HANDED_FILE, { force: true }); return }
      const tmp = `${HANDED_FILE}.tmp`
      writeFileSync(tmp, JSON.stringify({ v: 1, list: list.slice(-HANDED_MAX), sent: Object.fromEntries(Object.entries(sent).slice(-HANDED_SENT_MAX)) }))
      renameSync(tmp, HANDED_FILE)
    } catch (err) { handedErr('没写成', err) }
  }
  const handedDrop = (gone) => {
    const j = handedRead()
    const list = j.list.filter((e) => !gone(e))
    if (list.length !== j.list.length) handedSave({ list, sent: j.sent })
    if (list.length === 0) handedIn.clear()
  }
  const handedOld = new Set(handedRead().list.map((e) => e.id)) // 上次留下的：只有这些要对着会话记录看
  status.handed.waiting = handedOld.size
  /** 这一轮是被重启打断的（崩了宿主补 interrupted，好好退出是 aborted/disposed）；主人自己按停的不算*/
  const handedCut = (r) => r?.kind === 'interrupted' || (r?.kind === 'aborted' && r.reason?.kind === 'disposed')
  Object.assign(handedHook, {
    // again：这一条是在接着答哪几条（ids），不是新来的话
    add: (requestId, again, batch) => {
      const j = handedRead()
      if (again === undefined) j.list.push({ id: requestId, tries: 0, ...(batch === undefined ? {} : { batch }) })
      else {
        // 先记上这一次再送：送到一半就崩了的也算叫过
        const mine = j.list.filter((e) => again.ids.includes(e.id))
        handedWas.set(requestId, mine.map((e) => ({ ...e })))
        for (const e of mine) Object.assign(e, { tries: e.tries + 1, via: requestId })
      }
      handedSave(j)
    },
    // 宿主没收下。新来的不用记了；接着答的她没看到，不算叫过，退回原来的样子，下次还叫
    back: (requestId) => {
      const was = handedWas.get(requestId)
      if (was === undefined) { handedDrop((e) => e.id === requestId); return }
      handedWas.delete(requestId)
      const { list, sent } = handedRead()
      handedSave({ list: list.map((e) => (e.via === requestId && was.find((x) => x.id === e.id)) || e), sent })
    },
    // 宿主攒 200 毫秒才落盘，而待送文件跟着就划掉了，这中间断电这一条就哪儿都没有了：等它写下去
    landed: async (requestId, sessionId) => {
      handedIn.add(requestId)
      handedWas.delete(requestId)
      try { await ctx.get?.('sessions')?.flush?.(ctx.get('agents').get(sessionId).session) } catch (err) { handedErr('没等到宿主落盘', err) }
    },
    // 她的一句话发出去了第几段（imDeliver 每发出一段叫一次）。exact：就停在这一段，后面的确定没发
    part: ({ callId, i, of, replierUsed, exact }) => {
      if (typeof callId !== 'string') return
      const j = handedRead()
      if (j.list.length > 0) handedSave({ list: j.list, sent: { ...j.sent, [callId]: [i + 1, of, ...(replierUsed || exact ? [replierUsed ? 1 : 0] : []), ...(exact ? [1] : [])] } })
    },
    first: () => (handedLooked || handedOld.size === 0 ? undefined : handedCheck()),
    got: (batches) => batches.some((id) => handedBatches.has(id)),
  })
  ctx.on('session/event', (session, event) => {
    const id = String(session?.id ?? '')
    if (id === '' || id !== mainSessionId()) return
    if (event?.type === 'user/message') { handedSeen.add(event.data?.source?.rpcId); return }
    if (event?.type !== 'turn/end') return
    if (!handedCut(event.data?.reason)) {
      // 主人在界面上删掉的排队消息也不用再管：没进过她眼前，也不在排着的里面了
      const box = ctx.get?.('agents')?.get?.(id)?.inbox
      const queued = new Set([...(box?.nextTurn ?? []), ...(box?.nextStep ?? [])].map((m) => m?.source?.rpcId))
      handedDrop(({ id: rpc, via = rpc }) => handedSeen.has(rpc) || handedSeen.has(via) || (box !== undefined && handedIn.has(via) && !queued.has(via)))
    }
    handedSeen.clear()
    if (handedOld.size > 0) handedArm(300) // 上次留下的一个聊天一轮，这一轮完了接着看下一个
  })
  const handedSendOf = (d) => {
    let a
    try { a = JSON.parse(d.arguments) } catch { return null } // 参数没写完整的那次没发出去过
    const chat = String(a?.chat ?? '').trim()
    const address = /^(private|group):/.test(chat) ? `qq:${chat}` : chat
    const text = stripAcpTags(LB_FEAT.bilingual ? a?.text_zh_cn : a?.text)
    // 开头的「润：」发 Telegram 时不去掉，照 imDeliver
    return { callId: d.callId, cut: true, address, text: (address.startsWith('telegram:') ? text : text.replace(REPLIER_OPT_IN_RE, '')).trim() }
  }
  /** 桥交的一条拆成抬头和正文：是谁、在哪儿都从抬头来*/
  const handedOpen = (message) => {
    const text = message?.content?.find?.((b) => b?.type === 'text')?.text ?? ''
    const [head] = text.split('\n', 1)
    const [, label, address, channel, chat] = /^（(.*) · ((qq|telegram):([^）\s]+))）$/.exec(head) ?? []
    return { message, label, address, channel, chat, text: text.slice(head.length + 1) }
  }
  /** 从宿主的会话记录里看：桥交的每条消息原文是什么、进了哪一轮；每一轮里有谁的话、她往哪儿发过什么、算不算好好做完了*/
  const handedLook = (events) => {
    const msgs = new Map()
    const turns = []
    const calls = new Map()
    const meet = (m) => {
      const id = m?.source?.rpcId
      if (!HANDED_ID_RE.test(id)) return {}
      if (!msgs.has(id)) msgs.set(id, handedOpen(m))
      return msgs.get(id)
    }
    let cur
    for (const { type, data: d } of events) {
      if (type === 'agent/inbox/spliced') for (const m of d?.inserted ?? []) meet(m)
      else if (type === 'turn/start') turns.push(cur = { from: new Set(), sends: [], resumed: false, said: false, ok: false })
      else if (cur === undefined) continue
      else if (type === 'user/message') {
        // 宿主自己的「重启后接着跑」、主人点的「继续」：做的是上一轮剩下的事
        if (d?.source?.kind === 'session-auto-resume' || d?.source?.kind === 'retry') cur.resumed = true
        const m = meet(d)
        m.turn = turns.length - 1
        cur.from.add(m.address)
        cur.said = false
      } else if (type === 'assistant/message') cur.said = d?.interrupted !== true && !(d?.message?.content ?? []).some((b) => b?.type === 'tool-call')
      else if (type === 'tool/call' && d?.name === IM_SEND) {
        const s = handedSendOf(d)
        if (s !== null) { cur.sends.push(s); calls.set(d.callId, s) }
      } else if (type === 'tool/result') {
        const s = calls.get(d?.message?.toolCallId)
        if (s !== undefined) s.cut = HANDED_CUT_CODES.has(d.error?.code)
      } else if (type === 'turn/end') {
        cur.ok = cur.said || !handedCut(d?.reason) // 最后一句都说完了、只差收尾，也算做完
        cur = undefined
      }
    }
    return { msgs, turns }
  }
  /** 断之前已经发出去的照实告诉她，免得她重说一遍；正发着的那一段两边都没有准信，也照实说*/
  const handedTold = (sends, sent, qq) => {
    const quote = (part) => {
      const s = [...part.replace(/\s+/g, ' ')]
      return `「${s.length > 60 ? `${s.slice(0, 60).join('')}…` : s.join('')}」`
    }
    // 照发的时候一样拆（imDeliver），拆出来才对得上账里的第几条。更早的 fish-telegram 不拆，是整条发的
    const split = qq ? splitForChat : (s) => channels.get('telegram')?.split?.(s) ?? [s]
    const out = []
    const left = []
    const unsure = []
    let rest = 0
    for (const s of sends) {
      const [n = 0, of, changed, exact] = Array.isArray(sent[s.callId]) ? sent[s.callId] : []
      const parts = split(s.text)
      const same = changed !== 1 && (of === undefined || of === parts.length) // 回复器换过说法的，不拿她写的那句冒充
      if (n > 0) out.push(same ? parts.slice(0, n).map(quote).join('') : `${n} 条（一共 ${of} 条，字和你写的不完全一样）`)
      if (!s.cut || n >= (of ?? parts.length)) continue
      if (exact === 1) {
        left.push(`后面的 ${of - n} 条没发出去${same ? `，从${quote(parts[n])}开始` : ''}。`)
        continue
      }
      unsure.push(same ? quote(parts[n]) : '再后面那一条')
      rest += (of ?? parts.length) - n - 1
    }
    return [
      ...(out.length > 0 ? [`断之前你已经发出去的：${out.join('')}。这些那边已经收到了，别再说一遍。${left.join('')}`] : []),
      ...(unsure.length > 0 ? [`${unsure.join('')}不知道到没到，${qq ? `先用 ${QQ_HISTORY_TOOL} 翻一下那里最近几条，再决定要不要补` : '别整条重发，拿不准就先问一句'}。${rest > 0 ? `它后面的 ${rest} 条没发出去。` : ''}`] : []),
      ...(out.length + unsure.length > 0 ? ['要是断之前就已经答完了，什么都不用发。'] : []),
    ]
  }
  /** 几点来的；不是今天的带上日子，关了几天再开的时候不会当成刚才的*/
  const handedWhen = (t) => { const d = new Date(t); return `${d.toDateString() === new Date().toDateString() ? '' : `${d.getMonth() + 1} 月 ${d.getDate()} 日 `}${hhmm(t)}` }
  /** 那边现在发不发得出去：插件没装、QQ 还没连上的时候叫她，她答了也到不了。onebot 每 30 秒问一次 QQ 在不在，连着的话总会来一帧*/
  const handedLinked = (channel) => channels.has(channel) && (channel !== 'qq' || (qqConn !== null && qqConn.connected !== false))
  /** 一个聊天里没答完的那几条，合成一轮交给她；档取最严的那一条的，和攒成一轮时一样*/
  const handedAgain = async (items, sends, sent) => {
    const at = (it) => Number(HANDED_ID_RE.exec(it.id)[1])
    const seen = items.filter((it) => it.turn !== undefined)
    const fresh = items.filter((it) => it.turn === undefined) // 排着队、还没到她眼前的：正常退出时宿主把它们清掉了，原文整个再给一次
    const { label, channel, chat } = items.at(-1)
    const qq = channel === 'qq'
    const lines = []
    if (seen.length > 0) {
      const when = [...new Set(seen.map((it) => handedWhen(at(it))))].join('、')
      lines.push(`（DSH 刚才重启了。上面 ${when} 从这里来的${seen.length > 1 ? `那 ${seen.length} 条` : '那条'}，你还没答完就断了，现在接着答；已经做成的事不用再做一遍。）`)
      lines.push(...handedTold(sends, sent, qq))
    }
    lines.push(...dbRestoredHead(fresh.map(() => ({ restored: true }))))
    const images = []
    fresh.forEach((it, i) => {
      lines.push(`第 ${i + 1} 条（${handedWhen(at(it))}）：`, it.text)
      images.push(...it.message.content.filter((b) => b?.type === 'image'))
    })
    let canSee = false
    if (images.length > 0) {
      // 连着没收下的，可能就是哪张画面已经没了：不带画面再试，免得一直送不进去
      try { canSee = (handedRefused.get(items[0].address) ?? 0) < 2 && images.length <= (await telegramStore())?.imageLimits.maxImagesPerMessage } catch { /* 查不到就只送字*/ }
      if (!canSee) lines.push('（原来带的画面没附上）')
    }
    const letters = items.map((it) => HANDED_ID_RE.exec(it.id)[2])
    const guest = !qq && /^private:/.test(chat)
    const routed = await routeNow({
      channel, chat, label, text: lines.join('\n'),
      role: letters.includes('m') ? 'member' : 'admin', others: letters.includes('x'),
      group: !qq && !guest && chat !== 'owner' ? { chat } : undefined,
      // 重启前留下的：不给「删本人这条」的权限；只有桥写的提醒时不报是谁说的，免得记成来客的原话
      telegram: guest ? { guest: fresh.length > 0 ? { speakerId: `telegram:${chat.slice('private:'.length)}` } : {} } : {},
      images: canSee ? { parts: images, noted: true } : undefined,
      again: { ids: items.map((it) => it.id), note: fresh.length === 0, media: items.map((it) => it.text).join('\n') },
    })
    if (routed) status.handed.recovered += items.length
  }
  const handedCheck = () => (handedRun = handedRun.then(async () => {
    const { list, sent } = handedRead()
    const left = list.filter((e) => handedOld.has(e.id))
    if (left.length === 0) handedOld.clear()
    if (handedStopped || left.length === 0) return
    handedArm(dbRestoreWait(debounceConfig())) // 这次没轮到的、没送成的，过一会儿再看
    const sessionId = mainSessionId()
    const agent = sessionId === null ? undefined : (await ctx.get?.('sessionController')?.resolveAgent?.(sessionId))?.agent
    if (handedStopped || typeof agent?.session?.snapshotEvents !== 'function') return
    const { msgs, turns } = handedLook(agent.session.snapshotEvents())
    handedLooked = true
    const done = new Set()
    const chats = new Map()
    for (const e of left) {
      const m = msgs.get(e.id)
      if (m === undefined) { done.add(e.id); continue } // 宿主没收下过：第 55 条的待送文件里还留着，归它补
      if (e.batch !== undefined) handedBatches.add(e.batch)
      const turn = msgs.get(e.via)?.turn ?? m.turn
      if (turn === undefined && handedIn.has(e.via)) continue // 刚叫过她，还排着
      const later = turn === undefined ? [] : turns.slice(turn + 1)
      const resumed = later.findIndex((t) => !t.resumed)
      if (turns[turn]?.ok || later.slice(0, resumed < 0 ? later.length : resumed).some((t) => t.ok)
        || later.some((t) => t.ok && (t.from.has(m.address) || t.sends.some((s) => s.address === m.address && s.callId in sent)))) { done.add(e.id); continue }
      if (groupChatOff(m.chat)) { done.add(e.id); continue } // 这个群她已经关了（第 23 条）
      if (agent.status !== 'idle') continue // 她在忙：这一轮完了再看，说不定就答了
      if (m.address === undefined || e.tries >= HANDED_TRIES) {
        done.add(e.id)
        status.handed.gaveUp += 1
        warn('重启前没答完的一条，不再接着答了。')
        continue
      }
      const queued = [m, msgs.get(e.via)].filter((x) => x !== undefined && x.turn === undefined).map((x) => x.message.id)
      const it = { ...m, id: e.id, turn, since: m.turn ?? turn, queued }
      chats.set(m.address, [...(chats.get(m.address) ?? []), it])
    }
    if (done.size > 0) handedDrop((e) => done.has(e.id))
    // 又有新话攒着的聊天先不动：让她答新的，她看得到上面那条
    const fresh = [...dbOpen.values(), ...[...dbSending.values()].map((s) => s.batch)].filter((b) => !b.restoredOnly).map((b) => b.key)
    const still = [...chats].filter(([address]) => !fresh.includes(address))
    // 崩了的话，没到她眼前的还排在宿主那里，一叫醒她就先轮到它们：都拿下来，换成下面这样一个聊天一轮
    for (const it of still.flatMap(([, items]) => items)) for (const id of it.queued) agent.inbox.remove(id)
    // 宿主没收下过的排到后面，免得一个送不进去的一直挡着别的聊天
    const refused = ([address]) => handedRefused.get(address) ?? 0
    const ready = still.filter(([, items]) => handedLinked(items[0].channel)).sort((a, b) => refused(a) - refused(b))[0]
    if (ready === undefined) return
    const [address, items] = ready
    const from = Math.min(...items.map((it) => it.since ?? turns.length)) // 从头一次交给她那一轮算起：接着答时又断过的，两回发的都要说
    try {
      await handedAgain(items, turns.slice(from).flatMap((t) => t.sends).filter((s) => s.address === address), sent)
      handedRefused.delete(address)
    } catch (err) {
      const times = refused(ready) + 1
      handedRefused.set(address, times)
      handedArm(Math.max(dbRestoreWait(debounceConfig()), dbRetryWait(debounceConfig(), times))) // 一直不收的，越等越久
      throw err
    }
  }).catch((err) => { handedErr('没接上', err); warn(`重启前没答完的没接上：${err?.message ?? err}`) }))
  const handedArm = (ms) => {
    clearTimeout(handedTimer)
    if (!handedStopped) handedTimer = setTimeout(handedCheck, ms)
  }
  if (routerOn && handedOld.size > 0) handedArm(dbRestoreWait(debounceConfig()))
  const handedStop = () => { handedStopped = true; clearTimeout(handedTimer) }
  if (typeof ctx.effect === 'function') ctx.effect(() => handedStop, 'local-bridge.handed')
  else ctx.on('dispose', handedStop)

