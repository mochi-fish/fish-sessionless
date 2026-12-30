  // ---- 50. 开机钉住她会话的模型----
  // 她那条会话这次进程里建出 agent 时（agent/created：宿主等这些监听都跑完才放排队的话、才开轮），照桥旁边 local-bridge.model-pin.json 换模型，只换一次。
  // 没有这个文件：监听里只有一次 existsSync，别的什么都不做（status 里也不多 modelPin）。
  const MODEL_PIN_FILE = stateFile('local-bridge.model-pin.json')
  const MODEL_PIN_WAIT_MS = 30_000 // 最多拦她这么久（换好了马上放）；过了先放她走、后台接着试（换成了从她下一步起作用）
  // selectModel 报错后隔多久再试：头几次隔得短，都在拦她的那 30 秒里（她的会话在 DSH 起来几秒内就可能被叫起来，那时账号的模型清单可能还没取到，
  // requireModel 报「没有这个模型」）；之后每 20 秒一次、再试 45 次，前后最多 15 分钟。每次试之前看她还是不是一开始那条，有人在桌面上换过就停
  const MODEL_PIN_RETRY_MS = [2_000, 5_000, 8_000, 10_000]
  const MODEL_PIN_BG_EVERY_MS = 20_000
  const MODEL_PIN_BG_TRIES = 45
  const MODEL_PIN_BG_UNTIL_MS = 15 * 60_000
  const MODEL_PIN_MAX_BYTES = 4096
  const modelPinText = (v, max) => (typeof v === 'string' && v.trim() !== '' && v.trim().length <= max ? v.trim() : null)
  /** 文件里的一条选择 { provider, model, reasoningEffort? }：对的回干净的那份，不对回 null*/
  const modelPinParseSel = (o) => {
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return null
    const provider = modelPinText(o.provider, 120)
    const model = modelPinText(o.model, 120)
    if (provider === null || model === null) return null
    if (o.reasoningEffort === undefined) return { provider, model }
    const reasoningEffort = modelPinText(o.reasoningEffort, 40)
    return reasoningEffort === null ? null : { provider, model, reasoningEffort }
  }
  /** 读 pin 文件：没有回 null；坏了回 { bad }；好的回 { raw, want, from, done }（from：上一次试的时候她在哪一条，没有是 undefined）*/
  const modelPinRead = () => {
    let text
    try {
      if (!LB_FEAT.modelPin || !existsSync(MODEL_PIN_FILE)) return null // 第 54 条：关着时第 50 条一次都不换
      if (statSync(MODEL_PIN_FILE).size > MODEL_PIN_MAX_BYTES) return { bad: '文件太大' }
      text = readFileSync(MODEL_PIN_FILE, 'utf8')
    } catch (err) { return { bad: `读不了：${String(err?.message ?? err).slice(0, 80)}` } }
    let raw
    try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) } catch { return { bad: '不是 JSON' } }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { bad: '不是一个对象' }
    if (modelPinText(raw.provider, 120) === null || modelPinText(raw.model, 120) === null) return { bad: '缺 provider 或 model' }
    const want = modelPinParseSel({ provider: raw.provider, model: raw.model, reasoningEffort: raw.reasoningEffort })
    if (want === null) return { bad: 'reasoningEffort 不对' }
    let from
    if (raw.from !== undefined) {
      from = modelPinParseSel(raw.from)
      if (from === null) return { bad: 'from 不对' }
    }
    return { raw, want, from, done: Boolean(raw.done) }
  }
  const modelPinLabel = (s) => (s !== null && typeof s === 'object' && typeof s.provider === 'string' && typeof s.model === 'string'
    ? `${s.provider}/${s.model}${s.reasoningEffort === undefined ? '' : ` · ${s.reasoningEffort}`}`
    : null)
  /** 她这会儿是不是已经是这一条：provider、model 相同；文件写了 reasoningEffort 时它也相同*/
  const modelPinSame = (cur, want) => cur?.provider === want.provider && cur?.model === want.model
    && (want.reasoningEffort === undefined || String(cur?.reasoningEffort ?? '') === want.reasoningEffort)
  /** 两条选择一模一样（推理强度也算；两边都没有也算一样）*/
  const modelPinExact = (a, b) => ((a ?? null) === null || (b ?? null) === null
    ? (a ?? null) === (b ?? null)
    : a.provider === b.provider && a.model === b.model && String(a.reasoningEffort ?? '') === String(b.reasoningEffort ?? ''))
  const modelPinSel = (s) => ({ provider: String(s.provider), model: String(s.model), ...(s.reasoningEffort === undefined ? {} : { reasoningEffort: String(s.reasoningEffort) }) })
  /** 写 pin 文件（写到旁边再改名）*/
  const modelPinWrite = (obj) => {
    const tmp = `${MODEL_PIN_FILE}.tmp`
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n')
    renameSync(tmp, MODEL_PIN_FILE)
  }
  let modelPinRun = null // 正在跑的那一次（连放她走以后后台接着试的）：她的 agent 再建一次不重进，只换成新的 agent
  let modelPinGone = false // 桥被卸掉（重新加载）以后：后台那次不再试、不再写 status
  /**
   * 换一次（拦她、放她都在这里定：run.release 一叫，监听就回来、宿主放行）。
   * 换成了（或本来就是、或已经被人换成别的）就把文件改写成带 done 的，连同这一次是怎么换的（via、有没有先放她走、之前的进程试过没有），
   * 上线脚本拿它判「是不是在她第一步之前换的」。只换这一次，之后主人在桌面上再换不会被扳回去。
*/
  const modelPinOnce = async (run, via) => {
    const read = modelPinRead()
    if (read === null) return
    const id = String(run.agent?.session?.id ?? '')
    const now = () => new Date().toISOString()
    // 每次新建一份（上一次的 defaultRestored、saveError、attempts 不带过来）
    const s = (status.modelPin = { at: now(), via, session: id })
    const put = () => { if (!modelPinGone) writeStatus() }
    if (read.bad !== undefined) {
      Object.assign(s, { state: 'bad', lastError: read.bad })
      put()
      return
    }
    s.want = modelPinLabel(read.want)
    if (read.done) {
      Object.assign(s, { state: 'done-earlier', doneAt: typeof read.raw.doneAt === 'string' ? read.raw.doneAt : null, how: typeof read.raw.how === 'string' ? read.raw.how : null })
      put()
      return
    }
    const current = () => { try { return run.agent?.model?.current?.() } catch { return undefined } }
    let raw = read.raw
    // 记进文件的「这一次是怎么换的」：via、放她走得比换得早（released）、之前的进程已经试过（earlierTry：文件里早有 from）
    const record = { via, released: false, earlierTry: read.from !== undefined, bridgeStartedAt: status.startedAt }
    const finish = (state, how, extra = {}) => {
      const slow = s.slowAt === undefined ? {} : { slowAt: s.slowAt }
      try { modelPinWrite({ ...raw, done: true, doneAt: now(), how, ...record, ...slow, ...extra }) } catch (err) { s.saveError = String(err?.message ?? err).slice(0, 120) }
      Object.assign(s, { state, how, doneAt: now(), ...record, ...slow, ...extra })
      note({ session: id, modelPin: state })
      put()
    }
    const cur0 = current()
    s.from = modelPinLabel(cur0)
    s.earlierTry = record.earlierTry
    if (read.from !== undefined && !modelPinExact(cur0, read.from)) {
      // 之前的进程试过、没换成；这期间她已经不在那一条上了（主人在桌面上换过）：是这一条就记 already，不是就记 superseded，都不再换
      if (cur0 !== undefined && cur0 !== null && modelPinSame(cur0, read.want)) finish('already', 'already', { now: modelPinLabel(cur0) })
      else finish('superseded', 'superseded', { now: modelPinLabel(cur0) })
      return
    }
    if (cur0 !== undefined && cur0 !== null && modelPinSame(cur0, read.want)) {
      finish('already', 'already', { now: modelPinLabel(cur0) })
      return
    }
    const sc = ctx.get?.('sessionController')
    if (typeof sc?.selectModel !== 'function') {
      Object.assign(s, { state: 'failed', lastError: `${now()} 宿主没有 sessionController.selectModel` })
      put()
      return
    }
    if (read.from === undefined && cur0 !== undefined && cur0 !== null) {
      // 头一次试：先把她这会儿那条写进文件（from）。以后再试，只在她还是这一条时才换；主人在桌面上换过就不扳
      const from = modelPinSel(cur0)
      try { modelPinWrite({ ...raw, from }); raw = { ...raw, from } } catch (err) { s.saveError = `from 没写进文件：${String(err?.message ?? err).slice(0, 100)}` }
    }
    // 照第 12 条 pickHelperModel：selectModel 会顺手把 DSH 的全局默认也改掉。每次调之前现记下默认，换成了就存回去（宿主按提交的先后存，存回去的那次在后）；
    // 没换成的那次 selectModel 没走到存默认，不用存回（后台试的那 15 分钟里主人在桌面上改的默认，也不会被这里盖掉）
    const defaults = ctx.get?.('agentDefaultModel')
    const t0 = Date.now()
    let switched = false
    s.state = 'pinning'
    put()
    const cap = setTimeout(() => {
      if (switched || s.state !== 'pinning') return
      record.released = true
      Object.assign(s, { state: 'slow', released: true, slowAt: now() })
      put()
      run.release()
    }, MODEL_PIN_WAIT_MS)
    cap?.unref?.()
    try {
      for (let attempt = 1; ; attempt += 1) {
        if (modelPinGone) return
        if (attempt > 1) {
          const cur = current()
          if (cur !== undefined && cur !== null && modelPinSame(cur, read.want)) { finish('already', 'already', { now: modelPinLabel(cur), attempts: attempt - 1 }); return }
          if (!modelPinExact(cur, cur0)) { finish('superseded', 'superseded', { now: modelPinLabel(cur), attempts: attempt - 1 }); return }
        }
        s.attempts = attempt
        let before
        try { before = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : undefined } catch { before = undefined }
        let ok = false
        try {
          await sc.selectModel({ sessionId: id, ...read.want })
          ok = true
        } catch (err) {
          s.lastError = `${now()} 第 ${attempt} 次：${String(err?.message ?? err).slice(0, 160)}`
        }
        if (ok) {
          switched = true
          let defaultRestored = null
          let defaultError
          if (before !== undefined && typeof defaults?.saveSelection === 'function') {
            try {
              await defaults.saveSelection(before)
              defaultRestored = modelPinLabel(before)
            } catch (err) {
              defaultRestored = false
              defaultError = String(err?.message ?? err).slice(0, 120)
            }
          }
          finish('done', 'selected', { now: modelPinLabel(current()), attempts: attempt, defaultRestored, ...(defaultError === undefined ? {} : { defaultError }) })
          return
        }
        if (attempt >= MODEL_PIN_RETRY_MS.length + 1 + MODEL_PIN_BG_TRIES || Date.now() - t0 >= MODEL_PIN_BG_UNTIL_MS) {
          Object.assign(s, { state: 'failed', failedAt: now() })
          put()
          return
        }
        put()
        await new Promise((r) => setTimeout(r, attempt <= MODEL_PIN_RETRY_MS.length ? MODEL_PIN_RETRY_MS[attempt - 1] : MODEL_PIN_BG_EVERY_MS))
      }
    } finally {
      clearTimeout(cap)
    }
  }
  const modelPinApply = (agent, via) => {
    if (modelPinRun !== null) { modelPinRun.agent = agent; return modelPinRun.hold }
    let release
    const run = { agent, hold: new Promise((r) => { release = r }), release: () => release() }
    modelPinRun = run
    void modelPinOnce(run, via).catch(() => {}).finally(() => { run.release(); if (modelPinRun === run) modelPinRun = null })
    return run.hold
  }
  ctx.on('agent/created', ({ agent } = {}) => {
    try {
      if (!LB_FEAT.modelPin || !existsSync(MODEL_PIN_FILE) || !isMainAgent(agent)) return undefined
      // 回 undefined（不是别的值）：cordis 的 serial 遇到别的值就不再往下叫后面的监听
      return modelPinApply(agent, 'created').then(() => undefined, () => undefined)
    } catch { return undefined }
  })
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { modelPinGone = true }, 'local-bridge.model-pin')
  else ctx.on('dispose', () => { modelPinGone = true })
  // 桥起来时文件已经在：先记进 status（体检看得出桥读到了）；她的 agent 已经在（桥被重新加载）就当场换，从她下一步起作用（via live）
  try {
    const read = modelPinRead()
    if (read !== null) {
      status.modelPin = read.bad !== undefined
        ? { state: 'bad', lastError: read.bad }
        : read.done
          ? { state: 'done-earlier', want: modelPinLabel(read.want), doneAt: typeof read.raw.doneAt === 'string' ? read.raw.doneAt : null, how: typeof read.raw.how === 'string' ? read.raw.how : null }
          : { state: 'waiting', want: modelPinLabel(read.want) }
      if (status.modelPin.state === 'waiting') {
        const mainId = mainSessionId()
        let live
        try { live = mainId === null ? undefined : ctx.get?.('agents')?.get?.(mainId) } catch { live = undefined }
        if (live !== undefined && live !== null) void modelPinApply(live, 'live')
      }
      writeStatus()
    }
  } catch (err) {
    status.modelPin = { state: 'failed', lastError: `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}` }
  }

  // 她常在的地方：onebot 映射表里出现过的聊天
  const placesOf = () => { // 第 54 条：叫法变了要重算
    let qq = []
    try {
      qq = Object.keys(JSON.parse(readFileSync(ONEBOT_CHAT_MAP, 'utf8')))
        .filter((k) => /^(private|group):\d+$/.test(k))
        .map((k) => `${qqChatLabel(k).replace(lbDynRe(() => String.raw`^QQ 私聊 · (?:他|(?:${OWNER_ALT()}))$`, ""), (OWNER() + '的私聊'))} qq:${k}`)
    } catch { /* 没有映射表就只列我的世界*/ }
    const withMc = existsSync(MC_DIR) ? [...qq, '我的世界的公屏 mc:chat（进了游戏才发得出去）'] : qq
    return vrcWanted() ? [...withMc, 'VRChat 的头顶聊天框 vrc:chatbox（在 VRChat 里才发得出去，在场的人都看得到）'] : withMc // 第 33 条
  }
  let places = placesOf()
  lbOnRelabel(() => { places = placesOf() })

  // 渠道适配器：channel → { send(chat, text) }
  const channels = new Map()

  // 送进她对话的每条消息是谁引起的：requestId → 'admin'（主人）| 'member'（群友、游戏里的人、群里的近况）。
  // 她对话里一条 user/message 的 source.rpcId 就是这个 requestId；不在表里的（主人在桌面上打的字、dsh-fish 叫醒她）算主人的。
  const triggerRoles = new Map()
  const telegramOwnerPosts = new Map()
  let telegramTurnPost
  // 这一轮里进来的话都是谁说的（turn/start 清空）：有一句是群友的，这一轮就不算主人的
  const mainTurnRoles = new Set()
  let mainOtherLines = false // 主人在群里叫她时带着群里别人的话（turn/start 清掉）：第 30 条不发说说
  let vrcReadOthers = false // 第 33 条：这一轮用 qq_history 读过聊天记录（turn/start 清掉）：不借主人的号在 VRChat 里说话、动身体
  let mainTurnSnap = null // 第 40 条：上一轮结束时的会话 id、mainTurnRoles、foreignRead、mainOtherLines（rc.2「失败后继续」那一轮恢复；重启后是 null）
  let mainRetryBlind = false // 第 41 条：这一轮是没有存档的 retry，按别人的轮算只是因为分不清（turn/start 清掉；真有别人的话进来也清掉）
  // 第 42 条：没有存档的 retry 那一轮里主人的话进来了（mainRetryBlind 已经清掉）：门照「既有别人也有主人」，拒绝的话照实说分不清、等下一轮
  let mainRetryOwner = false
  // 第 46 条：这一轮读到了 dsh-fish 递来的、不是它自己写的交接句的便条（B 站的 @、回复……）：按别人的话算，拒绝的话照实说是便条（turn/start 清掉，存进 mainTurnSnap）
  let mainNoteOthers = false
  // 还没被模型「带着答过一次」的便条：fresh 落进来了、还没有一步的请求带上它；sent 有一步带上了（主会话 step/start 之后）、模型还没答完这一步。
  // 主会话一轮里的 assistant/message 到了才清 sent（请求失败只有 assistant/attempt，不清；流到一半被取消的带 interrupted，也不清）。turn/start 时 fresh 或 sent 还在，这一轮就按别人的话算（不清）。
  // session 是便条落进的那条会话（主会话换了不算；空的是不知道，照样算）。存在 FISH_NOTE_STATE，重启、换桥以后读回来；读不出来按没有算
  const mainNotePending = { session: '', fresh: false, sent: false }
  try {
    const saved = JSON.parse(readFileSync(FISH_NOTE_STATE, 'utf8'))
    if (saved?.fresh === true || saved?.sent === true) {
      Object.assign(mainNotePending, { session: typeof saved.session === 'string' ? saved.session : '', fresh: saved.fresh === true, sent: saved.sent === true })
      status.fishNotes.pending = true
      status.fishNotes.restored += 1
      statusDirty = true
    }
  } catch { /* 没有存档、读不出来：按没有算*/ }
  let mainTurnOpen = false // 主会话 turn/start 到 turn/end 之间
  let mainTurnStartAt = 0 // 第 51 条：主会话这一轮开始的时刻（turn/start 记）
  /** 第 51 条：before 以前桥记下的、她最后一次有动静的时刻：主会话上一轮结束（routerState.lastTurnAt）、桥送进她会话的最后一条话（routerState.lastInbound，私聊群里、哪个渠道都算）。都没有回 null*/
  const herActivityBefore = (before) => {
    const xs = [routerState.lastTurnAt, ...Object.values(routerState.lastInbound ?? {})].map(Number).filter((t) => Number.isFinite(t) && t > 0 && t < before)
    return xs.length > 0 ? Math.max(...xs) : null
  }
  const retryAsk = () => (mainRetryOwner && !mainRetryBlind ? RETRY_BLIND_NEXT : RETRY_BLIND_ASK)
  // 第 43 条：QQ 空间和第 33 条用的结尾（她自己的一轮也能做）
  const retryAskOwn = () => (mainRetryOwner && !mainRetryBlind ? RETRY_BLIND_OWN_NEXT : RETRY_BLIND_OWN_ASK)
  let lastFishWakeAt = 0 // 第 27 条：dsh-fish 上次叫她（定时或主动）
  const fishWakeRecent = (now) => now - lastFishWakeAt < FISH_WAKE_GAP_MS
  // 第 27 条：别的插件问她忙不忙的通用事件，dsh-fish 投递前会问
  // 第 33 条：在 VRChat 里（开着或接着）算忙。function 声明：前面那些定时的检查也用它；关着时 status 里没有 vrc，一直是 false
  function vrcBusy () { return status.vrc?.state === 'starting' || status.vrc?.state === 'online' }
  ctx.on('dsh-fish/busy', (sessionId) => {
    if (sessionId !== mainSessionId()) return undefined
    return busySessions.has(sessionId) || reaching.has(sessionId) || stsBusy() || vrcBusy() || status.mc?.state === 'online' ? true : undefined
  })
  // ---- 69. 她在 wait_agent 里等插话时，别处的消息排上了队就叫醒她 ----
  // 第 64 条：她正忙着时，别的对象的话不插进这一轮、排到下一轮。宿主的 wait_agent 只在「下一步」有输入（插话）时醒，排到下一轮的叫不醒它。
  // 这里包住她主会话里的 wait_agent：换上桥能掐断的信号（宿主 tools/execute 钩子允许换 exec.signal，会和原来的合在一起），
  // 这一轮里有别处的消息排上了队就掐断，回她一句；排着的时候再调，直接回同一句、不等。别的工具、别的会话原样放过去。
  const WAIT_WAKE_TEXT = '这次等待提前结束了：别处来了新消息。它不插进这一轮，排在这一轮后面，这一轮结束以后马上就进来；在这一轮里接着等也等不到它。这边要说的说完，就结束这一轮吧。'
  const WAIT_WAKE_REFUSE = '现在不用等：别处有新消息排在这一轮后面，这一轮结束以后马上就进来；在这一轮里等也等不到它。这边要说的说完，就结束这一轮吧。'
  status.waitWake = { waits: 0, woke: 0, refused: 0, queued: 0, swapFailed: 0, lastAt: '' }
  const waitWake = { queued: 0, live: new Set() }
  const waitWakeResult = (text) => ({ isError: true, error: { message: text }, content: [{ type: 'text', text }] })
  /** routeNow 把别处的一条排进了她正忙着的那一轮后面（送成了才调）：记一笔，她要是正在 wait_agent 里等，掐断 */
  const waitWakeQueued = (sessionId) => {
    if (sessionId === null || sessionId !== mainSessionId()) return
    waitWake.queued += 1
    status.waitWake.queued += 1
    statusDirty = true
    for (const ac of waitWake.live) {
      try { ac.abort(new Error(WAIT_WAKE_TEXT)) } catch { /* 已经结束了 */ }
    }
  }
  ctx.on('session/event', (session, event) => {
    if (String(session?.id ?? '') !== mainSessionId()) return
    // 排着的那几条在下一轮开头送进来；轮和轮之间来的不算（她不忙，routeNow 不走排队这条）
    if (event?.type === 'turn/start' || event?.type === 'turn/end') waitWake.queued = 0
  })
  ctx.on('tools/execute', async (exec, next) => {
    const sid = mainSessionId()
    if (exec?.name !== 'wait_agent' || sid === null || String(exec?.agent?.session?.id ?? '') !== sid) return next()
    status.waitWake.waits += 1
    statusDirty = true
    if (waitWake.queued > 0) {
      status.waitWake.refused += 1
      status.waitWake.lastAt = new Date().toISOString()
      writeStatus()
      return waitWakeResult(WAIT_WAKE_REFUSE)
    }
    const ac = new AbortController()
    const orig = exec.signal
    try {
      exec.signal = orig instanceof AbortSignal && typeof AbortSignal.any === 'function' ? AbortSignal.any([orig, ac.signal]) : ac.signal
    } catch { /* 下面核对 */ }
    if (exec.signal === orig) {
      // 宿主哪天不让换信号：照原样等（和没有这一条一样），记一笔
      status.waitWake.swapFailed += 1
      return next()
    }
    waitWake.live.add(ac)
    try {
      let result
      try {
        result = await next()
      } catch (err) {
        if (!ac.signal.aborted) throw err // 不是桥掐断的：原样往外抛
      }
      if (!ac.signal.aborted) return result
      status.waitWake.woke += 1
      status.waitWake.lastAt = new Date().toISOString()
      writeStatus()
      return waitWakeResult(WAIT_WAKE_TEXT)
    } finally {
      waitWake.live.delete(ac)
      try { exec.signal = orig } catch { /* 宿主自己会换回去 */ }
    }
  })

  let mainTriggerRole = 'admin'
  let routeSeq = 0

  // 第 35 条：放行、不发了的结果附在下一条送进她会话的消息后面；夜里数说过话时减掉没发出去的（教学模式那段里换成真的）
  let teachHook = { take: () => [], back: () => {}, adjust: () => new Map() }
  // 第 71 条：交给她了、还没答完的记一笔，重启后接着答（24-01 换成真的）
  const handedHook = { add: () => {}, back: () => {}, landed: () => Promise.resolve(), part: () => {}, first: () => {}, got: () => false }
  // 第 72 条：没开着的时候主人私聊里说的，起来以后从记录里补上（24-02 换成真的）
  const missedHook = { begin: () => {}, linked: () => {}, heard: () => {}, inbound: (_inbound, go) => go(), collect: () => false, done: () => {} }
  /** 宿主的附件仓。没有，或者当前模型看不了图，返回 null*/
  const telegramStore = async () => {
    const store = ctx.get('attachments')
    const current = ctx.get('agents')?.get(mainSessionId())?.model?.current?.()
    const model = current && await ctx.get('llm').resolveModelInfo(current.provider, current.model)
    return store && (!model?.inputModalities || model.inputModalities.includes('image')) ? store : null
  }
  /** Telegram 的画面存成宿主附件，返回按原顺序存成的那几张（从头数，存不下就停）*/
  const telegramImages = async (images) => {
    const parts = []
    try {
      const store = await telegramStore()
      if (store === null) return parts
      let left = store.imageLimits.maxMessageImageBytes
      for (const { data, mediaType, name } of images.slice(0, store.imageLimits.maxImagesPerMessage)) {
        if (data.length > left) break
        const attachment = await store.saveImage({ data, mediaType, name })
        parts.push({ type: 'image', attachment, encodedBytes: data.length })
        left -= data.length
      }
    } catch { warn('Telegram 图片未能保存为宿主附件') }
    return parts
  }
  const telegramLabel = (group, id) => (group ? 'Telegram 群聊' : 'Telegram 私聊 · ' + OWNER()) + (id ? ' · 这条编号 ' + id : '')
  /** 把一条 IM 消息交给她：成功返回 true；false 时调用方走原来的路，消息不丢*/
  const routeNow = async ({ channel, chat, label, text, role: roleAsked = 'member', him: himAsked, others = false, look = false, quotes = undefined, debounced = undefined, inbox = false, picture, group, telegram, images, batch, again }) => {
    // Telegram 私聊由独立配对确认身份，不依赖 QQ 号。
    const known = LB_OWNER_KNOWN || (channel === 'telegram' && chat === 'owner')
    const role = known ? roleAsked : 'member'
    const him = known ? (himAsked === undefined ? roleAsked === 'admin' : himAsked) : false
    const sc = ctx.get?.('sessionController')
    const sessionId = mainSessionId()
    if (typeof sc?.prompt !== 'function' || sessionId === null) return false
    const canSteer = dikeCanSteer(sessionId, { channel, chat, role, others, inbox })
    const chatScope = `${channel}:${chat}`
    let mode = !inbox && channel !== 'sts' && busySessions.has(sessionId) && canSteer ? 'steer' : 'queue'
    // 同一聊天有旧消息在等下一轮时，steer 会让后来的一句先被读到。
    if (mode === 'steer' && channel === 'qq') {
      const queued = ctx.get?.('agents')?.get(sessionId)?.inbox?.nextTurn
      if (queued?.some((m) => AUD.audienceOfMessage(m, { ownerChat: GATE_OWNER_CHAT }).address === chatScope)) mode = 'queue'
    }
    const wakeWait = mode === 'queue' && !inbox && channel !== 'sts' && busySessions.has(sessionId) // 第 69 条：她忙着、这条排到了下一轮
    const requestId = `sys-im-${channel}-${Date.now()}-${++routeSeq}-${role !== 'admin' ? 'm' : others ? 'x' : 'a'}`
    triggerRoles.set(requestId, role === 'admin' ? 'admin' : 'member')
    if (look) watchHook.ask(requestId)
    if (channel === 'telegram' && group && telegram?.pairedSender) {
      telegramOwnerPosts.set(requestId, { address: 'telegram:' + chat, id: telegram.id })
    }
    if (triggerRoles.size > 200) {
      const oldest = triggerRoles.keys().next().value
      triggerRoles.delete(oldest)
      telegramOwnerPosts.delete(oldest)
    }
    // again（第 71 条）：重启后接着答原来那几条，没有人新开口，不夹别的
    const teachNotes = inbox || again ? [] : teachHook.take(chatScope, { role, others })
    const p4Card = again ? '' : cardsP4NoteFor({ channel, chat, text, role, others, inbox })
    const offerBlock = again ? '' : offerMaybePick({ channel, chat, text, role, others, inbox })
    const handed = !inbox && (channel === 'qq' || channel === 'telegram')
    const extraBlocks = [...teachNotes, ...(p4Card !== '' ? [p4Card] : []), ...(offerBlock !== '' ? [offerBlock] : [])]
    let ledgerIn = null
    try {
      const quote = telegram?.quote ? telegram.quote + '\n〔这次来信〕\n' : ''
      const routedText = `（${label} · ${channel}:${chat}）\n${quote}${shortMedia(text)}${extraBlocks.length === 0 ? '' : `\n\n${extraBlocks.join('\n')}`}`
      const content = [{ type: 'text', text: routedText }]
      if (channel === 'telegram' && (images || picture || telegram?.picture)) {
        // images：第 55 条攒下时已经存好的；noted 是正文里逐条标过图号了
        const given = [picture, telegram?.picture].filter(Boolean)
        const got = images ?? { parts: await telegramImages(given), wanted: given.length, quoted: !!telegram?.picture }
        content.push(...got.parts)
        const count = got.parts.length
        if (got.noted) { /* 每条后面标过了*/ }
        else if (count !== got.wanted) content[0].text += count ? '（仅附这次发送的画面）' : '（宿主未能附上画面）'
        else if (count > 1) content[0].text += '（图一是这次发送的，图二是引用的）'
        else if (got.quoted) content[0].text += '（画面来自引用）'
      }

      routeMediaNote(requestId, channel, again?.media ?? content[0].text)
      try { ledgerIn = ledgerRouteIn({ requestId, channel, chat, role, others, look, sessionId, mode, text: content[0].text, content, teachLines: teachNotes.length, carries: debounced }) } catch { /* 第 49 条：记不上只计数*/ }
      const visitor = group ?? telegram?.guest
      if (channel === 'telegram') ctx.emit?.('dsh-fish/source', visitor
        ? { rpcId: requestId, scene: group ? 'group' : 'private', guest: true, speakerId: visitor.speakerId, speakerName: visitor.speakerName }
        : { rpcId: requestId, scene: 'private', ...(him ? { owner: true } : { guest: true }), ...(him && again?.note ? { machine: true } : {}) }) // machine：这一句是桥写的提醒，不记成他说的

      if (handed) handedHook.add(requestId, again, batch)
      await sc.prompt(
        { requestId, sessionId, mode, content },
        AbortSignal.timeout(60_000),
      )
      if (handed) await handedHook.landed(requestId, sessionId)
    } catch (err) {
      if (handed) handedHook.back(requestId)
      teachHook.back(teachNotes, chatScope)
      try { ledgerRouteOut(ledgerIn, 'failed', err) } catch { /* 第 49 条：记不上只计数*/ }
      throw err
    }
    try { ledgerRouteOut(ledgerIn, 'routed') } catch { /* 第 49 条：记不上只计数*/ }
    if (again) return true // 下面这些「刚有人来话」的账，第一次交给她的时候记过了
    try { factRealtimeInbound({ channel, chat, label, text, role, him, others, quotes, debounced, telegram }) } catch { /* ignore*/ }
    if (wakeWait) waitWakeQueued(sessionId) // 第 69 条：她要是正在 wait_agent 里等插话，叫醒她
    // 第 72 条：整轮都是补上来的，主人是发的那会儿来过，不当成他现在就在
    const old = debounced?.length > 0 && debounced.every((d) => typeof d.missed === 'string') ? debounced.at(-1).at : undefined
    routerState.lastInbound[`${channel}:${chat}`] = old === undefined ? Date.now() : Math.max(old, routerState.lastInbound[`${channel}:${chat}`] ?? 0)
    if (him) markSeen(`${channel}:${chat}`, old)
    if (debounced === undefined) markHeard({ requestId, channel, chat, label, text, quotes, sessionId, ledgerIn }) // 第 48 条：只认 -a，不等它（ledgerIn：第 49 条记的那一行，op/heard-write 连上它）
    // 第 55 条：攒成一轮的，主人的话一条一条数：每条按它单独送时的记号（own），ledgerIn 换成这一条攒下时记的那一行（还没记上就用整批这一行）
    else if (him) for (const d of debounced) markHeard({ requestId, channel, chat, label, text: d.text, quotes: d.quotes ?? undefined, sessionId, ledgerIn: typeof d.ledger === 'string' ? { id: d.ledger, rpcId: ledgerIn?.rpcId ?? null } : ledgerIn, own: d.own, at: typeof d.missed === 'string' ? d.at : undefined })
    talkHeard(`${channel}:${chat}`, label)
    saveRouter()
    status.router.routed += 1
    note({ session: sessionId, routed: `${channel}:${chat}` })
    writeStatus()
    return true
  }

  // 第 55 条：同一个聊天还有攒着、正在送的（防抖），先把它们送完再送这一条，先后不乱；没有的话原样调 routeNow
  const route = (a) => {
    const key = `${a?.channel}:${a?.chat}`
    if (!debounceHooks.pendingFor(key)) return routeNow(a)
    return debounceHooks.flushFirst(key).then(() => routeNow(a), () => routeNow(a))
  }


  let telegramAgent, detachTelegramTool
  const addTelegramTool = () => {
    const tool = channels.get('telegram')?.tool
    const agent = telegramAgent
    if (!tool || !agent || detachTelegramTool) return
    detachTelegramTool = regTool(agent, {
      ...tool,
      async execute(args, exec) {
        if (agent !== telegramAgent || exec?.agent !== agent || !isMainAgent(agent) || channels.get('telegram')?.tool !== tool) {
          return { ok: false, message: '这个会话没有连接 Telegram。' }
        }
        const gate = AUD.turnGate(AUD.turnOf(gateTable, agent.session.id), AUD.POLICY_DEFAULT)
        const ownerPostId = mainTurnOpen && !gate.uncertain && telegramTurnPost?.address === gate.single
          ? telegramTurnPost.id : undefined
        const r = await tool.execute(args, { trusted: gate.cls === 'open' && !dikeIsNonOwner(agent), single: gate.single, ownerPostId, signal: exec.signal })
        // 中途按了停的要抛出去，她才看得到到了哪儿（和 im_send 一样）：长说明分几条发，前几条可能已经到了
        if (exec.signal?.aborted) throw new DOMException(r.message, 'AbortError')
        return r
      },
    })
  }
  // 桥卸了、停了以后，fish-telegram 手里还拿着这一份的接口：不再收，那几条的编号它不往前记，等新的一份桥起来再递
  let telegramGone = false
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { telegramGone = true }, 'local-bridge.telegram')
  else ctx.on('dispose', () => { telegramGone = true })
  const attachTelegram = (adapter) => {
    if (!routerOn || channels.has('telegram')) return false
    channels.set('telegram', adapter)
    addTelegramTool()
    return {
      gone: () => telegramGone,
      ready: () => !telegramGone && mainSessionId() !== null && typeof ctx.get?.('sessionController')?.prompt === 'function',
      receive: async (text, picture, group, context = {}) => {
        if (telegramGone) return false
        if (await debounceHooks.holdTelegram({ text, picture, group, context, messageKey: adapter.messageKey })) return true // 第 55 条
        if (telegramGone) return false // 存图的工夫里卸了
        return route({
          channel: 'telegram', chat: group?.chat ?? 'owner', role: group ? 'member' : 'admin', label: telegramLabel(group, context.id),
          text, picture, group, telegram: { ...context, messageKey: adapter.messageKey }, others: !!context.foreign,
        })
      },
      receiveGuest: async (text, id, speakerName, context) => !telegramGone && route({
        channel: 'telegram', chat: 'private:' + id, role: 'member', label: 'Telegram 访客私聊 · 这条编号 ' + context.id,
        text, others: !!context.foreign,
        telegram: { ...context, guest: { speakerId: 'telegram:' + id, speakerName }, messageKey: adapter.messageKey },
      }),
      recalled(chat, id) {
        try {
          const cfg = readFactSyncCfg()
          if (cfg?.factDb) factRealtimeRecall(telegramFactId(adapter.messageKey, chat, id, dirname(cfg.factDb)))
        } catch { warn('Telegram 已删除，事实库未能标记撤回。') }
      },
      close() {
        channels.delete('telegram')
        telegramOwnerPosts.clear()
        telegramTurnPost = undefined
        detachTelegramTool?.()
        detachTelegramTool = undefined
      },
    }
  }
  ctx.on('mochi-fish/telegram', attachTelegram)
  ctx.emit?.('mochi-fish/telegram-ready')

