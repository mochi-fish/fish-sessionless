  // ---- 33. VRChat ----
  // 可选模块：身份配置的功能开关 vrc 开着、<DSH_HOME>/vrchat/config.json 也在，才接；不然这一条什么都不挂
  // （她看不到 vrc 工具，没有 vrc 渠道，不听会话事件，status 里没有 vrc）。同目录建 off 文件就是关掉（接着的会交还身体）。
  // 只有一种接法：借主人的号、主人自己开着的桌面模式 VRChat。join 接上那台、leave 交还身体；游戏是主人的，这里一个进程都不开、不关。
  // VR 模式不接（那时候身体是主人自己在用）。
  // 身体是另外装的程序（配置的 body 写怎么起它，没写就不接）：stdin/stdout 一行一个 JSON，是动作服务器唯一的客户端，
  // 把动作和头顶的字用 OSC 发到那台的输入端口（oscIn）。动作服务器没开着就照配置的 motionServer.start 开、走的时候关（只关这里开的）。
  // 这一版听不见、看不见画面：只读那台的日志（世界、谁进出、换形象），头顶聊天框说话。
  // 日志里的字都当成别人写的：世界里的脚本也能往同一个日志里写，名字清洗、限长、加「」，出事只说固定的话。
  // 借的是主人的号：这一轮里有别人的话（群友、QQ 空间里别人写的、Claude、dsh-fish 递来的便条、聊天记录里别人的话），
  // 不替她在头顶说话、不动身体（交还身体、停下动作不拦）。
  const vrcConfig = () => {
    const base = {
      logDir: join(homedir(), 'AppData', 'LocalLow', 'VRChat', 'VRChat'), oscIn: 9000,
      procList: null, body: null, motionServer: { url: 'ws://127.0.0.1:8765', port: 8765, start: null, stop: null },
      riggedAvatarNames: [], loco: false, maxMinutes: 180, leftRoomMinutes: 10,
      tickMs: 5000, logPollMs: 1000, enterSettleMs: 3000, enterWaitMs: 60_000, logRouteGapMs: 60_000,
    }
    let c
    try { c = JSON.parse(readFileSync(VRC_CONFIG, 'utf8')) } catch (err) {
      return { ...base, invalid: err?.code === 'ENOENT' ? '没有配置文件' : `配置文件读不出来（${err instanceof SyntaxError ? '不是合法的 JSON' : typeof err?.code === 'string' ? err.code : '读的时候出错'}）` } // 报错原文里可能带路径、配置里的字：不转给她
    }
    if (c === null || typeof c !== 'object' || Array.isArray(c)) return { ...base, invalid: '配置文件里不是一个对象' }
    // 只认明写的 attach：别的写法不猜，免得哪天写错一个字就借了主人的号
    if (c.mode !== 'attach') return { ...base, invalid: `配置里 mode 要写 attach（借${OWNER()}开着的那台），现在是「${String(c.mode ?? '没写').slice(0, 20)}」` }
    const cfg = { ...base, ...c, motionServer: { ...base.motionServer, ...(c.motionServer ?? {}) } }
    const bad = []
    for (const [k, min] of [['tickMs', 200], ['logPollMs', 50], ['enterSettleMs', 0], ['enterWaitMs', 1000], ['maxMinutes', 0.001], ['leftRoomMinutes', 0.001], ['logRouteGapMs', 1000]]) {
      const n = Number(cfg[k])
      if (!Number.isFinite(n) || n < min) bad.push(k)
      else cfg[k] = n
    }
    for (const [k, v] of [['oscIn', cfg.oscIn], ['motionServer.port', cfg.motionServer.port]]) {
      const n = Number(v)
      if (!Number.isInteger(n) || n < 1 || n > 65535) bad.push(k)
    }
    // 命令：不写，或者是一串非空的字符串
    const cmdOk = (v) => v === null || v === undefined || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x !== ''))
    for (const [k, v] of [['body', cfg.body], ['procList', cfg.procList], ['motionServer.start', cfg.motionServer.start], ['motionServer.stop', cfg.motionServer.stop]]) if (!cmdOk(v)) bad.push(k)
    if (typeof cfg.motionServer.url !== 'string' || !/^wss?:\/\//.test(cfg.motionServer.url)) bad.push('motionServer.url')
    if (bad.length > 0) return { ...base, invalid: `配置里这几项不对：${bad.join('、')}` }
    // 身体要另外装：这里不猜它装在哪，没写 body 就不接
    if (!Array.isArray(cfg.body) || cfg.body.length === 0) return { ...base, invalid: '没写身体怎么起（body）：身体是另外装的程序，装好以后把起它的命令写进配置的 body（一串字，第一个是程序）' }
    cfg.oscIn = Number(cfg.oscIn)
    cfg.motionServer.port = Number(cfg.motionServer.port)
    return cfg
  }
  const vrcOn = vrcWanted() // 开关开着、配置文件在。只在启动时看一次：工具表不跟着开关变（变一次就是一次缓存不命中）
  const vrc = {
    state: 'off', gen: 0, joining: false, wanted: false, stopping: false, disposed: false, cfg: null,
    startAt: 0, pid: 0, logFile: '', logBirth: 0, logOffset: 0, logTimer: null,
    body: null, bodyDeaths: [], server: null, serverStarted: false, serverUp: false, chatId: 0,
    // 从日志看到的样子（vrcResetView 一起清）
    replaying: false, quitSeen: false, seenRoom: false, self: { id: '', name: '' }, avatarName: '', world: '',
    inRoom: false, entering: false, finished: false, enteredAt: 0, enterDeadline: 0, announceAt: 0, leftRoomAt: 0,
    players: new Map(), background: [], recent: [], troubleAt: {}, aloneRouteAt: 0, doing: '',
    logRouteAt: 0, pendingLog: '', // 从日志来的那几种消息共用一个一分钟的间隔；压下来的那一条等到点了再说
  }
  // 关着时 status 里没有 vrc；开关开着、只差配置文件时只记一句为什么没接
  if (vrcOn) status.vrc = { state: 'off', joins: 0, leaves: 0, routed: 0, chatbox: 0, motions: 0, refused: 0, bodyRestarts: 0, releasedByBridge: 0, world: '', people: 0, lastError: '' }
  else if (LB_FEAT.vrc === true) status.vrc = { state: 'off', wired: false, why: 'no-config' }
  const vrcError = (err) => {
    status.vrc.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    statusDirty = true
  }
  const vrcSetState = (s) => { vrc.state = s; status.vrc.state = s; statusDirty = true }
  const vrcCfg = () => vrc.cfg ?? vrcConfig()
  // 启动时先看一眼配置：有问题记进 status、日志里说一句（join 时还会再读一次，改好了不用重启）
  if (vrcOn) {
    const c0 = vrcConfig()
    status.vrc.config = c0.invalid ? 'invalid' : 'ok'
    if (c0.invalid) warn(`VRChat：配置有问题，join 会拒：${c0.invalid}`)
  } else if (LB_FEAT.vrc === true) warn('VRChat：功能开关开着，但没有 <DSH_HOME>/vrchat/config.json，这一条不接')
  // 门（第 52 条）认不认 vrc：@mochi-fish/audience 1.4.4 起才有 vrc 的种类和工具那一行。旧的门照样起得来、版本照样算对、自检照样 ok，
  // 只是 vrc 工具在受门管的轮里整个被挡（连交还身体、停下动作）。开关开着时在这里说一句，记在 status.vrc.gate（ok / audience-old）；不改判定
  if (status.vrc !== undefined) {
    let knows = false
    try { knows = Array.isArray(AUD.AUDIENCE_KINDS) && AUD.AUDIENCE_KINDS.includes('vrc') } catch { /* 读不出就按不认 */ }
    status.vrc.gate = knows ? 'ok' : 'audience-old'
    if (!knows) warn(`VRChat：门用的 @mochi-fish/audience 是 ${String(AUD.AUDIENCE_VERSION ?? '?').slice(0, 20)}，不认 vrc（要 1.4.4 或更新）：门真挡时，群轮、来客轮和 VRChat 送来的那几轮里 vrc 工具整个被挡，交还身体、停下动作也挡`)
  }
  const vrcResetView = () => {
    Object.assign(vrc, {
      replaying: false, quitSeen: false, seenRoom: false, self: { id: '', name: '' }, avatarName: '', world: '', inRoom: false, entering: false,
      finished: false, enteredAt: 0, enterDeadline: 0, announceAt: 0, leftRoomAt: 0, troubleAt: {}, aloneRouteAt: 0, doing: '',
      logRouteAt: 0, pendingLog: '',
    })
    vrc.players.clear()
    vrc.background.length = 0
    vrc.recent.length = 0
    Object.assign(status.vrc, { world: '', people: 0 })
    statusDirty = true
  }
  const vrcLogFd = (file) => {
    try { mkdirSync(VRC_DIR, { recursive: true }); return openSync(join(VRC_DIR, file), 'a') } catch { return 'ignore' }
  }
  const vrcCloseFd = (fd) => { if (typeof fd === 'number') try { closeSync(fd) } catch { /* 关过了 */ } }
  const vrcRun = (cmd, args, ms) => new Promise((done) => {
    let out = ''
    let child
    try { child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return done(null) }
    const timer = setTimeout(() => { try { child.kill() } catch { /* 已经退了 */ } done(null) }, ms)
    child.stdout?.on('data', (d) => { out += d })
    child.once('error', () => { clearTimeout(timer); done(null) })
    child.once('close', (code) => { clearTimeout(timer); done({ code, out }) })
  })
  const vrcAlive = (pid) => {
    if (!pid) return false
    try { process.kill(pid, 0); return true } catch (err) { return err?.code === 'EPERM' }
  }
  // 本机所有 VRChat.exe：pid、命令行、启动时间。拿不到返回 null（拿不到就不接，不猜）
  const VRC_PS = "Get-CimInstance Win32_Process -Filter \"Name='VRChat.exe'\" | Select-Object ProcessId,CommandLine,@{n='Created';e={$_.CreationDate.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress"
  const vrcProcs = async (cfg) => {
    const [cmd, ...args] = Array.isArray(cfg.procList) && cfg.procList.length > 0 ? cfg.procList : ['powershell', '-NoProfile', '-Command', VRC_PS]
    const r = await vrcRun(cmd, args, 20_000)
    if (r === null || r.code !== 0) return null
    try {
      const raw = r.out.trim()
      const list = raw === '' ? [] : JSON.parse(raw)
      return (Array.isArray(list) ? list : [list]).map((p) => ({ pid: Number(p.ProcessId) || 0, cmd: String(p.CommandLine ?? ''), created: Date.parse(String(p.Created ?? '')) }))
    } catch { return null }
  }
