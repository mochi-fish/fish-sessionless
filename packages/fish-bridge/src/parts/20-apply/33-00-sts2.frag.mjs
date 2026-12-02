  // ---- 18. 杀戮尖塔2 ----
  // 用 MCP（Streamable HTTP）替她看局面、下动作；事件流里该她出手时送进她的会话。怎么打由她定，不给打法说明
  const sts = { ready: false, mcpSession: null, rpcId: 0, stream: null, connecting: false, playing: false, nudged: '', pendingCheck: false, checkTimer: null, phase: '', screen: '' }
  status.sts = { state: 'off', playing: false, routed: 0, blocked: 0, trimmed: 0, lastEvent: '', lastError: '' }
  const stsError = (err) => {
    status.sts.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    statusDirty = true
  }
  const stsSetPlaying = (on) => {
    if (sts.playing === on) return
    sts.playing = on
    status.sts.playing = on
    if (!on) sts.nudged = ''
    statusDirty = true
  }
  /** 房间或一局还在：最近看到的阶段在 STS_PLAY_PHASES 里，又不是收场那一屏*/
  const stsInGame = () => sts.stream !== null && STS_PLAY_PHASES.includes(sts.phase) && sts.screen !== 'GAME_OVER'
  /** 打着的时候：不主动找主人，夜里、聊完都不叫她。一局打完座位还开着，不算在打*/
  const stsBusy = () => sts.playing && stsInGame()
  const stsPost = (body, ms) => fetch(`${stsBase()}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sts.mcpSession ? { 'mcp-session-id': sts.mcpSession } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  })
  /** 一次 JSON-RPC 的回复：Streamable HTTP 可能直接回 JSON，也可能回一段 SSE*/
  const stsReply = async (res, id) => {
    const text = await res.text()
    if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) return text.trim() === '' ? null : JSON.parse(text)
    for (const raw of text.split(/\r?\n\r?\n/)) {
      const frame = parseSseFrame(raw)
      if (frame === null) continue
      try {
        const m = JSON.parse(frame.data)
        if (m?.id === id) return m
      } catch { /* 不是这一条*/ }
    }
    return null
  }
  const stsInit = async () => {
    sts.mcpSession = null
    const id = ++sts.rpcId
    const res = await stsPost({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'local-bridge', version: '1' } } }, 10_000)
    if (!res.ok) throw new Error(`MCP 握手失败（HTTP ${res.status}）`)
    sts.mcpSession = res.headers.get('mcp-session-id')
    const m = await stsReply(res, id)
    if (m?.error) throw new Error(`MCP 握手失败：${m.error.message ?? JSON.stringify(m.error)}`)
    await stsPost({ jsonrpc: '2.0', method: 'notifications/initialized' }, 5000).then((r) => r.text(), () => {})
    sts.ready = true
  }
  /** 调 Mod 的一个 MCP 工具：{ error, value }，value 是去掉预知的 JSON（解析不了就是原文）*/
  const stsCall = async (name, args = {}, ms = 30_000) => {
    for (let attempt = 0, garbled = 0; ; attempt++) {
      if (!sts.ready) await stsInit()
      const id = ++sts.rpcId
      let res
      let m
      try {
        res = await stsPost({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, ms)
        if (res.status !== 404 && res.ok) m = await stsReply(res, id)
      } catch (err) {
        const refused = /ECONNREFUSED/.test(String(err?.cause?.code ?? ''))
        if (refused || name === 'act') throw refused ? err : Object.assign(new Error(STS_GARBLED), { garbled: true })
        if (garbled++ > 0) throw err
        continue
      }
      // 游戏重开过、MCP 会话过期：重新握手再来一次
      if (res.status === 404 && attempt === 0) {
        await res.text().catch(() => {})
        sts.ready = false
        continue
      }
      if (!res.ok) throw new Error(`游戏那边回了 HTTP ${res.status}`)
      if (m?.error) throw new Error(m.error.message ?? JSON.stringify(m.error))
      const r = m?.result ?? {}
      let value = r.structuredContent
      if (value === undefined) {
        const text = (r.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('')
        try { value = JSON.parse(text) } catch { value = text }
      }
      value = withoutForesight(value)
      const seen = stsState(value)
      if (typeof seen?.screen === 'string') {
        sts.phase = String(seen?.session?.phase ?? '')
        sts.screen = seen.screen
      }
      return { error: r.isError === true, value }
    }
  }
  /** act 的返回可能把局面包在 state 里*/
  const stsState = (v) => (v?.state !== null && typeof v?.state === 'object' && 'screen' in v.state ? v.state : v)
  const stsActions = (state) => (Array.isArray(state?.available_actions) ? state.available_actions : [])
    .map((a) => (typeof a === 'string' ? a : String(a?.name ?? a?.action ?? ''))).filter((a) => a !== '')
  /** 局面在等她出手：在房间或一局里，能做的不只是喝药、取消准备这些一直都在的动作*/
  const stsWaiting = (state) => (STS_PLAY_PHASES.includes(String(state?.session?.phase ?? ''))
    // 断线弹窗盖着的时候 session 会显示成主菜单：只要能点确认，也算在等她
    || (state?.screen === 'MODAL' && stsActions(state).includes('confirm_modal')))
    // 地图上她已经投过票（local_vote 有值）：在等主人投，不是在等她
    && !(state?.screen === 'MAP' && state?.map?.local_vote != null)
    // 收场那一屏只剩回主菜单，也告诉她一声这一局结束了
    && (state?.screen === 'GAME_OVER' || stsActions(state).some((a) => !STS_IDLE_ACTIONS.has(a)))
  /** 一个出手点：只比局面本身那几块（不比外面包着的序号、时间、上一个动作的结果）；同一个只送她一次*/
  const STS_KEY_PARTS = ['session', 'screen', 'available_actions', 'combat', 'map', 'event', 'shop', 'reward', 'rest', 'chest', 'run']
  const stsKey = (v) => {
    const state = stsState(v)
    return createHash('sha1').update(JSON.stringify(STS_KEY_PARTS.map((k) => state?.[k] ?? null))).digest('hex')
  }
  /** 眼下是哪个画面：游戏那边报错是空的，连不上是 null*/
  const stsScreen = async () => {
    try {
      const r = await stsCall('get_game_state')
      return r.error ? '' : String(stsState(r.value)?.screen ?? '')
    } catch { return null }
  }
  const stsNote = (state) => STS_SCREEN_NOTE[String(state?.screen ?? '')] ?? `现在的画面是 ${state?.screen ?? '不知道什么'}`
  /** 看一眼局面，在等她就送进她的会话；她正忙就等这一轮结束*/
  const stsCheck = async () => {
    clearTimeout(sts.checkTimer)
    sts.checkTimer = null
    const main = mainSessionId()
    if (!sts.playing || main === null) return
    if (busySessions.has(main) || reaching.has(main)) {
      sts.pendingCheck = true
      return
    }
    sts.pendingCheck = false
    let state
    try {
      const r = await stsCall('get_game_state')
      if (r.error) return stsError(JSON.stringify(r.value).slice(0, 160))
      state = stsState(r.value)
    } catch (err) {
      return stsError(err)
    }
    if (!stsWaiting(state)) return
    const key = stsKey(state)
    if (key === sts.nudged) return
    sts.nudged = key
    try {
      if (await route({ channel: 'sts', chat: 'game', label: STS_LABEL, text: `（${stsNote(state)}）\n${JSON.stringify(stsCompact(state))}` })) status.sts.routed += 1
    } catch (err) {
      stsError(err)
    }
    statusDirty = true
  }
  const stsSoon = () => {
    if (sts.checkTimer === null) sts.checkTimer = setTimeout(() => { void stsCheck() }, STS_EVENT_DEBOUNCE_MS)
  }
  /** 她这一轮结束了：中间来过该她出手的事件，就看一眼*/
  const stsAfterTurn = () => {
    if (sts.pendingCheck) stsSoon()
  }
  const stsOnEvent = (type) => {
    status.sts.lastEvent = type
    statusDirty = true
    // 主人开了房、她的座位进去了：算她在玩
    if (type === 'session_started') stsSetPlaying(true)
    if (STS_TRIGGERS.has(type)) stsSoon()
  }
  /** 事件流：座位在就一直连着（每分钟看一次），断了下一分钟再连*/
  const stsListen = async () => {
    const base = stsBase()
    if (sts.stream !== null || sts.connecting || base === '') return
    sts.connecting = true
    const abort = new AbortController()
    let res
    try {
      res = await fetch(`${base}/events/stream`, { headers: { accept: 'text/event-stream' }, signal: abort.signal })
      if (!res.ok || res.body === null) throw new Error(`事件流连不上（HTTP ${res.status}）`)
    } catch {
      // 游戏没开：她不在玩了
      sts.connecting = false
      sts.ready = false
      stsSetPlaying(false)
      return
    }
    sts.connecting = false
    sts.stream = abort
    status.sts.state = 'listening'
    statusDirty = true
    // 接上时已经在房间或一局里（DSH 重启过）：接着算她在玩
    void stsCall('get_game_state').then((r) => {
      if (!r.error && STS_PLAY_PHASES.includes(String(stsState(r.value)?.session?.phase ?? ''))) {
        stsSetPlaying(true)
        stsSoon()
      }
    }, (err) => stsError(err))
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true })
        const parts = buffer.split(/\r?\n\r?\n/)
        buffer = parts.pop()
        for (const raw of parts) {
          const frame = parseSseFrame(raw)
          if (frame === null) continue
          let data = null
          try { data = JSON.parse(frame.data) } catch { /* 不是 JSON 就只看事件名*/ }
          stsOnEvent(frame.event || String(data?.type ?? data?.event ?? ''))
        }
      }
    } catch { /* 断了，下一分钟再连*/ }
    if (sts.stream === abort) sts.stream = null
    status.sts.state = 'off'
    statusDirty = true
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { sts.stream?.abort(); clearTimeout(sts.checkTimer) }, 'local-bridge.sts')
  else ctx.on('dispose', () => { sts.stream?.abort(); clearTimeout(sts.checkTimer) })
  void stsListen()

  /** 她的请求里只留最近两份完整局面：sts 的工具结果和送进来的局面，更早的换成一行；她下过的动作、说过的话不动*/
  const STS_ROUTED_RE = new RegExp(`^（${STS_LABEL} · sts:[^）]*）\\n`)
  const stsTrim = (messages) => {
    const calls = new Set()
    for (const m of messages) for (const b of Array.isArray(m?.content) ? m.content : []) if (b?.type === 'tool-call' && b.name === 'sts') calls.add(String(b.id))
    const states = []
    messages.forEach((m, i) => {
      const blocks = Array.isArray(m?.content) ? m.content : []
      if (m?.role === 'tool' && calls.has(String(m.toolCallId))) states.push(i)
      else if (m?.role === 'user' && blocks.some((b) => STS_ROUTED_RE.test(String(b?.text ?? '')))) states.push(i)
    })
    const old = states.slice(0, -STS_KEEP_STATES)
    if (old.length === 0) return messages
    const out = messages.slice()
    for (const i of old) {
      const m = out[i]
      out[i] = m.role === 'tool'
        ? { ...m, content: [{ type: 'text', text: STS_STALE }] }
        // 送进来的那条留下标签和第一句（「轮到你出牌了」这种），局面换掉
        : { ...m, content: m.content.map((b) => (STS_ROUTED_RE.test(String(b?.text ?? '')) ? { ...b, text: b.text.split('\n').slice(0, 2).join('\n') + '\n' + STS_STALE } : b)) }
    }
    status.sts.trimmed = old.length
    return out
  }

  // 游戏里没有聊天：发到 sts:… 的话告诉她往哪儿发
  channels.set('sts', {
    send: async () => { throw new Error(`游戏里没法打字，想跟${OWNER()}说就发到 ${OWNER_ADDRESS}`) },
  })
  /** 交给 act 的参数：编号的写法她不一定对，按动作换成游戏认的那个*/
  const stsActArgs = (action, src) => {
    const call = { action }
    for (const k of STS_ARG_KEYS) if (src?.[k] !== undefined && src[k] !== null) call[k] = src[k]
    const index = src?.index ?? null
    if (action === 'play_card') {
      if (call.card_index === undefined && index !== null) call.card_index = index
    } else if (call.option_index === undefined) {
      const alt = index ?? call.card_index ?? (STS_TARGETED.has(action) ? undefined : call.target_index)
      if (alt !== undefined && alt !== null) {
        call.option_index = alt
        delete call.card_index
        if (!STS_TARGETED.has(action)) delete call.target_index
      }
    }
    if (typeof src?.reason === 'string' && src.reason.trim() !== '') call.reason = src.reason.trim()
    return call
  }
  const stsTurn = (state) => state?.turn ?? state?.combat?.turn ?? null
  /**
   * 动作被拒、是因为游戏那一下在结算（动作列表暂时空了）：等能操作了再试一次。
   * 只在还是同一回合、出牌时那个索引上还是同一张牌才试；否则把被拒原样给她
*/
  const stsRetryBusy = async (call, r) => {
    const code = r.value?.error?.code
    const listed = Array.isArray(r.value?.available_actions) ? r.value.available_actions : r.value?.error?.details?.available_actions
    if (!STS_RETRYABLE.has(call.action) || code !== 'invalid_action' || !Array.isArray(listed) || listed.includes(call.action)) return r
    const now = await stsCall('get_game_state').catch(() => null)
    const before = now !== null && !now.error ? stsState(now.value) : null
    const reason = String(before?.combat?.action_readiness?.reason ?? '')
    if (before === null || before.screen !== 'COMBAT' || STS_NOT_TRANSIENT.has(reason)) return r
    const waited = await stsCall('wait_until_actionable', { timeout_seconds: 5 }, 20_000).catch(() => null)
    const after = waited !== null && !waited.error ? stsState(waited.value) : null
    if (after === null || stsTurn(after) !== stsTurn(before) || !stsActions(after).includes(call.action)) return r
    if (call.action === 'play_card') {
      const cardAt = (state) => (state?.combat?.hand ?? []).find((c, i) => (c?.i ?? i) === call.card_index)?.card_id
      if (cardAt(before) === undefined || cardAt(before) !== cardAt(after)) return r
    }
    status.sts.retried = (status.sts.retried ?? 0) + 1
    statusDirty = true
    return stsCall('act', call)
  }
  /** 下一个动作，等它落地：还在路上就等能操作、还在结算就等稳、选路就等这一票记上*/
  const stsActOnce = async (call) => {
    let r = await stsCall('act', call)
    // 上一个动作还没落地：等一下再下一次
    if (r.error && JSON.stringify(r.value).includes('action_in_flight')) {
      await pause(1000)
      r = await stsCall('act', call)
    }
    if (r.error) r = await stsRetryBusy(call, r)
    // 动作还在路上：不重发，等它能接着操作
    if (!r.error && r.value?.status === 'pending') r = await stsCall('wait_until_actionable', { timeout_seconds: 10 }, 25_000)
    // 还在结算：等它稳下来（最多 3 秒），给她落定之后的手牌和动作
    if (!r.error && STS_SETTLING.has(String(stsState(r.value)?.combat?.action_readiness?.reason ?? ''))) {
      const settled = await stsCall('wait_until_actionable', { timeout_seconds: 3 }, 15_000).catch(() => null)
      if (settled !== null && !settled.error && stsState(settled.value)?.screen !== undefined) {
        r = { error: false, value: r.value?.state !== null && typeof r.value?.state === 'object' ? { ...r.value, state: stsState(settled.value) } : settled.value }
      }
    }
    // 联机选路：这一票还没记进局面时，每半秒再看一次，最多 4 秒（地图走了也就不用等了）
    for (let i = 0; i < 8 && !r.error && call.action === 'choose_map_node'; i++) {
      const st = stsState(r.value)
      if (st?.screen !== 'MAP' || st?.map?.local_vote != null) break
      await pause(500)
      const again = await stsCall('get_game_state')
      if (again.error) break
      r = { error: false, value: r.value?.state !== null && typeof r.value?.state === 'object' ? { ...r.value, state: stsState(again.value) } : again.value }
    }
    return r
  }
  /** 一串动作按顺序做；出牌可以写 card_id，按那一刻的手牌找索引。哪一步做不了就停，带回停在哪和那时的局面*/
  const stsSteps = async (raw) => {
    const steps = Array.isArray(raw) ? raw.slice(0, STS_MAX_STEPS) : []
    if (steps.length === 0) return { ok: false, message: 'steps 是空的' }
    let state = null
    let stopped = ''
    let error
    let done = 0
    for (const [i, step] of steps.entries()) {
      const action = String(step?.action ?? '').trim()
      if (action === '' || ['look', 'data', 'leave', 'steps'].includes(action) || STS_BLOCKED.has(action)) {
        stopped = `第 ${i + 1} 步「${action || '空'}」不能放在 steps 里`
        break
      }
      const call = stsActArgs(action, step)
      if (action === 'play_card' && call.card_index === undefined && typeof step?.card_id === 'string') {
        if (state === null) {
          const g = await stsCall('get_game_state')
          if (g.error) { error = g.value; stopped = `第 ${i + 1} 步：看不了局面`; break }
          state = stsState(g.value)
        }
        const want = step.card_id.trim().toLowerCase()
        const hand = Array.isArray(state?.combat?.hand) ? state.combat.hand : []
        const card = hand.find((c) => String(c?.card_id ?? '').toLowerCase() === want && c?.playable !== false)
        if (card === undefined) { stopped = `第 ${i + 1} 步：手里没有能出的 ${step.card_id}`; break }
        call.card_index = card.i ?? hand.indexOf(card)
      }
      // 上一步之后这个动作已经不在了（窗口关了、换了画面）：不硬发
      if (state !== null && Array.isArray(state.available_actions) && !stsActions(state).includes(action)) {
        stopped = `第 ${i + 1} 步 ${action}：现在做不了（能做的：${stsActions(state).join('、') || '没有'}）`
        break
      }
      const r = await stsActOnce(call)
      if (r.error) { error = r.value; stopped = `第 ${i + 1} 步 ${action} 被拒`; break }
      done += 1
      state = stsState(r.value)
    }
    stsSetPlaying(true)
    if (state !== null) sts.nudged = stsKey(state)
    if (state === null && done === 0 && error === undefined) {
      const g = await stsCall('get_game_state').catch(() => null)
      if (g !== null && !g.error) state = stsState(g.value)
    }
    const value = { done, of: steps.length, ...(stopped !== '' ? { stopped } : {}), ...(error !== undefined ? { error } : {}), ...(state !== null ? { state: stsCompact(state) } : {}) }
    return { ok: stopped === '', message: JSON.stringify(value) }
  }

  const stsTool = {
    name: 'sts',
    description: ('杀戮尖塔2：和' + OWNER() + '联机，你控制自己那个角色。action 填 look（看局面和眼下能做的动作 available_actions；只给这一步要看的，带 full: true 才给整张地图、两边的牌组、牌堆和进阶规则）、data（查和眼下有关的卡牌、怪物、遗物）、')
      + 'leave（先不玩了：游戏里的事不再送进来，不会退出房间），或者直接填 available_actions 里的一个动作名：出牌用 card_index（手牌的 i），打谁用 target_index；其余的选择（选路、事件、奖励、商店、选牌、宝箱、药水栏位）都用 option_index。'
      + 'reason 可以写一句为什么，会记进对局记录。做完带回新的局面；索引每次都按最新的局面取。'
      + '一回合要做好几下，就用 action: steps，steps 填一串 {action, card_id 或 card_index, target_index, option_index}（比如出两张牌再 end_turn），按顺序做；出牌写 card_id 就不用管出掉一张后索引变了。哪一步做不了就停下，带回停在哪和那时的局面。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'look / data / leave，或者 available_actions 里的动作名' },
        card_index: { type: 'integer' },
        target_index: { type: 'integer' },
        option_index: { type: 'integer' },
        x: { type: 'number', description: '水晶球用' },
        y: { type: 'number', description: '水晶球用' },
        tool: { type: 'string', description: '水晶球用' },
        reason: { type: 'string', description: '一句理由，可以不写' },
        full: { type: 'boolean', description: 'look 用：要整份局面' },
        steps: {
          type: 'array',
          description: 'action 为 steps 时：按顺序做的一串动作',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' },
              card_id: { type: 'string', description: '出牌用：手牌里的 card_id' },
              card_index: { type: 'integer' },
              target_index: { type: 'integer' },
              option_index: { type: 'integer' },
              reason: { type: 'string' },
            },
            required: ['action'],
          },
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args) {
      const action = String(args?.action ?? '').trim()
      if (action === '') return { ok: false, message: 'action 是空的' }
      if (action !== 'leave') talkSpoke(STS_TALK)
      if (action === 'leave') {
        stsSetPlaying(false)
        return { ok: true, message: '好，游戏里的事先不送进来了。房间还在，回去就再 look' }
      }
      const screen = STS_BLOCKED.has(action) && STS_AFTER_RUN.has(action) ? await stsScreen() : undefined
      if (screen === null) return { ok: false, message: ('连不上游戏：' + OWNER() + '还没开房，或者你那边的游戏没在跑') }
      if (STS_BLOCKED.has(action) && screen !== 'GAME_OVER') {
        status.sts.blocked += 1
        statusDirty = true
        return { ok: false, message: `${action} 会把这一局或这个房间也带掉，这里不替你做；想停下就跟${OWNER()}说一声${STS_AFTER_RUN.has(action) ? '（一局打完、到了收场那一屏，回主菜单就可以了）' : ''}` }
      }
      const shown = (r, full = false) => ({ ok: !r.error, message: typeof r.value === 'string' ? r.value : JSON.stringify(stsCompact(r.value, full)) })
      try {
        if (action === 'look' || action === 'data') {
          const r = await stsCall(action === 'look' ? 'get_game_state' : 'get_relevant_game_data')
          stsSetPlaying(true)
          if (action === 'look' && !r.error) sts.nudged = stsKey(r.value)
          return shown(r, action === 'look' && args?.full === true)
        }
        if (action === 'steps') return await stsSteps(args?.steps)
        const r = await stsActOnce(stsActArgs(action, args))
        stsSetPlaying(true)
        if (!r.error) sts.nudged = stsKey(r.value)
        return shown(r)
      } catch (err) {
        stsError(err)
        const down = /fetch failed|ECONNREFUSED|ECONNRESET/.test(String(err?.cause?.code ?? err?.message ?? err))
        if (err?.garbled) status.sts.garbled = (status.sts.garbled ?? 0) + 1
        return { ok: false, message: down ? ('连不上游戏：' + OWNER() + '还没开房，或者你那边的游戏没在跑') : String(err?.message ?? err) }
      }
    },
  }
  const addStsTool = (agent) => {
    if (stsBase() === '') return
    try { agent.ctx.tools.register(stsTool) } catch (err) { warn(`sts 注册失败：${err?.message ?? err}`) }
  }

