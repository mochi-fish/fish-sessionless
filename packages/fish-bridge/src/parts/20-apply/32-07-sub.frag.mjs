  // ---- 接上、交还 ----
  const vrcJoin = async (cfg, refuse) => {
    if (cfg.invalid) return refuse(`VRChat 的配置有问题，这次没接：${cfg.invalid}`)
    let procs = await vrcProcs(cfg)
    if (procs === null) procs = await vrcProcs(cfg)
    if (procs === null) return refuse('看不到这台电脑上的进程列表，先不接')
    if (procs.length === 0) return refuse(`${OWNER()}现在没开 VRChat`)
    if (procs.length > 1) return refuse('开着不止一个 VRChat，分不清该接哪个')
    const proc = procs[0]
    if (!proc.pid) return refuse('看不到 VRChat 的进程号，先不接')
    // 日志要是这一次开的那台写的：创建时间不早于进程启动（留两分钟余量）
    const log = vrcLogs(cfg).find((l) => !Number.isFinite(proc.created) || l.birth >= proc.created - 120_000)
    if (log === undefined) return refuse('找不到这一次开的 VRChat 的日志')
    const head = vrcReadAt(log.file, 0, 32_768)?.text ?? ''
    // 桌面模式：命令行看得到就两边都要有 --no-vr；命令行读不到（比如游戏用管理员身份开的）才只看日志开头
    const logDesktop = /Arg: --no-vr(?![\w-])/.test(head)
    const desktop = proc.cmd !== '' ? /--no-vr(?![\w-])/.test(proc.cmd) && logDesktop : logDesktop
    if (!desktop) return refuse(`${OWNER()}的 VRChat 不是桌面模式（没带 --no-vr）。这一版只接桌面模式：VR 里那个身体是${OWNER()}自己在用`)
    const gen = ++vrc.gen
    vrcResetView()
    const fail = (message) => { vrcResetView(); return refuse(message) }
    await vrcReplay(log.file)
    if (gen !== vrc.gen || vrc.disposed) return fail('刚才被打断了，没接上')
    if (vrc.quitSeen) return fail(`${OWNER()}的 VRChat 正在关（日志里已经写了退出）`)
    // 过了这些才算接上：pid、日志、配置这时候才记下来
    Object.assign(vrc, { cfg, pid: proc.pid, logFile: log.file, logBirth: log.birth, bodyDeaths: [], wanted: true, startAt: Date.now() })
    if (!vrc.inRoom && vrc.seenRoom && vrc.leftRoomAt === 0) vrc.leftRoomAt = Date.now() // 接上时刚离开一个房间：也按「一直不在房间里」算
    status.vrc.joins += 1
    vrcSetState('online')
    clearInterval(vrc.logTimer)
    vrc.logTimer = setInterval(() => { void vrcPollLog().catch(vrcError) }, cfg.logPollMs)
    vrc.logTimer.unref?.()
    // 身体马上起（聊天框不靠动作模型）；动作模型在后台开，开好之前 do 会说动不了
    if (!vrcBodyStart(cfg, gen)) { await vrcStop(null); return refuse('VRChat 那边的身体进程起不来，这次没接') }
    const serverWasUp = await vrcServerUp(cfg)
    if (gen !== vrc.gen || vrc.state !== 'online') return refuse('刚才被打断了，没接上')
    if (serverWasUp && existsSync(VRC_SERVER_MARK)) vrc.serverStarted = true // 上次这里开的、没来得及关的那个：这次走的时候关
    const canStart = Array.isArray(cfg.motionServer.start) && cfg.motionServer.start.length > 0
    if (!serverWasUp && canStart) {
      void vrcServerStart(cfg, gen).catch(async (err) => {
        if (gen !== vrc.gen) return
        vrcError(err)
        await vrcRoute('（VRChat 的动作模型没开起来，头顶的字还能用，身体动不了）')
      })
    }
    const people = vrcPeople()
    const where = vrc.inRoom
      ? vrc.entering && !vrc.finished ? `正在进「${vrc.world || '一个房间'}」（还在载入，人还没出来；到了会告诉你在场的人）`
        : `在「${vrc.world || '一个房间'}」，${vrcPeopleText()}`
      : '这会儿不在哪个房间里（可能在换世界）'
    const rig = vrcRigged(cfg) === false ? `。现在这个形象（「${vrc.avatarName}」）没装动作骨架，动不了，头顶的字能用` : ''
    const motion = serverWasUp ? '动作模型连着' : canStart ? '动作模型在开（一分钟左右），开好之前 do 会说动不了' : '动作模型没开，配置里也没写怎么开，do 用不了'
    return { ok: true, message: `接上了，用的是${OWNER()}的号：${where}${rig}。${motion}。` }
  }
  // why：交还以后告诉她的那句；可以是函数，参数是动作模型这次关没关
  const vrcStop = async (why) => {
    if (vrc.stopping) return false
    vrc.stopping = true
    vrc.gen += 1
    const cfg = vrcCfg()
    const was = vrc.state
    let closed = false
    try {
      vrc.wanted = false
      clearInterval(vrc.logTimer)
      vrc.logTimer = null
      if (was !== 'off') vrcSetState('leaving')
      const bodyQuit = (async () => {
        // 身体自己交还（收到 quit 先交还再退出，回一句 bye）；三秒不走就杀掉，由桥交还
        const child = vrc.body
        if (child !== null) {
          vrcBodySend({ op: 'quit' })
          if (!(await waitUntil(() => child.gone === true, 3000))) { try { child.kill() } catch { /* 已经退了 */ } }
          await waitUntil(() => child.gone === true, 2000)
          if (!child.byeSeen && !child.gone) await vrcReleaseOsc(child.oscPort)
        } else if (was !== 'off') {
          await vrcReleaseOsc(cfg.oscIn)
        }
      })()
      // 动作模型和身体一起收，不排队：DSH 退出时来得及
      const [, c] = await Promise.all([bodyQuit.catch(vrcError), vrcServerStop(cfg).catch((err) => { vrcError(err); return false })])
      closed = c === true
    } finally {
      vrc.body = null
      Object.assign(vrc, { cfg: null, pid: 0, logFile: '', logBirth: 0, logOffset: 0, serverUp: false })
      vrcResetView()
      if (was !== 'off') status.vrc.leaves += 1
      vrcSetState('off')
      vrc.stopping = false
      if (vrc.disposed) writeStatus()
    }
    const text = typeof why === 'function' ? why(closed) : why
    if (text) await vrcRoute(text, { closing: true })
    return closed
  }
  // 每隔几秒看一眼：游戏还在不在、是不是重开了、开关、待了多久、是不是一直不在房间里、进门那条该不该说了
  const vrcTick = async () => {
    if (vrc.stopping || vrc.state !== 'online') return
    const cfg = vrcCfg()
    const now = Date.now()
    const bye = (closed) => `身体交还了${closed ? '，动作模型关了' : ''}`
    if (existsSync(VRC_OFF)) return vrcStop((c) => `（VRChat 的开关被关掉了，${bye(c)}）`)
    if (vrc.quitSeen || !vrcAlive(vrc.pid)) return vrcStop((c) => `（VRChat 关掉了，${bye(c)}）`)
    const newest = vrcLogs(cfg)[0]
    if (newest !== undefined && newest.file !== vrc.logFile && newest.birth > vrc.logBirth) return vrcStop((c) => `（VRChat 好像重开过，${bye(c)}；要的话再 join）`)
    if (now - vrc.startAt > cfg.maxMinutes * 60_000) return vrcStop((c) => `（接着 VRChat 满 ${Math.round(cfg.maxMinutes / 60 * 10) / 10} 小时了，${bye(c)}）`)
    if (vrc.entering && vrc.finished && vrc.announceAt !== 0 && now >= vrc.announceAt) {
      vrc.entering = false
      vrc.announceAt = 0
      await vrcLogRoute('enter')
    } else if (vrc.entering && !vrc.finished && now >= vrc.enterDeadline) {
      // 载入了很久还没完：说一句，接着等它载入完
      vrc.enterDeadline = Number.POSITIVE_INFINITY
      await vrcLogRoute('slow')
    }
    if (vrc.pendingLog !== '' && now - vrc.logRouteAt >= cfg.logRouteGapMs) await vrcLogRoute(vrc.pendingLog)
    if (!vrc.inRoom && vrc.leftRoomAt !== 0 && now - vrc.leftRoomAt > cfg.leftRoomMinutes * 60_000) {
      return vrcStop((c) => `（VRChat 那边 ${Math.round(cfg.leftRoomMinutes)} 分钟没在哪个房间里，${bye(c)}）`)
    }
  }
  const vrcTool = {
    name: 'vrc',
    description: vrcBrief(), // 注册时取一次
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: VRC_ACTIONS },
        motion: { type: 'string', description: 'do 用：英文，一句一个动作，如 "waves with the right hand"' },
        once: { type: 'boolean', description: 'do 用：做一次就回到站着' },
        seconds: { type: 'number', description: 'do 用：做几秒回到站着；steps 时是每一步几秒' },
        steps: { type: 'array', items: { type: 'string' }, description: 'do 用：2 到 8 句英文，按顺序做' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args) {
      const action = String(args?.action ?? '')
      if (!VRC_ACTIONS.includes(action)) return { ok: false, message: `不认识的 action：${action}` }
      const refuse = (message) => { status.vrc.refused += 1; statusDirty = true; return { ok: false, message } }
      if (vrc.disposed) return refuse('桥正在关，VRChat 这会儿用不了')
      try {
        if (action === 'join') {
          if (existsSync(VRC_OFF)) return refuse('VRChat 的开关现在是关着的，接不了')
          if (vrc.state === 'online') return refuse(`已经接着 VRChat 了（${vrc.world ? `「${vrc.world}」` : '这会儿不在哪个房间里'}）`)
          if (vrc.state === 'leaving' || vrc.joining) return refuse('正在接或者正在交还，等一下')
          const others = vrcOthers()
          // 没有存档的「继续」那一轮按别人的算只是因为分不清：照实说（桥第 42 条）
          if (others === '' && (vrcRetryBlind || mainRetryBlind || mainRetryOwner)) return refuse(`${RETRY_BLIND_WHY}，先不接。${retryAskOwn()}`)
          if (mainTriggerRole !== 'admin') return refuse(`这一轮不是${OWNER()}或你自己引起的，先不接。`)
          if (others !== '') return refuse(`这一轮里有${others}，借${OWNER()}的号的事这一轮先不做`)
          vrc.joining = true
          try { return await vrcJoin(vrcConfig(), refuse) } finally { vrc.joining = false }
        }
        if (action === 'leave') {
          if (vrc.state === 'off') return { ok: true, message: '本来就没接着 VRChat' }
          const closed = await vrcStop(null)
          return { ok: true, message: `身体交还给游戏了${closed ? '，这次开的动作模型也关了' : ''}（VRChat 是${OWNER()}的，还开着）` }
        }
        if (vrc.state !== 'online') return refuse('现在没接着 VRChat（先 join）')
        const cfg = vrcCfg()
        if (action === 'look') {
          const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 90 ? `${s} 秒前` : `${Math.round(s / 60)} 分钟前` }
          const people = vrcPeople()
          const rig = vrcRigged(cfg)
          const form = vrc.avatarName ? `形象「${vrc.avatarName}」` : '形象'
          const rigged = rig === false ? `${form}没装动作骨架，动不了` : rig === true ? `${form}装了动作骨架` : vrc.avatarName ? form : '还不知道是哪个形象'
          const room = !vrc.inRoom ? '这会儿不在哪个房间里（可能在换世界）。'
            : vrc.entering && !vrc.finished ? `正在进「${vrc.world || '一个房间'}」，还在载入。`
              : `在「${vrc.world || '一个房间'}」，接上 ${Math.max(1, Math.round((Date.now() - vrc.startAt) / 60_000))} 分钟了。`
          const lines = [
            `${room}用的是${OWNER()}的号。`,
            vrc.inRoom && !(vrc.entering && !vrc.finished) ? `${vrcPeopleText()}。` : '',
            `身体：${vrc.body === null ? '身体进程没连着' : vrc.doing || '游戏自己的待机'}。${rigged}。动作模型${vrc.serverUp ? '连着' : '没连上'}。`,
            ...(vrc.recent.length > 0 ? [`刚才：${vrc.recent.slice(-6).map((r) => `${r.text}（${ago(r.at)}）`).join('；')}`] : []),
          ].filter(Boolean)
          return { ok: true, message: lines.join('\n') }
        }
        if (vrc.body === null) return refuse('身体进程没连着，这会儿动不了')
        if (action === 'stop' || action === 'free') {
          // 交还身体、停下动作不拦：这一轮里有别人的话也照做
          if (vrc.doing === '') return { ok: true, message: '身体现在就是游戏自己的待机，不用 stop 或 free' }
          if (!vrcBodySend({ op: action })) return refuse('身体那边断了')
          return { ok: true, message: action === 'stop' ? '回到站着' : '身体交还给游戏了（游戏自己的待机）' }
        }
        // do
        const others = vrcOthers()
        if (others !== '') { vrcTypingOff(); return refuse(`这一轮里有${others}，借${OWNER()}的号动身体这一轮先不做（要停可以 free 或 leave）`) }
        if (vrcRetryBlind) { vrcTypingOff(); return refuse(`${RETRY_BLIND_WHY}，借${OWNER()}的号动身体这一轮先不做（要停可以 free 或 leave）。${retryAskOwn()}`) }
        if (!vrc.serverUp) return refuse('动作模型没连上，这会儿动不了')
        if (vrcRigged(cfg) === false) return refuse(`「${vrc.avatarName}」这个形象没装动作骨架，动不了`)
        const cjk = /[　-鿿가-힯＀-￯]/
        const seconds = Number(args?.seconds) > 0 ? Math.min(600, Math.max(0.5, Number(args.seconds))) : 0
        if (Array.isArray(args?.steps) && args.steps.length > 0) {
          const steps = args.steps.map((s) => String(s).trim()).filter(Boolean)
          if (steps.length < 2 || steps.length > 8) return refuse('steps 要 2 到 8 句')
          if (steps.some((s) => cjk.test(s) || s.length > 200)) return refuse('steps 每一句都用英文写，一句一个动作')
          if (!vrcBodySend({ op: 'steps', steps, seconds_each: seconds || undefined })) return refuse('身体那边断了，没做')
          status.vrc.motions += 1
          return { ok: true, message: `按顺序做：${steps.join(' → ')}（两秒左右开始）` }
        }
        const motion = String(args?.motion ?? '').trim()
        if (motion === '') return refuse('do 要给 motion（或者 steps）')
        if (cjk.test(motion)) return refuse('motion 用英文写，一句一个动作')
        if (motion.length > 200) return refuse('motion 太长了，一句一个动作')
        if (!vrcBodySend({ op: 'do', motion, once: args?.once === true, seconds })) return refuse('身体那边断了，没做')
        status.vrc.motions += 1
        const how = args?.once === true ? '做一次' : seconds > 0 ? `做 ${seconds} 秒` : '一直做到你换'
        return { ok: true, message: `在做：${motion}（${how}，两秒左右开始）` }
      } catch (err) {
        vrcError(err)
        return { ok: false, message: String(err?.message ?? err) }
      }
    },
  }
  const addVrcTool = (agent) => {
    if (!vrcOn) return
    try { agent.ctx.tools.register(vrcTool) } catch (err) { warn(`vrc 注册失败：${err?.message ?? err}`) }
  }
  if (vrcOn) {
    // 这个监听比主会话那个先注册：同一条 user/message，triggerRoles 里那一项这时候还在
    ctx.on('session/event', (session, event) => {
      if (String(session?.id ?? '') !== mainSessionId()) return
      if (event?.type === 'turn/start') {
        vrcTurnOthers.clear()
        vrcReadOthers = false
        vrcRetryBlind = false
      } else if (event?.type === 'turn/end') {
        vrcTurnSnap = { session: String(session?.id ?? ''), others: [...vrcTurnOthers], readOthers: vrcReadOthers, blind: vrcRetryBlind }
        if (vrc.state === 'online') vrcBodySend({ op: 'typing', on: false })
      } else if (event?.type === 'user/message') {
        // 「失败后继续」：接上失败那一轮的记号（见 vrcTurnSnap）
        if (event.data?.source?.kind === 'retry') {
          if (vrcTurnSnap !== null && vrcTurnSnap.session === String(session?.id ?? '')) {
            for (const c of vrcTurnSnap.others) vrcTurnOthers.add(c)
            if (vrcTurnSnap.readOthers) vrcReadOthers = true
            if (vrcTurnSnap.blind) vrcRetryBlind = true
          } else {
            vrcRetryBlind = true // 桥第 42 条：分不清，照样拦（以前是 vrcTurnOthers.add('other')）
          }
        }
        // 这一轮进来的别人的话是从哪个渠道来的：route() 的 requestId 是 sys-im-<渠道>-<时间>-<序号>-<a|x|m>（以前的没有 sys-）；别的被记成别人的也算
        const rpcId = String(event.data?.source?.rpcId ?? '')
        const m = /^(?:sys-)?im-([a-z][a-z0-9]*)-\d+-\d+-([amx])$/.exec(rpcId)
        if (m !== null) { if (m[2] !== 'a') vrcTurnOthers.add(m[1]) } else if (triggerRoles.get(rpcId) === 'member') vrcTurnOthers.add('other')
        // 她在想：头顶显示正在输入；这一轮里有别人的话就不显示（主会话那个监听设好 mainOtherLines 之后再看）
        setImmediate(() => { if (vrc.state === 'online') vrcBodySend({ op: 'typing', on: vrcOthers() === '' && !vrcRetryBlind }) })
      }
    })
    const startVrcTick = () => {
      const timer = setInterval(() => { void vrcTick().catch(vrcError) }, vrcConfig().tickMs)
      timer.unref?.()
      return () => clearInterval(timer)
    }
    const disposeVrc = () => () => {
      vrc.disposed = true
      const done = vrcStop(null)
      writeStatus() // vrcStop 同步那一段已经把状态改成 leaving
      return done
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(startVrcTick, 'local-bridge.vrc-tick')
      ctx.effect(disposeVrc, 'local-bridge.vrc')
    } else {
      const stopTick = startVrcTick()
      ctx.on('dispose', () => { stopTick(); disposeVrc()() })
    }
  }

