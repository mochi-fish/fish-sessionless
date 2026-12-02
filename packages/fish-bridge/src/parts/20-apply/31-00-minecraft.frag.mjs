  // ---- 10. 我的世界 ----
  // 只给框架：进出、看、走、做事、说话；怎么玩由她自己定。游戏里的话和她身上的事都送进她这一个会话。
  const mcConfig = () => {
    const base = { target: '', targetVersion: '26.3', owner: '', proxyPort: 25568, apiPort: 25580, java: 'java', node: 'node' }
    try { return { ...base, ...JSON.parse(readFileSync(MC_CONFIG, 'utf8')) } } catch { return base }
  }
  const mcSaveTarget = (target) => {
    try { writeFileSync(MC_CONFIG, JSON.stringify({ ...JSON.parse(readFileSync(MC_CONFIG, 'utf8')), target }, null, 2)) } catch { /* 下次还用旧地址*/ }
  }
  const mcApi = async (method, path, body, ms = 150_000) => {
    let token = ''
    try { token = readFileSync(MC_TOKEN, 'utf8').trim() } catch { /* 机器人还没跑过*/ }
    const res = await fetch(`http://127.0.0.1:${mcConfig().apiPort}${path}`, {
      method,
      headers: { 'x-fish-token': token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ms),
    })
    return res.json()
  }
  const mcApiUp = () => mcApi('GET', '/status', undefined, 2000).then((r) => r?.ok === true, () => false)
  const portOpen = (port) => new Promise((done) => {
    const s = netConnect({ host: '127.0.0.1', port })
    const finish = (v) => { s.destroy(); done(v) }
    s.once('connect', () => finish(true))
    s.once('error', () => finish(false))
    s.setTimeout(1000, () => finish(false))
  })
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const waitUntil = async (check, ms) => {
    for (const until = Date.now() + ms; Date.now() < until; await pause(500)) if (await check()) return true
    return false
  }
  const mcLogFd = (file) => { try { return openSync(join(MC_DIR, file), 'a') } catch { return 'ignore' } }
  const mc = { viaproxy: null, viaproxyTarget: '', bot: null, wanted: false, polling: false, seq: 0, lines: [], whispers: [], background: [], flushTimer: null, pendingRuns: new Set() }
  status.mc = { state: 'off', routed: 0, lastError: '' }

  const mcStopProcesses = async () => {
    mc.wanted = false
    await mcApi('POST', '/quit', {}, 3000).catch(() => {})
    for (const key of ['bot', 'viaproxy']) {
      try { mc[key]?.kill() } catch { /* 已经退了*/ }
      mc[key] = null
    }
    status.mc.state = 'off'
  }
  const mcJoin = async (server) => {
    const cfg = mcConfig()
    const target = String(server ?? '').trim() || cfg.target
    if (target === '') throw new Error('不知道服务器地址，join 时给 server（主机:端口）')
    if (target !== cfg.target) mcSaveTarget(target)
    mc.wanted = true
    // 换了服务器就重开代理；不是我们开的旧代理占着端口时只能沿用
    if (mc.viaproxy !== null && mc.viaproxyTarget !== target) {
      await mcApi('POST', '/quit', {}, 3000).catch(() => {})
      try { mc.viaproxy.kill() } catch { /* 已经退了*/ }
      mc.viaproxy = null
      mc.bot = null
      await waitUntil(async () => !(await portOpen(cfg.proxyPort)), 10_000)
    }
    if (!(await portOpen(cfg.proxyPort))) {
      const fd = mcLogFd('viaproxy.out.log')
      mc.viaproxy = spawn(cfg.java, ['-jar', MC_VIAPROXY_JAR, 'cli',
        '--bind-address', `127.0.0.1:${cfg.proxyPort}`, '--target-address', target, '--target-version', cfg.targetVersion,
        '--auth-method', 'ACCOUNT', '--minecraft-account-index', '0'],
      { cwd: MC_VIAPROXY_DIR, stdio: ['ignore', fd, fd], windowsHide: true })
      mc.viaproxyTarget = target
      mc.viaproxy.once('exit', () => { mc.viaproxy = null })
      if (!(await waitUntil(() => portOpen(cfg.proxyPort), 60_000))) throw new Error('ViaProxy 没起来（看 ~/.dsh/minecraft-bot/viaproxy.out.log）')
    }
    if (await mcApiUp()) {
      await mcApi('POST', '/connect', {})
    } else {
      const fd = mcLogFd('bot.out.log')
      mc.bot = spawn(cfg.node, [...mcFenceArgs(MC_DIR), join(MC_DIR, 'bot.mjs')], { cwd: MC_DIR, env: mcFenceEnv(process.env), stdio: ['ignore', fd, fd], windowsHide: true })
      mc.bot.once('exit', () => { mc.bot = null })
      if (!(await waitUntil(mcApiUp, 20_000))) throw new Error('机器人进程没起来（看 ~/.dsh/minecraft-bot/bot.log）')
    }
    status.mc.state = 'connecting'
    void mcPoll()
    let last = null
    await waitUntil(async () => {
      last = await mcApi('GET', '/status', undefined, 3000).catch(() => null)
      return last?.state === 'online'
    }, 60_000)
    if (last?.state !== 'online') throw new Error('一分钟内没进去（可能被拒了，或者 ViaProxy 里的账号没登录）')
    status.mc.state = 'online'
    return `进来了，${last.username} 在 ${last.position}，血量 ${last.health}，饱食度 ${last.food}`
  }

  // 游戏里的事送进她这一个会话：连着说的几句合成一条，系统消息只附在下一条里当背景
  const mcOwnerName = (name) => (name === mcConfig().owner ? `${OWNER()}（${name}）` : name)
  const mcRoute = async (chat, label, text, him = false) => {
    try {
      if (await route({ channel: 'mc', chat, label, text, him })) status.mc.routed += 1
    } catch (err) {
      status.mc.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    }
    statusDirty = true
  }
  const mcFlush = async () => {
    clearTimeout(mc.flushTimer)
    mc.flushTimer = null
    const background = mc.background.splice(0)
    const lines = mc.lines.splice(0)
    if (lines.length > 0) {
      const extra = background.length > 0 ? `\n（刚才游戏里：${background.join('；')}）` : ''
      await mcRoute('chat', 'MC 公屏', lines.join('\n') + extra, lines.some((x) => x.startsWith(('<' + OWNER() + '（'))))
    } else if (background.length > 0) {
      mc.background.unshift(...background)
    }
    for (const w of mc.whispers.splice(0)) await mcRoute(w.from, `MC 私聊 · ${mcOwnerName(w.from)}`, w.text, w.from === mcConfig().owner)
  }
  const mcOnEvent = async (e) => {
    if (e.type === 'chat') mc.lines.push(`<${mcOwnerName(e.from)}> ${e.text}`)
    else if (e.type === 'whisper') mc.whispers.push({ from: e.from, text: e.text })
    else if (e.type === 'system') { mc.background.push(e.text); if (mc.background.length > 10) mc.background.shift() }
    else if (e.type === 'run_done') {
      // 只送她等不及、先拿到「还在跑」的那些；当场跑完的结果已经在工具返回里了
      if (!mc.pendingRuns.delete(e.id)) return
      await mcFlush()
      await mcRoute('chat', 'MC 程序', `（你的程序 #${e.id} 跑完了）\n${JSON.stringify(e.result)}`)
      return
    } else {
      await mcFlush()
      const about = {
        joined: `（你进了游戏，名字是 ${e.username}）`,
        left: `（你离开了游戏${e.reason ? `：${e.reason}` : ''}）`,
        kicked: `（你被请出了游戏：${e.reason}）`,
        death: '（你死了）',
        hurt: `（你受伤了，血量 ${e.health}，饱食度 ${e.food}）`,
      }[e.type]
      if (about !== undefined) await mcRoute('chat', 'MC', about)
      if (e.type === 'left' || e.type === 'kicked') status.mc.state = mc.wanted ? 'connecting' : 'off'
      return
    }
    if (mc.flushTimer === null) mc.flushTimer = setTimeout(() => { void mcFlush() }, MC_CHAT_DEBOUNCE_MS)
  }
  const mcPoll = async () => {
    if (mc.polling) return
    mc.polling = true
    try {
      while (mc.wanted) {
        let r
        try {
          r = await mcApi('GET', `/events?since=${mc.seq}&wait=25`, undefined, 35_000)
        } catch {
          await pause(3000)
          if (!(await mcApiUp())) break
          continue
        }
        if (Number(r?.seq) < mc.seq) mc.seq = 0 // 机器人进程重启过，序号从头算
        for (const e of r?.events ?? []) {
          mc.seq = Math.max(mc.seq, e.seq)
          await mcOnEvent(e)
        }
      }
    } finally {
      mc.polling = false
    }
  }
  channels.set('mc', {
    send: async (chat, text) => {
      const r = await mcApi('POST', '/act', chat === 'chat' ? { action: 'say', text } : { action: 'whisper', player: chat, text }, 15_000)
        .catch(() => ({ ok: false, message: '你现在不在游戏里' }))
      if (r?.ok !== true) throw new Error(r?.message ?? '发不出去')
    },
  })
  const mcTool = {
    name: 'mc',
    description: '我的世界（Java 版，你自己的正版号）。join 进服（server 填「主机:端口」，不填用上次的）、leave 退出、look 看看自己和周围、stop 打断正在跑的程序。'
      + 'run 跑一段你写的 JS：是 async 函数体，可以 await，return 的值会带回来；能用 bot（mineflayer）、goals 和 Movements（mineflayer-pathfinder）、Vec3、data（方块物品数据）、look()、log()、wait(毫秒)，'
      + '以及现成的 act.say/whisper/follow/come/goto/collect/place/craft/eat/sleep/equip/give/attack/stop。wait 秒内没跑完先回「还在跑」，跑完的结果之后送来。'
      + '在游戏里说话也可以用 im_send 发到 mc:chat（公屏）或 mc:玩家名（私聊）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: MC_ACTIONS },
        server: { type: 'string', description: 'join 用：主机:端口' },
        code: { type: 'string', description: 'run 用：JS 程序（async 函数体）' },
        wait: { type: 'number', description: 'run 用：最多等几秒拿结果，默认 30，最多 120' },
        timeout: { type: 'number', description: 'run 用：程序最多跑几秒，默认 120，最多 600' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args) {
      const action = String(args?.action ?? '')
      if (!MC_ACTIONS.includes(action)) return { ok: false, message: `不认识的 action：${action}` }
      try {
        if (action === 'join') return { ok: true, message: await mcJoin(args?.server) }
        if (action === 'leave') { await mcStopProcesses(); return { ok: true, message: '退出了' } }
        if (action === 'stop') {
          // 程序把机器人进程卡死（同步死循环之外的情况）时接口不响应：直接结束它，下次 join 重新起
          const r = await mcApi('POST', '/stop', {}, 5000).catch(() => null)
          if (r?.ok === true) return { ok: true, message: String(r.message ?? '停下了') }
          try { mc.bot?.kill() } catch { /* 已经退了*/ }
          return { ok: true, message: '机器人没有响应，已经把它结束了；要回去就再 join' }
        }
        const now = await mcApi('GET', '/status', undefined, 2000).catch(() => null)
        if (now?.state !== 'online') return { ok: false, message: now?.state === 'connecting' ? '还在进服，等一下' : '你现在不在游戏里（先 join）' }
        if (action === 'look') {
          const r = await mcApi('GET', '/look')
          if (r?.ok !== true) return { ok: false, message: r?.message ?? '看不了' }
          const { ok: _ok, ...seen } = r
          return { ok: true, message: JSON.stringify(seen) }
        }
        // run
        const code = typeof args?.code === 'string' ? args.code : ''
        if (code.trim() === '') return { ok: false, message: 'run 要给 code' }
        const wait = Math.max(0, Math.min(120, Number(args?.wait ?? 30)))
        const r = await mcApi('POST', '/run', { code, wait, timeout: args?.timeout }, (wait + 20) * 1000)
        if (r?.ok !== true) return { ok: false, message: String(r?.message ?? '没跑起来') }
        if (r.status === 'running') {
          mc.pendingRuns.add(r.id)
          return { ok: true, message: `程序 #${r.id} 还在跑；跑完的结果会送到这里，要打断就 stop` }
        }
        const { ok: _ok, ...result } = r
        return { ok: result.status === 'done', message: JSON.stringify(result) }
      } catch (err) {
        status.mc.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        return { ok: false, message: String(err?.message ?? err) }
      }
    },
  }
  const addMcTool = (agent) => {
    try { agent.ctx.tools.register(mcTool) } catch (err) { warn(`mc 注册失败：${err?.message ?? err}`) }
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { void mcStopProcesses() }, 'local-bridge.mc')
  else ctx.on('dispose', () => { void mcStopProcesses() })
  // 上次的机器人还在游戏里（DSH 没来得及关它）：接着收它的消息，别让她人在游戏里却听不见
  if (LB_FEAT.mc && existsSync(MC_DIR)) { // 第 54 条
    void mcApi('GET', '/status', undefined, 2000).then((r) => {
      if (r?.ok !== true || r.state === 'offline') return
      mc.wanted = true
      status.mc.state = r.state
      void mcPoll()
    }, () => {})
  }

