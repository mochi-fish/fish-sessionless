  // ---- 日志 ----
  const vrcReadAt = (file, start, bytes) => {
    let fd
    try {
      fd = openSync(file, 'r')
      const size = statSync(file).size
      const from = start < 0 ? Math.max(0, size + start) : Math.min(start, size)
      const len = Math.min(bytes, size - from)
      const buf = Buffer.alloc(Math.max(0, len))
      const n = len > 0 ? readSync(fd, buf, 0, len, from) : 0
      return { text: buf.subarray(0, n).toString('utf8'), buf: buf.subarray(0, n), from, end: from + n, size }
    } catch { return null } finally { if (fd !== undefined) try { closeSync(fd) } catch { /* 关过了 */ } }
  }
  const vrcLogs = (cfg) => {
    try {
      return readdirSync(cfg.logDir).filter((f) => /^output_log_.*\.txt$/.test(f))
        .map((f) => { const file = join(cfg.logDir, f); const st = statSync(file); return { file, mtime: st.mtimeMs, birth: st.birthtimeMs } })
        .sort((a, b) => b.mtime - a.mtime)
    } catch { return [] }
  }
  // 一整份日志按行过一遍（4 MB 一块），给每一行它在文件里的起点；按行回调，回调返回 false 就停
  const vrcEachLine = async (file, from, fn) => {
    let pos = from
    let carry = Buffer.alloc(0)
    for (;;) {
      const r = vrcReadAt(file, pos, 4 << 20)
      if (r === null || r.end <= pos) break
      const buf = carry.length > 0 ? Buffer.concat([carry, r.buf]) : r.buf
      const base = pos - carry.length
      let at = 0
      for (let nl = buf.indexOf(0x0a, at); nl >= 0; nl = buf.indexOf(0x0a, at)) {
        const line = buf.subarray(at, nl).toString('utf8').replace(/\r$/, '')
        const s = vrcParse(line)
        if (s !== undefined && (await fn(s, base + at, base + nl + 1)) === false) return
        at = nl + 1
      }
      carry = buf.subarray(at)
      pos = r.end
    }
  }
  // VRChat 2026.4 版的日志：没有 User Authenticated；自己是 post login checks 那行和 is local 那行。
  // 进门的顺序是 Entering Room → Joining wrld_ → Joining or Creating Room →（约 10 秒）Finished entering world. → 一串 OnPlayerJoined
  const VRC_LINE = /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}\s+\S+\s+-\s+(.*)$/
  const VRC_SELF = /^\[Authentication[^\]]*\] Preforming post login checks for (.+) \((usr_[0-9a-f-]{8,})\)\s*$/
  const VRC_LOCAL = /^\[Behaviour\] Initialized PlayerAPI "(.+)" is local\s*$/
  const VRC_PLAYER = /^\[Behaviour\] OnPlayer(Joined|Left) (.+) \((usr_[0-9a-f-]{8,})\)\s*$/
  const VRC_QUIT = /^VRCApplication: (?:Handle|On)ApplicationQuit\b/
  const VRC_ROOM = /^\[Behaviour\] (?:Entering Room: |OnLeftRoom\s*$)/
  const vrcParse = (line) => { const s = VRC_LINE.exec(line)?.[1]; return s !== undefined && s.length <= 600 ? s : undefined } // 真的行都很短；长的多半是世界脚本写的
  // 出事只认 VRChat 自己那几种开头、说的是她自己的；原话不转给她，只说一句固定的、带「好像」的事实，5 分钟最多一次
  const VRC_TROUBLE = [
    ['kick', (s) => /^\[ModerationManager\] /.test(s) && /kick/i.test(s) && (/\bYou (?:have been|were|got)\b/i.test(s) || (vrc.self.id !== '' && s.includes(vrc.self.id))), '（VRChat 里好像被请出了房间）'],
    ['join', (s) => /^\[Behaviour\] (?:Failed to join|Join failed|Couldn't join)/i.test(s), '（VRChat 里好像没进去那个房间）'],
  ]
  // 日志里来的名字（玩家、世界、形象）：别人起的，也可能是世界脚本写的。去掉控制字符和能冒充说话的括号引号，限长
  const vrcName = (s, max = 32) => String(s ?? '').normalize('NFKC').replace(QZONE_HIDDEN_CHARS, '')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029<>&"'`（）()「」『』【】[\]：:]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) || '某人'
  const vrcIsSelf = (id, name) => (vrc.self.id !== '' && id !== '' ? id === vrc.self.id : vrc.self.name !== '' && name === vrc.self.name)
  const vrcRecent = (text) => {
    if (vrc.replaying) return
    vrc.recent.push({ at: Date.now(), text })
    if (vrc.recent.length > 20) vrc.recent.shift()
  }
  const vrcBackground = (text) => {
    if (vrc.replaying) return
    vrc.background.push(text)
    while (vrc.background.length > 12 || vrc.background.join('；').length > 300) vrc.background.shift()
    vrcRecent(text)
  }
  const vrcPeople = () => [...vrc.players.entries()].filter(([id, name]) => !vrcIsSelf(id, name)).map(([, name]) => `「${name}」`)
  const vrcPeopleText = () => {
    const people = vrcPeople()
    if (people.length === 0) return '房间里没有别人'
    return `在场 ${people.length} 人：${people.slice(0, 12).join('、')}${people.length > 12 ? ' 等' : ''}`
  }
  function vrcTypingOff () { if (vrc.state === 'online') vrcBodySend({ op: 'typing', on: false }) } // function：前面 qq_history、QQ 空间那里也叫它
  // closing：交还以后那一句（state 已经是 off）；平时只有接着的时候才送
  const vrcRoute = async (text, { closing = false } = {}) => {
    if (vrc.replaying) return
    if (!closing && (vrc.state !== 'online' || vrc.disposed)) return
    const bg = vrc.background.splice(0)
    const extra = bg.length > 0 ? `\n（刚才：${bg.join('；')}）` : ''
    try {
      // 地址标成能回的那个：她照着消息上的地址 im_send，就发到头顶
      if (await route({ channel: 'vrc', chat: 'chatbox', label: VRC_LABEL, text: text + extra, role: 'member' })) status.vrc.routed += 1
    } catch (err) { vrcError(err) }
    statusDirty = true
  }
  const vrcEnterText = () => `（到了 VRChat 的「${vrc.world || '一个房间'}」，用的是${OWNER()}的号。${vrcPeopleText()}。头顶的字用 im_send 发到 vrc:chatbox，在场的人都看得到）`
  // 从日志来的那几种消息（进门、原来只有她时有人来、载入很久）一分钟最多叫她一次：世界脚本能写一模一样的行。
  // 到点前来的记下最后一种（pendingLog），到点了由 vrcTick 再说；说的时候按那时的样子说
  const vrcLogRoute = async (kind, name = '') => {
    if (vrc.replaying) return
    if (Date.now() - vrc.logRouteAt < vrcCfg().logRouteGapMs) { vrc.pendingLog = kind; return }
    vrc.pendingLog = ''
    let text
    if (kind === 'enter') text = vrcEnterText()
    else if (kind === 'slow') text = `（在进 VRChat 的「${vrc.world || '一个房间'}」，载入了很久还没完，在场的人还看不到）`
    else {
      if (vrcPeople().length === 0) return // 进来的人又走了
      text = name !== '' ? `（「${name}」进来了，房间里原来没有别人）` : `（刚才有人进来了，现在${vrcPeopleText()}）`
    }
    vrc.logRouteAt = Date.now()
    await vrcRoute(text)
  }
  const vrcRigged = (cfg) => {
    const names = Array.isArray(cfg.riggedAvatarNames) ? cfg.riggedAvatarNames.map((n) => vrcName(n, 64)) : []
    if (names.length === 0 || vrc.avatarName === '') return null // 没配，或者还不知道是哪个形象：不拦
    return names.includes(vrc.avatarName)
  }
  const vrcOnLine = async (s) => {
    if (s.length > 600) return // 真的行都很短；长的多半是世界脚本写的
    let x
    if ((x = VRC_SELF.exec(s))) {
      // 登录那一行在进第一个房间之前；进了房间以后再出现的不认（世界脚本写得出同样的字）
      if (!vrc.seenRoom || vrc.self.id === '') vrc.self = { name: vrcName(x[1]), id: x[2] }
      return
    }
    if ((x = VRC_LOCAL.exec(s))) {
      // 只在还不知道自己是谁的时候认
      if (vrc.self.name === '') {
        const name = vrcName(x[1])
        const id = [...vrc.players.entries()].find(([, n]) => n === name)?.[0] ?? ''
        vrc.self = { name, id }
        status.vrc.people = vrcPeople().length
      }
      return
    }
    if (VRC_QUIT.test(s)) { vrc.quitSeen = true; return }
    if ((x = /^\[Behaviour\] Entering Room: (.+)$/.exec(s))) {
      vrc.seenRoom = true
      vrc.world = vrcName(x[1], 64)
      status.vrc.world = vrc.world
      Object.assign(vrc, { inRoom: true, entering: true, finished: false, announceAt: 0, leftRoomAt: 0, enteredAt: Date.now(), enterDeadline: Date.now() + vrcCfg().enterWaitMs })
      vrc.players.clear()
      status.vrc.people = 0
      return
    }
    if ((x = /^\[Behaviour\] Joining or Creating Room: (.+)$/.exec(s))) { vrc.world = vrcName(x[1], 64); status.vrc.world = vrc.world; return }
    if (/^\[Behaviour\] Finished entering world\.?\s*$/.test(s)) {
      if (!vrc.inRoom || vrc.finished) return // 一次进门只认第一行
      vrc.finished = true
      vrc.entering = true
      if (!vrc.replaying) vrc.announceAt = Date.now() + vrcCfg().enterSettleMs // 人到齐了（隔一会儿没人再进来）再说
      return
    }
    if (/^\[Behaviour\] OnLeftRoom\s*$/.test(s)) {
      Object.assign(vrc, { inRoom: false, entering: false, finished: false, announceAt: 0, leftRoomAt: Date.now() })
      vrc.players.clear()
      status.vrc.people = 0
      return
    }
    if ((x = VRC_PLAYER.exec(s))) {
      const [, kind, raw, id] = x
      const name = vrcName(raw)
      if (kind === 'Joined') {
        if (!vrc.inRoom) return
        if (vrc.players.size >= 80 && !vrc.players.has(id)) return // 一个房间进不了这么多人：多出来的是写出来的
        const wasAlone = vrcPeople().length === 0
        vrc.players.set(id, name)
        status.vrc.people = vrcPeople().length
        if (vrcIsSelf(id, name)) return
        if (vrc.entering) {
          if (vrc.announceAt !== 0) vrc.announceAt = Math.max(vrc.announceAt, Date.now() + vrcCfg().enterSettleMs)
          return
        }
        // 原来只有她：马上说（和别的日志消息共用一分钟一次）；别的时候只当背景
        if (wasAlone) await vrcLogRoute('arrive', name)
        else vrcBackground(`「${name}」进来了`)
      } else {
        // 离开房间时那一串 OnPlayerLeft 是拆场子，不是谁走了；不在表里的人也不可能从这里走
        if (!vrc.inRoom || !vrc.players.delete(id)) return
        status.vrc.people = vrcPeople().length
        if (!vrcIsSelf(id, name)) vrcBackground(`「${name}」走了`)
      }
      return
    }
    if ((x = /^\[Behaviour\] Switching (.+?) to avatar (.+)$/.exec(s))) {
      if (vrc.self.name === '' || vrcName(x[1]) !== vrc.self.name) return
      vrc.avatarName = vrcName(x[2], 64)
      if (vrc.replaying) return
      vrcRecent(`身体换成了形象「${vrc.avatarName}」`)
      // 主人换成了没装骨架的形象（多半是要把身体拿回去）：正在做的动作也停
      if (vrc.state === 'online' && vrc.doing !== '' && vrcRigged(vrcCfg()) === false) {
        vrcBodySend({ op: 'free' })
        vrcBackground(`形象换成了「${vrc.avatarName}」，没装动作骨架，身体交还给游戏了`)
      }
      return
    }
    for (const [kind, test, fact] of VRC_TROUBLE) {
      if (vrc.replaying || !test(s)) continue
      if (Date.now() - (vrc.troubleAt[kind] ?? 0) < 5 * 60_000) return
      vrc.troubleAt[kind] = Date.now()
      await vrcRoute(fact)
      return
    }
  }
  // 接上时把这份日志默默过一遍，不送给她：先整份扫一遍找最后一次进门（或离开房间）在哪、自己是谁、最后换的形象、退出了没有；
  // 再从那一行往后过一遍，得到世界和在场的人。之后只跟新的行
  const vrcReplay = async (file) => {
    let roomAt = -1
    let end = 0
    vrc.replaying = true
    try {
      await vrcEachLine(file, 0, async (s, at, next) => {
        end = next
        let x
        if ((x = VRC_SELF.exec(s)) && roomAt < 0) vrc.self = { name: vrcName(x[1]), id: x[2] }
        else if ((x = /^\[Behaviour\] Switching (.+?) to avatar (.+)$/.exec(s)) && vrc.self.name !== '' && vrcName(x[1]) === vrc.self.name) vrc.avatarName = vrcName(x[2], 64)
        else if (VRC_QUIT.test(s)) vrc.quitSeen = true
        else if (VRC_ROOM.test(s)) roomAt = at
        return true
      })
      if (roomAt >= 0) {
        vrc.seenRoom = true
        await vrcEachLine(file, roomAt, async (s, _at, next) => { if (next <= end) await vrcOnLine(s); return next < end })
      }
    } finally {
      vrc.replaying = false
    }
    // 接上时正在进门（还没载入完）：等它载入完再说在场的人
    if (vrc.inRoom && !vrc.finished) Object.assign(vrc, { entering: true, announceAt: 0, enterDeadline: Date.now() + vrcCfg().enterWaitMs })
    else Object.assign(vrc, { entering: false, announceAt: 0 })
    vrc.logOffset = end
    status.vrc.people = vrcPeople().length
    return true
  }
  let vrcPolling = false
  const vrcPollLog = async () => {
    if (vrc.logFile === '' || vrcPolling) return
    vrcPolling = true
    const gen = vrc.gen
    const file = vrc.logFile
    try {
      const r = vrcReadAt(file, vrc.logOffset, 1 << 20)
      if (r === null) return
      if (r.size < vrc.logOffset) { vrc.logOffset = r.size; return } // 文件变短了（不该发生）：从现在的末尾接着看
      const nl = r.buf.lastIndexOf(0x0a)
      if (nl < 0) return // 还没有一整行
      vrc.logOffset = r.from + nl + 1
      for (const line of r.buf.subarray(0, nl).toString('utf8').split(/\r?\n/)) {
        if (vrc.gen !== gen || vrc.logFile !== file || vrc.state !== 'online') break
        const s = vrcParse(line)
        if (s !== undefined) await vrcOnLine(s)
      }
    } finally {
      vrcPolling = false
    }
  }
