  // ---- 轮次表：她的会话的 session/event 归约（和插件吃同一条事件流、同一份 audience），发布给插件交叉核对 ----
  let gateTable = AUD.newState()
  const gateHersCache = new Map()
  /** 她的会话：会话头 cwd 在她 home 里（和 P0 插件同一个判断）；会话对象上没有 cwd（只有假宿主会这样）时认 home.json 里的主会话*/
  const gateHers = (sid, session) => {
    const hit = gateHersCache.get(sid)
    if (hit !== undefined) return hit
    let cwd
    try { cwd = session?.header?.cwd ?? session?.cwd } catch { cwd = undefined }
    if (typeof cwd !== 'string' || cwd === '') return sid === mainSessionId()
    const v = inFishWorkspace({ session: { header: { cwd } } })
    if (gateHersCache.size >= GATE_HERS_MAX) gateHersCache.clear()
    gateHersCache.set(sid, v)
    return v
  }
  // 图名表只认送进来时就有的附件：QQ 来的消息里 onebot 自己写的附件记号（[图片:路径] 这种；群友手打的那种在 onFrame 里已经改成全角，
  // 认不出来），routeNow 送进她会话时按 requestId 记下；qq_history 只认那次调用桥自己下下来的图（按 callId 记）。
  // 交给门（audience 的 ctx.mediaOf）、证据账插件（gatePub.mediaOf）和第 64 条；正文里别的字样一概不认。重启以后旧消息的记号没有（往严里错）
  const routeMedia = new Map()
  const ROUTE_MEDIA_MAX = 400
  const ROUTE_MEDIA_RE = /\[(?:图片|表情包|视频|语音|文件):([^\]\n]{1,1024})\]/g
  const mediaTokensOf = (text) => [...String(text ?? '').matchAll(ROUTE_MEDIA_RE)].map((m) => m[1].trim()).filter((x) => x !== '').slice(0, 64)
  const routeMediaNote = (requestId, channel, text) => {
    if (channel !== 'qq') return
    const names = mediaTokensOf(text)
    if (names.length === 0) return
    routeMedia.set(requestId, Object.freeze(names))
    while (routeMedia.size > ROUTE_MEDIA_MAX) routeMedia.delete(routeMedia.keys().next().value)
  }
  // qq_history 每次调用时桥自己下下来的那几张图（r.paths），按 callId 记；结果正文里的字样一概不认
  const qqHistMedia = new Map()
  const qqHistMediaNote = (callId, list) => {
    const id = typeof callId === 'string' ? callId : ''
    const names = (Array.isArray(list) ? list : []).filter((p) => typeof p === 'string' && p !== '').slice(0, 64)
    if (id === '' || names.length === 0) return
    qqHistMedia.delete(id)
    qqHistMedia.set(id, Object.freeze(names))
    while (qqHistMedia.size > ROUTE_MEDIA_MAX) qqHistMedia.delete(qqHistMedia.keys().next().value)
  }
  /** audience 1.4.3 的 mediaOf(src)：src 是 { type: 'message', data } 或 { type: 'result', tool: 'qq_history', callId, … }；回附件名或路径的数组，不抛*/
  const lbMediaOf = (src) => {
    try {
      if (src?.type === 'message') {
        const id = String(src.data?.source?.rpcId ?? '')
        return id !== '' && routeMedia.has(id) ? [...routeMedia.get(id)] : []
      }
      if (src?.type === 'result' && src.tool === QQ_HISTORY_TOOL) {
        const id = String(src.callId ?? '')
        return id !== '' && qqHistMedia.has(id) ? [...qqHistMedia.get(id)] : []
      }
      return []
    } catch {
      return []
    }
  }
  // ---- dsh-fish/tools：问各个插件「这条会话给她用哪几样工具」（dsh-fish 收窄她的工具时也这样问）----
  // 派活、翻技能这几样桥缺省藏着；fish-subagent、fish-skills 装着、报了，才放出来。每次现问，不分谁先装。
  // 别的名字谁报都不放（命令行、写文件、后台任务）；放出来也只在主人和她自己的轮能用（peerGuard）
  const PEER_TOOLS = Object.freeze(['skill', 'subagent', 'send_message', 'interrupt_agent', 'list_agents'])
  const peer = { asking: false, asked: false, warned: false }
  const peerReleased = (sessionId) => {
    const got = new Set()
    if (typeof sessionId !== 'string' || sessionId === '' || typeof ctx.emit !== 'function') return got
    let open = true
    const ask = Object.freeze({
      sessionId,
      add (_from, names) { if (open && Array.isArray(names)) for (const n of names) if (PEER_TOOLS.includes(n)) got.add(n) },
    })
    peer.asking = true
    try { ctx.emit('dsh-fish/tools', ask) } catch (err) {
      if (!peer.warned) { peer.warned = true; warn(`有插件回答「给她用哪些工具」时出错，已经收到的照用：${err?.message ?? err}`) }
    } finally { open = false; peer.asking = false }
    return got
  }
  const peerGuard = (exec) => {
    const sid = String(exec.agent?.session?.id ?? '')
    if (!peerReleased(sid).has(exec.name)) return FISH_TOOL_HIDDEN_REASON
    // 这一条不看 gate.json：门只记不挡、退了一步的时候，有别人的话的轮也不放
    try { if (AUD.turnGate(AUD.turnOf(gateTable, sid), AUD.POLICY_DEFAULT).cls === 'open' && !dikeIsNonOwner(exec.agent)) return undefined } catch { gateOops() }
    return `这一轮有别人的话，或者分不清是谁的话，这个工具先不用；${OWNER()}的轮或你自己的一轮再用。`
  }
  const GATE_HIDDEN = Object.freeze([...new Set([...HIDDEN, ...MEM_FISH_HIDDEN, ...FISH_TOOL_HIDDEN])])
  const gatePub = {
    v: 1, audienceVersion: AUD.AUDIENCE_VERSION, mediaOf: lbMediaOf,
    ownerSession: GATE_OWNER_SESSION, ownerChat: GATE_OWNER_CHAT,
    heard: null, hidden: null,
    bySession: new Map(), at: Date.now(),
  }
  Object.defineProperty(gatePub, 'heard', { enumerable: true, get: () => { try { return gateHeardPub() } catch { return null } } })
  // 放出来的不算藏着：插件和桥的门就照表判，群和来客那几轮挡
  Object.defineProperty(gatePub, 'hidden', { enumerable: true, get: () => { const free = peerReleased(mainSessionId()); return free.size === 0 ? GATE_HIDDEN : GATE_HIDDEN.filter((n) => !free.has(n)) } })
  const gatePublish = (sid) => {
    const t = AUD.turnOf(gateTable, sid)
    gatePub.bySession.delete(sid)
    if (t !== null) gatePub.bySession.set(sid, t)
    while (gatePub.bySession.size > GATE_PUB_MAX) gatePub.bySession.delete(gatePub.bySession.keys().next().value)
    gatePub.at = Date.now()
  }
  const gateStart = () => {
    globalThis[GATE_SYM.bridge] = gatePub
    return () => { if (globalThis[GATE_SYM.bridge] === gatePub) delete globalThis[GATE_SYM.bridge] }
  }
  // 帮手那边的 -o 记号：她在只有主人或只有她的那一轮交代的事，回话带 -o；一个帮手轮里排着队合进来几件，每件都带 -o 才算
  let gateHelperOwn = null
  let gateHelperPrevOwn = false
  const gateHelperSid = () => { try { return helper.sessionId } catch { return null } }
  const gateHelperEvent = (type, data) => {
    if (type === 'turn/start') gateHelperOwn = null
    else if (type === 'user/message') {
      const src = data?.source ?? {}
      const rpc = String(src.rpcId ?? '')
      if (/^(?:sys-)?helper-/.test(rpc)) gateHelperOwn = gateHelperOwn !== false && /^(?:sys-)?helper-\d+-o$/.test(rpc)
      else if (src.kind === 'retry' && gateHelperOwn === null) gateHelperOwn = gateHelperPrevOwn
    } else if (type === 'turn/end') gateHelperPrevOwn = gateHelperOwn === true
  }
  /** 交给帮手的那一刻（mainTriggerRole 是 admin 的那一处）：这一轮在桥的表里是 open 就带 -o*/
  const gateOwnMark = () => {
    try {
      const sid = mainSessionId()
      if (sid === null) return ''
      return AUD.turnGate(AUD.turnOf(gateTable, sid), gateCfgNow()).cls === 'open' ? '-o' : ''
    } catch {
      gateOops()
      return ''
    }
  }
  const gateReplyMark = () => (gateHelperOwn === true ? '-o' : '')
  /** 第 46 条的便条记号跨过重启只有桥知道（local-bridge.fish-notes.json）：她主会话开轮时还有没被带着答过的便条，就当这一轮进来了一张别人的便条*/
  const gateNoteCarry = (sid, event, rctx) => {
    if (sid !== mainSessionId()) return
    const p = mainNotePending
    if (!(p.fresh || p.sent) || !(p.session === '' || p.session === sid)) return
    gateTable = AUD.turnReduce(gateTable, sid, { type: 'user/message', seq: event?.seq, data: { id: 'fish-note-gate-carry', content: [], source: { kind: 'user' } } }, rctx)
  }
  // 她派出去跑腿的那条会话：交代的话按派它的那一轮算，它交回来的结果也是（和 fish-ledger 的 herWords 一个判法，两边都算才算；为什么这样判见那边）。
  // 交代的话：她的主会话递过去的，那条会话是主会话开的，手上只剩下面这几样看的工具（fish-subagent 收窄过），进它收件箱的那一刻主会话那一轮只有主人或她自己（不看 gate.json）。
  // 交回来的结果：收的是派它的主会话，它从派出去到这一刻听到的每一句都是这样认下来的。差一样就照旧按认不清挡
  const GATE_RUNNER_TOOLS = new Set(['read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch'])
  const GATE_RELAYS = new Set(['agent-message', 'subagent-settled'])
  const GATE_HANDED_MAX = 4096
  const gateHanded = new Map() // 会话之间递的消息 id → 进收件箱那一刻算不算她自己的；头一次定了不改
  const gateRunners = new Map() // 派出去的会话 → 派它的主会话；听过一句别的就是 false，再也不算
  const gateRemember = (map, key, value) => {
    map.set(key, value)
    while (map.size > GATE_HANDED_MAX) map.delete(map.keys().next().value)
  }
  const gateBare = (v) => (typeof v === 'string' ? v.trim().replace(/^session-/, '') : '')
  const gateIsMain = (v) => FISH_CONFIG.sameSession(v, mainSessionId())
  const gateAgentOf = (sid) => { try { return ctx.get?.('agents')?.get?.(sid) ?? null } catch { return null } }
  const gateOnlyLooks = (sid) => {
    try {
      const agent = gateAgentOf(sid)
      const names = [...toolView(agent.ctx.tools, agent).visible.keys()]
      return names.length > 0 && names.every((n) => GATE_RUNNER_TOOLS.has(n))
    } catch { return false }
  }
  const gateRelayed = (m) => GATE_RELAYS.has(m?.source?.kind) && (m.source.principal ?? null) === null
  const gateFromMain = (session, m) => m.source.kind === 'agent-message' && gateIsMain(m.source.senderSessionId) && session?.header?.origin === 'subagent' && gateIsMain(session.header.parentSession)
  const gateNoteHanded = (sid, session, inserted) => {
    for (const m of Array.isArray(inserted) ? inserted : []) {
      const id = m?.id
      if (!GATE_RELAYS.has(m?.source?.kind) || typeof id !== 'string' || id === '' || gateHanded.has(id)) continue
      const from = m.source.senderSessionId
      let ok = false
      // 会话还没登记成 agent 就塞回来的，是重启以前的旧话
      if (gateRelayed(m) && gateFromMain(session, m) && gateAgentOf(sid) !== null) ok = AUD.turnGate(AUD.turnOf(gateTable, from), AUD.POLICY_DEFAULT).cls === 'open'
      else if (gateRelayed(m) && gateRunners.get(gateBare(from)) === gateBare(sid)) ok = gateAgentOf(from) === null || gateOnlyLooks(from) // 跑完的，宿主先收掉它再递结果
      gateRemember(gateHanded, id, ok)
    }
  }
  /** 认下来的就写成她自己的话，别的原样还回去 */
  const gateAsHers = (sid, session, data) => {
    if (typeof data?.id !== 'string' || gateHanded.get(data.id) !== true || !gateRelayed(data)) return data
    return gateIsMain(sid) || (gateFromMain(session, data) && gateOnlyLooks(sid)) ? { ...data, source: { kind: 'schedule' } } : data
  }
  /** 一条会话听到一句（归约以后叫）。头一句要在它新开的第一轮里：重启以后接着跑的、带着别处记录分出来的，前面听过什么不知道 */
  const gateNoteHeard = (sid, session, kind, own) => {
    if (kind === 'ignore' || kind === 'instructions') return
    const id = gateBare(sid)
    gateRemember(gateRunners, id, own && (gateRunners.get(id) ?? (AUD.turnOf(gateTable, sid)?.n === 1 && gateBare(session?.header?.parentSession))))
  }
  /** 漏了一条事件：说不准它听过什么；头一句就漏了的也算 */
  const gateMissed = (session) => {
    try { gateRemember(gateRunners, gateBare(session?.id), false) } catch { /* 怪形状的会话*/ }
  }
  const gateOnEvent = (session, given) => {
    let event = given
    const sid = String(session?.id ?? '')
    if (sid === '' || event === null || typeof event !== 'object' || typeof event.type !== 'string') return
    if (sid === gateHelperSid()) { gateHelperEvent(event.type, event.data); return }
    if (!GATE_EVENTS.has(event.type) || !gateHers(sid, session)) return
    if (event.type === GATE_INBOX) { gateNoteHanded(sid, session, event.data?.inserted); return }
    const cfg = gateCfgNow()
    const rctx = { ownerChat: GATE_OWNER_CHAT, ownerSession: GATE_OWNER_SESSION, config: cfg, mediaOf: lbMediaOf }
    let rec = null
    if (event.type === 'user/message') {
      event = { ...event, data: gateAsHers(sid, session, given.data) }
      rec = AUD.audienceOfMessage(event.data, rctx)
      if (rec.ownerMismatch) gateStat.ownerMismatch += 1
      if (rec.ownerUnverified) gateStat.ownerUnverified += 1
    }
    gateTable = AUD.turnReduce(gateTable, sid, event, rctx)
    if (rec !== null) gateNoteHeard(sid, session, rec.kind, event.data !== given.data)
    if (event.type === 'turn/start') { gateNoteCarry(sid, event, rctx); gatePeek(); peerTurn(sid) }
    gatePublish(sid)
    gateHeardCheck()
  }
  // 挂在 apply 最后（gateListen），见段首
  const gateListen = () => {
    try {
      ctx.on('session/event', (session, event) => {
        try { gateOnEvent(session, event) } catch { gateOops(); gateMissed(session) }
      })
    } catch (err) {
      warn(`第 52 条的 session/event 监听没挂上：${err?.message ?? err}`)
      gateStat.state = 'error'
    }
    // 第 48 条的 status.heardBridge 到 apply 后面才有：走到这里（apply 最后）再算一次 heard 的记号，status 一起来就是对的
    try { gateHeardCheck(); gateStat.heardHard = gateHeardNow(gateCfgNow()) } catch { gateOops() }
    // audience 1.4.0：url-public 的解析（gateUrlPre）。挂在 apply 最后：桥的 pre-execute 里最里层，前面那几个监听者的下标不动（旧测试按下标取第一个）
    try {
      ctx.on('tools/pre-execute', gateUrlPre)
    } catch (err) {
      warn(`第 52 条的 url-public 解析没挂上（网址写名字的 web_fetch 在群轮一律不放）：${err?.message ?? err}`)
    }
  }

