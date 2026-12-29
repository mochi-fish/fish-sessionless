  // ---- 64 & 65. D-02 九通道内生安全堤 + 单调墓碑 + v2-P4/v2-P2 + D-03 时间目录 + D-05 答前递旧话----
  status.dike = {
    qqHistoryRefused: 0,
    offLimitsRefused: 0,
    nonOwnerReadRefused: 0,
    nonOwnerWriteRefused: 0,
    nonOwnerHelperRefused: 0,
    nonOwnerMediaRefused: 0,
    crossAudienceQueued: 0,
    recalledFrames: 0,
    tombstonesSeeded: 0,
    tombstonesAppended: 0,
    loopbackHttpRefused: 0,
  }
  status.cardsP4 = { state: 'off', ownerRevision: 0, outsiderPending: 0, superseded: 0 }
  status.assembleView = { mode: 'audit', checked: 0, ownerTurns: 0, nonOwnerTurns: 0, wouldFilterMessages: 0, ownerMisclassified: 0, lastKey: null }
  status.directory = { state: 'off', refreshed: 0, day: '', chars: 0, unifiedGuidance: 0, wakeNudges: 0 }
  status.offer = { mode: 'off', source: 'none', corpusDocs: 0, checked: 0, dryHits: 0, injected: 0, skippedNonOwner: 0, skippedShort: 0, skippedBudget: 0, skippedBelowScore: 0, lastMs: 0, p95Ms: 0 }

  // 1) 当前主会话轮次受众与本轮入站附件跟踪
  const dikeState = {
    activeAud: 'idle',
    pendingAud: null,
    chats: new Set(),
    ownerOnly: true,
    turnAttachments: new Set(),
    pendingAttachments: new Set(),
    snap: null,
  }
  let lastMainInputTokens = 0

  /** 这条消息带进来的附件（图名表的那一份：桥记下的 onebot 记号 + 内容块里的结构化附件名），整串和文件名都记（小写）*/
  const dikeAddMedia = (d, intoSet) => {
    const blocks = (Array.isArray(d?.content) ? d.content : []).filter((b) => (b?.type === 'image' || b?.type === 'file') && typeof b.attachment?.name === 'string').map((b) => b.attachment.name)
    for (const x of [...lbMediaOf({ type: 'message', data: d }), ...blocks]) {
      const raw = String(x).trim()
      if (raw !== '') {
        intoSet.add(raw.toLowerCase())
        intoSet.add(basename(raw).toLowerCase())
      }
    }
  }
  const dikeAudOfRoute = ({ channel, chat, role, others, inbox }) => {
    if (inbox) return `inbox:${channel}:${chat}`
    if (role === 'admin' && !others && ((channel === 'qq' && chat === REACH_CHAT) || (channel === 'claude' && chat === 'desk'))) return 'owner'
    return `${channel}:${chat}`
  }
  const dikeCanSteer = (sessionId, routeInfo) => {
    if (!busySessions.has(sessionId)) return true
    if (routeInfo.inbox || routeInfo.channel === 'sts' || routeInfo.channel === 'telegram') return false
    const ownTurn = reaching.get(sessionId)?.state === 'running'
    if (ownTurn) return false
    const inc = dikeAudOfRoute(routeInfo)
    if (dikeState.activeAud === 'idle' || dikeState.activeAud === 'mixed') {
      status.dike.crossAudienceQueued += 1
      statusDirty = true
      return false
    }
    if (dikeState.activeAud === 'self') {
      if (inc === 'owner') return true
      status.dike.crossAudienceQueued += 1
      statusDirty = true
      return false
    }
    if (inc !== dikeState.activeAud) {
      status.dike.crossAudienceQueued += 1
      statusDirty = true
      return false
    }
    return true
  }

  ctx.on('session/event', (session, event) => {
    const sid = String(session?.id ?? '')
    if (sid === '' || sid !== mainSessionId()) return
    const type = event?.type
    if (type === 'turn/start') {
      dikeState.chats = new Set()
      dikeState.turnAttachments = new Set(dikeState.pendingAttachments)
      dikeState.pendingAttachments.clear()
      dikeState.ownerOnly = !(mainNotePending.fresh || mainNotePending.sent)
      dikeState.activeAud = dikeState.pendingAud ?? (dikeState.ownerOnly ? 'self' : 'mixed')
      dikeState.pendingAud = null
    } else if (type === 'user/message') {
      const d = gateAsHers(sid, session, event?.data ?? {})
      const src = d.source ?? {}
      if (src.kind === 'retry') {
        if (dikeState.snap !== null) {
          dikeState.chats = new Set(dikeState.snap.chats)
          dikeState.ownerOnly = dikeState.snap.ownerOnly
          dikeState.activeAud = dikeState.snap.activeAud
          dikeState.turnAttachments = new Set(dikeState.snap.turnAttachments)
        } else {
          dikeState.ownerOnly = false
          dikeState.activeAud = 'mixed'
        }
        return
      }
      const txt = (Array.isArray(d.content) ? d.content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
      const rec = AUD.audienceOfMessage(d, { ownerChat: GATE_OWNER_CHAT })
      if (rec.kind === 'ignore' || rec.kind === 'instructions') return
      dikeAddMedia(d, mainTurnOpen ? dikeState.turnAttachments : dikeState.pendingAttachments)
      let msgAud = 'mixed'
      if (rec.kind === 'owner' && rec.address === 'telegram:owner') msgAud = rec.address
      else if (rec.kind === 'owner' || rec.kind === 'desk-cmd' || rec.kind === 'claude' || (d.content === undefined && rec.kind === 'unknown' && rec.why === 'envelope' && rec.gate === 'a')) msgAud = 'owner'
      else if (rec.kind === 'self' || rec.kind === 'note-own' || rec.kind === 'sts') msgAud = 'self'
      else if ((rec.kind === 'group' || rec.kind === 'guest') && typeof rec.address === 'string') {
        msgAud = rec.address
        dikeState.chats.add(rec.address)
        dikeState.ownerOnly = false
      } else {
        dikeState.ownerOnly = false
      }
      if (rec.kind === 'claude') dikeState.ownerOnly = false
      if (mainTurnOpen) {
        if (dikeState.activeAud === 'idle' || dikeState.activeAud === 'self') dikeState.activeAud = msgAud
        else if (dikeState.activeAud !== msgAud) dikeState.activeAud = 'mixed'
      } else {
        dikeState.pendingAud = dikeState.pendingAud === null || dikeState.pendingAud === msgAud ? msgAud : 'mixed'
      }
    } else if (type === 'assistant/message') {
      const inp = Number(event?.data?.usage?.inputTokens)
      if (Number.isFinite(inp) && inp > 0) lastMainInputTokens = inp
    } else if (type === 'turn/end') {
      dikeState.snap = {
        chats: [...dikeState.chats],
        ownerOnly: dikeState.ownerOnly,
        activeAud: dikeState.activeAud,
        turnAttachments: [...dikeState.turnAttachments],
      }
      dikeState.activeAud = 'idle'
    }
  })

  // 2) 单调撤回墓碑（~/.dsh-fish-ledger/tombstones/tombstones.jsonl，绝不读 backups/）
  const dikeTombDir = () => {
    const envDir = process.env.FISH_TOMBSTONES_DIR
    const dir = typeof envDir === 'string' && envDir !== '' ? resolve(envDir) : (gateRootInfo.root !== null ? join(gateRootInfo.root, 'tombstones') : null)
    if (dir === null || DIKE_BACKUPS_RE.test(dir)) return null
    return dir
  }
  const dikeAppendTombstone = (entry) => {
    try {
      const dir = dikeTombDir()
      if (dir === null) return false
      if (process.env.FISH_TOMBSTONES_DIR === undefined && !gateRootThere()) return false
      mkdirSync(dir, { recursive: true })
      const file = join(dir, 'tombstones.jsonl')
      if (DIKE_BACKUPS_RE.test(file)) return false
      appendFileSync(file, JSON.stringify({ v: 1, ...entry }) + '\n', 'utf8')
      status.dike.tombstonesAppended += 1
      statusDirty = true
      return true
    } catch {
      return false
    }
  }
  const dikeSeedUnwashedVoices = () => {
    try {
      const dir = dikeTombDir()
      if (dir === null) return
      if (process.env.FISH_TOMBSTONES_DIR === undefined && !gateRootThere()) return
      const seedPath = process.env.FISH_UNWASHED_VOICE_SEED // 只认环境变量给的绝对路径
      if (typeof seedPath !== 'string' || !isAbsolute(seedPath) || DIKE_BACKUPS_RE.test(seedPath) || !existsSync(seedPath)) return
      const raw = JSON.parse(readFileSync(seedPath, 'utf8'))
      const ids = Array.isArray(raw?.seedTombstoneEventIds) ? raw.seedTombstoneEventIds.filter((x) => typeof x === 'string' && x.startsWith('ev_')) : []
      if (ids.length === 0) return
      mkdirSync(dir, { recursive: true })
      const dst = join(dir, 'tombstones.jsonl')
      const existing = existsSync(dst) ? readFileSync(dst, 'utf8') : ''
      const toAdd = ids.filter((id) => !existing.includes(`"${id}"`))
      if (toAdd.length === 0) return
      const lines = toAdd.map((id) => JSON.stringify({ v: 1, eventId: id, reason: 'm0-unwashed-voice-seed', recalledAtMs: Date.now() })).join('\n') + '\n'
      appendFileSync(dst, lines, 'utf8')
      status.dike.tombstonesSeeded += toAdd.length
      statusDirty = true
    } catch { /* 种子缺失或不可读不影响启动*/ }
  }
  dikeSeedUnwashedVoices()

  let dikeTombCache = { sig: '', ids: new Set() }
  const dikeLoadTombstoneIds = () => {
    const dir = dikeTombDir()
    if (dir === null || !existsSync(dir)) return new Set()
    let files = []
    try { files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort() } catch { return new Set() }
    if (files.length === 0) return new Set()
    const sig = files.map((f) => {
      try { const st = statSync(join(dir, f)); return `${f}:${st.mtimeMs}:${st.size}` } catch { return f }
    }).join('|')
    if (sig === dikeTombCache.sig) return dikeTombCache.ids
    const ids = new Set()
    for (const f of files) {
      const fp = join(dir, f)
      if (DIKE_BACKUPS_RE.test(fp)) continue
      let raw = ''
      try { raw = readFileSync(fp, 'utf8') } catch { continue }
      for (const line of raw.split('\n')) {
        const t = line.trim()
        if (!t) continue
        try {
          const r = JSON.parse(t)
          for (const k of ['eventId', 'msgId', 'onebotMsgId', 'id']) {
            if (r?.[k] !== undefined && r[k] !== null && String(r[k]).trim() !== '') ids.add(String(r[k]).trim())
          }
        } catch { /* ignore*/ }
      }
    }
    dikeTombCache = { sig, ids }
    return ids
  }

  const dikeHandleRecallFrame = (frame) => {
    const mid = frame?.message_id !== undefined && frame?.message_id !== null ? String(frame.message_id) : ''
    if (mid === '') return
    const isGroup = frame.notice_type === 'group_recall' && frame.group_id !== undefined && frame.group_id !== null
    const gid = isGroup ? String(frame.group_id) : ''
    const chatId = isGroup ? `qq:group:${gid}` : `qq:private:${String(frame.user_id ?? '')}`
    status.dike.recalledFrames += 1
    dikeAppendTombstone({
      msgId: mid,
      onebotMsgId: mid,
      chatId,
      recalledAtMs: Date.now(),
      reason: String(frame.notice_type),
    })
    if (isGroup && groups[gid] && Array.isArray(groups[gid].lines)) {
      const before = groups[gid].lines.length
      groups[gid].lines = groups[gid].lines.filter((l) => String(l?.id ?? '') !== mid)
      if (groups[gid].lines.length !== before) saveGroups()
    }
    if (isGroup && Array.isArray(inboxState.queue[gid])) {
      const beforeQ = inboxState.queue[gid].length
      inboxState.queue[gid] = inboxState.queue[gid].filter((it) => String(it?.mid ?? '') !== mid)
      if (inboxState.queue[gid].length !== beforeQ) { inboxSyncQueuedStatus(); inboxSave() }
    }
    try { factRealtimeRecall(mid) } catch { /* ignore*/ }
    statusDirty = true
  }

  // 3) D-02 九通道内生安全堤（不看 gate.json）
  const DIKE_ALWAYS_DIRS = () => [
    ...DIKE_BC_STATE_DIRS,
    SESSIONS_DIR,
    LB_STATE_DIR,
    ...LB_PRIVATE_DIRS,
    ...(process.env.DSH_FISH_DREAM_DIR ? [process.env.DSH_FISH_DREAM_DIR] : []),
  ]
  const DIKE_SHELL_ALWAYS_RE = [
    /她认识的人/,
    /\bRULES\.md\b/i,
    /(?:billion|trillion)-context/i,
    /\.dsh[\\/]+sessions\b/i,
    /\.dsh-fish-ledger\b/i,
    ...LB_PRIVATE_DIR_RES,
  ]
  const DIKE_FISH_ROOT_RES = fishRootRes('(?![\\w.-])') // 数据目录搬过家：照真的目录认
  const DIKE_SHELL_NONOWNER_RE = [
    /\.dsh-fish\b/i,
    ...DIKE_FISH_ROOT_RES,
    /\.dsh\b/i,
    ...LB_PRIVATE_DIR_RES,
    /群信箱/,
    /她的身份/,
  ]
  const DIKE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])
  const DIKE_READ_FILE_TOOLS = new Set(['read', 'glob', 'grep', 'read_image'])
  const DIKE_EXEC_TOOLS = new Set(['pwsh', 'bash', 'powershell'])

  const dikeTurnSingleChat = (sid) => {
    try {
      const g = AUD.turnGate(AUD.turnOf(gateTable, sid), AUD.POLICY_DEFAULT)
      if (typeof g.single === 'string' && g.single !== '') return g.single
    } catch { /* fallback*/ }
    if (dikeState.chats.size === 1) return [...dikeState.chats][0]
    return null
  }
  const dikeIsNonOwner = (agent) => {
    if (!agent) return false
    if (watchHelperBusy(agent)) {
      return gateHelperOwn === false
    }
    if (!inFishWorkspace(agent)) return false
    if (isOnebotGroupAgent(agent)) return true
    const sid = String(agent?.session?.id ?? '')
    if (sid.startsWith('onebot-private-') && sid !== GATE_OWNER_SESSION) return true
    if (mainTriggerRole === 'member' || foreignRead || mainOtherLines || mainRetryBlind || mainRetryOwner || mainNoteOthers || !dikeState.ownerOnly) return true
    try {
      const g = AUD.turnGate(AUD.turnOf(gateTable, sid), AUD.POLICY_DEFAULT)
      if (!g.empty && !g.lost && g.cls === 'gate' && !(g.uncertain === true && dikeState.ownerOnly)) return true
    } catch { /* ignore*/ }
    return false
  }
  const AUD_OWNER_ALLOWED_KINDS = new Set(['owner', 'cat', 'desk-cmd', 'instructions'])
  const AUD_ONEBOT_SID_RE = /^onebot-(group|private)-(\d{1,20})(?:-[0-9a-z]{1,16})?(?:_sub:[\s\S]*)?$/
  const heardRoomPseudoOf = (rawAddr) => {
    try {
      if (typeof rawAddr !== 'string' || !rawAddr.startsWith('qq:group:')) return ''
      const L = heardLedger()
      if (L === null || L.core === null || typeof L.root !== 'string' || L.root === '') return ''
      const key = L.core.loadKey(L.root)
      if (key === null) return ''
      const p = L.core.pseudoAddress(key, rawAddr)
      return typeof p === 'string' && /^qq:group:h[0-9a-f]{16}$/.test(p) ? p : ''
    } catch {
      return ''
    }
  }
  const answerFishAudience = (req) => {
    const deny = { ownerOnly: false, room: '' }
    try {
      if (req !== null && typeof req === 'object' && Object.hasOwn(req, 'agent')) {
        const ag = req.agent
        if (!ag) return deny
        if (watchHelperBusy(ag) || helperSide(ag)) return deny
        if (!inFishWorkspace(ag)) return deny
      }
      const sid = typeof req === 'string'
        ? req.trim()
        : typeof req?.sessionId === 'string' && req.sessionId.trim() !== ''
          ? req.sessionId.trim()
          : String(req?.agent?.session?.id ?? '').trim()
      if (sid === '' || sid === gateHelperSid()) return deny
      const mainSid = mainSessionId()
      const obMatch = AUD_ONEBOT_SID_RE.exec(sid)
      const isMain = mainSid !== null && sid === mainSid
      let isOwnerOnebot = false
      let isGroupOnebot = false
      if (!isMain) {
        if (obMatch === null) return deny
        if (obMatch[1] === 'group') isGroupOnebot = true
        else {
          const ownM = typeof GATE_OWNER_SESSION === 'string' ? AUD_ONEBOT_SID_RE.exec(GATE_OWNER_SESSION) : null
          if (ownM !== null && ownM[1] === 'private' && ownM[2] === obMatch[2]) isOwnerOnebot = true
          else return deny
        }
      }
      const merged = AUD.turnOf(gateTable, sid)
      if (merged === null) return deny
      const g = AUD.turnGate(merged, AUD.POLICY_DEFAULT)
      if (g.lost || g.empty) return deny
      if (!isGroupOnebot && g.cls === 'open' && !g.uncertain) {
        const pureKinds = g.kinds.length > 0
          && g.kinds.every((k) => AUD_OWNER_ALLOWED_KINDS.has(k))
          && g.kinds.some((k) => k === 'owner' || k === 'cat' || k === 'desk-cmd')
        const cleanAgg = (merged.ownerMismatch ?? 0) === 0
          && (merged.ownerUnverified ?? 0) === 0
          && merged.noteIn !== true
          && merged.retryNoSnap !== true
        const cleanMain = !isMain || (
          !foreignRead
          && !mainOtherLines
          && !mainRetryBlind
          && !mainRetryOwner
          && !mainNoteOthers
          && mainTriggerRole !== 'member'
          && dikeState.ownerOnly === true
          && dikeState.activeAud === 'owner'
        )
        if ((isMain || isOwnerOnebot) && pureKinds && cleanAgg && cleanMain) {
          return { ownerOnly: true, room: '' }
        }
      }
      if (!g.uncertain && typeof g.single === 'string' && g.single.startsWith('qq:group:') && g.kinds.every((k) => k === 'group' || k === 'instructions')) {
        return { ownerOnly: false, room: heardRoomPseudoOf(g.single) }
      }
      return deny
    } catch {
      return deny
    }
  }
  ctx.on('dsh-fish/audience', (req) => answerFishAudience(req))
  const DIKE_LOOPBACK_CLIENT_RE = /(?:\b(?:curl(?:\.exe)?|wget(?:\.exe)?|iwr|irm|invoke-webrequest|invoke-restmethod)\b|net\.webclient|httpclient|https?:\/\/)/i
  const DIKE_LOOPBACK_TARGET_RE = /(?:https?:\/\/|\s|^|["'`=(])(?:127(?:\.\d{1,3}){3}|0\.0\.0\.0|localhost(?:\.localdomain)?|\[::1\]|::1)(?=[:/\s"'`)]|$)/i
  const dikeResolveArgPaths = (exec, args, cwd) => {
    const tool = String(exec?.name ?? '')
    const base = typeof cwd === 'string' && cwd !== '' ? cwd : FISH_HOME
    const rawList = []
    if (tool === 'apply_patch') {
      rawList.push(...fishPatchPaths(args.input), ...fishPatchPaths(args.patch))
    } else {
      for (const k of [...FISH_FILE_ARG_KEYS, 'image', 'source']) {
        if (typeof args[k] === 'string' && args[k] !== '') rawList.push(args[k])
      }
      if ((tool === 'glob' || tool === 'grep') && (args.path === undefined || args.path === null)) {
        rawList.push('.')
      }
      if (tool === 'glob' && typeof args.pattern === 'string') {
        const head = args.pattern.split(/[*?[{]/)[0]
        if (head !== '') rawList.push(head)
      }
    }
    const out = []
    for (const raw of rawList) {
      if (typeof raw !== 'string' || raw.length > FISH_PATH_MAX || fishOddPrefix(raw)) continue
      let abs0 = resolve(base, fishExpandHome(raw))
      if (process.platform === 'win32') abs0 = abs0.slice(0, 2) + abs0.slice(2).replace(/:[^\\/]*/g, '')
      out.push({ raw, abs: fishRealish(abs0) })
    }
    return out
  }
  // 第 64 条：大补丁先拒，上限和理由同 fishFileBlock
  const dikePatchTooBig = (exec, args) => {
    if ([exec?.arguments, args.input, args.patch].some((x) => typeof x === 'string' && x.length > FISH_PATCH_MAX)) return FISH_PATCH_TOO_LONG
    const lists = [fishPatchPaths(args.input), fishPatchPaths(args.patch), typeof exec?.arguments === 'string' ? fishPatchPaths(exec.arguments) : []]
    if (lists.some((x) => (x.heads ?? 0) > FISH_PATCH_HEADS_MAX)) return FISH_PATCH_TOO_MANY
    return undefined
  }
  const dikePathIn = (abs, dir) => {
    if (typeof dir !== 'string' || dir === '') return false
    const rd = fishRealish(resolve(dir))
    return samePath(abs, rd) || isInside(abs, rd)
  }

  const dikeGuard = (exec) => {
    const agent = exec?.agent
    const inHer = inFishWorkspace(agent)
    const inHelper = watchHelperBusy(agent) || helperSide(agent)
    if (!inHer && !inHelper) return undefined
    const tool = String(exec?.name ?? '')
    let args = exec?.arguments
    if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
    if (args === null || typeof args !== 'object') args = {}
    const cwd = agentCwd(agent)

    if (DIKE_EXEC_TOOLS.has(tool) && (inHer || watchHelperBusy(agent))) {
      const cmd = Object.entries(args).filter(([k]) => !/^(?:description|reason|title)$/i.test(k)).map(([, v]) => String(v ?? '')).join('\n')
      if (DIKE_SHELL_ALWAYS_RE.some((re) => re.test(cmd))) {
        status.dike.offLimitsRefused += 1
        statusDirty = true
        return FISH_FILE_REASON
      }
    }
    if (DIKE_WRITE_TOOLS.has(tool) || DIKE_READ_FILE_TOOLS.has(tool)) {
      if (tool === 'apply_patch') {
        const big = dikePatchTooBig(exec, args)
        if (big !== undefined) {
          status.fishFileBlocked = (status.fishFileBlocked ?? 0) + 1
          statusDirty = true
          return big
        }
      }
      const resolved = dikeResolveArgPaths(exec, args, cwd)
      let alwaysReal = null // 第 64 条：这几个目录的 realpath 这次 guard 只算一遍
      for (const { abs } of resolved) {
        if (alwaysReal === null) alwaysReal = DIKE_ALWAYS_DIRS().filter((d) => typeof d === 'string' && d !== '').map((d) => fishRealish(resolve(d)))
        if (alwaysReal.some((rd) => samePath(abs, rd) || isInside(abs, rd))) {
          status.dike.offLimitsRefused += 1
          statusDirty = true
          return FISH_FILE_REASON
        }
        if (samePath(abs, fishRealish(FISH_PEOPLE_FILE)) && !FISH_READ_TOOLS.has(tool)) {
          status.dike.offLimitsRefused += 1
          statusDirty = true
          return FISH_PEOPLE_WRITE_REASON
        }
        if (inHelper && watchHelperBusy(agent)) {
          if (samePath(abs, fishRealish(FISH_SELF_DOC)) && !FISH_READ_TOOLS.has(tool)) return FISH_IDENTITY_WRITE_REASON
          if (samePath(abs, fishRealish(FISH_RULES_FILE)) && !FISH_READ_TOOLS.has(tool)) return FISH_RULES_WRITE_REASON
          const inSt = dikePathIn(abs, FISH_STATE_ROOT)
          const inHm = dikePathIn(abs, FISH_HOME)
          if (inSt && !inHm) {
            status.dike.offLimitsRefused += 1
            statusDirty = true
            return FISH_FILE_REASON
          }
        }
      }
    }

    if (!dikeIsNonOwner(agent)) return undefined
    const sid = String(agent?.session?.id ?? '')
    const singleChat = dikeTurnSingleChat(sid)

    if (tool === QQ_HISTORY_TOOL) {
      const rawChat = typeof args.chat === 'string' ? args.chat.trim() : ''
      if (rawChat === '') {
        status.dike.qqHistoryRefused += 1
        statusDirty = true
        return '这一轮有别人的话，qq_history 只翻当前这一个聊天的记录，不列全部群和好友。'
      }
      const norm = rawChat.startsWith('qq:') ? rawChat : (/^(?:group|private):\d{5,12}$/.test(rawChat) ? `qq:${rawChat}` : '')
      if (singleChat === null || norm === '' || norm !== singleChat) {
        status.dike.qqHistoryRefused += 1
        statusDirty = true
        return '这一轮有别人的话（或混了不止一个聊天），qq_history 只能翻当前这一个聊天自己的记录。'
      }
    }

    if (tool === HELPER_TOOL) {
      status.dike.nonOwnerHelperRefused += 1
      statusDirty = true
      return `这一轮有别人的话，帮手先不接；${OWNER()}的轮或你自己的一轮再叫帮手。`
    }

    if (DIKE_EXEC_TOOLS.has(tool)) {
      const cmd = Object.entries(args).filter(([k]) => !/^(?:description|reason|title)$/i.test(k)).map(([, v]) => String(v ?? '')).join('\n')
      if (/群信箱/.test(cmd)) {
        status.groupInbox.editRefused += 1
        status.dike.nonOwnerWriteRefused += 1
        statusDirty = true
        return inboxEditRefusedText()
      }
      if (DIKE_LOOPBACK_CLIENT_RE.test(cmd) && DIKE_LOOPBACK_TARGET_RE.test(cmd)) {
        status.dike.loopbackHttpRefused += 1
        statusDirty = true
        return '这一轮有别人的话，命令行里不访问本机回环服务。'
      }
      if (DIKE_SHELL_NONOWNER_RE.some((re) => re.test(cmd)) || !isAbsolute(String(cwd ?? '')) || dikePathIn(fishRealish(resolve(String(cwd))), FISH_HOME)) {
        if (/\.md\b|cat\b|type\b|get-content\b|set-content\b|out-file\b|add-content\b|remove-item\b|copy-item\b|move-item\b|ri\b|rm\b|cp\b|mv\b|gc\b|sc\b|ac\b|>>|>|\.dsh|(?:billion|trillion)-context/i.test(cmd) || [...LB_PRIVATE_DIR_RES, ...DIKE_FISH_ROOT_RES].some((re) => re.test(cmd))) {
          status.dike.nonOwnerWriteRefused += 1
          statusDirty = true
          return '这一轮有别人的话，命令行里不读写你家目录的文件、归档和配置。'
        }
      }
    }

    if (DIKE_WRITE_TOOLS.has(tool) || DIKE_READ_FILE_TOOLS.has(tool)) {
      const resolved = dikeResolveArgPaths(exec, args, cwd)
      for (const { abs } of resolved) {
        if (DIKE_WRITE_TOOLS.has(tool)) {
          if (samePath(abs, fishRealish(INBOX_FILE)) || samePath(abs, fishRealish(INBOX_OLD_FILE)) || samePath(abs, fishRealish(INBOX_SEEN_FILE))) {
            status.groupInbox.editRefused += 1
            status.dike.nonOwnerWriteRefused += 1
            statusDirty = true
            return inboxEditRefusedText()
          }
          if (dikePathIn(abs, FISH_HOME) || dikePathIn(abs, DSH_HOME) || dikePathIn(abs, FISH_STATE_ROOT) || DIKE_BC_CONFIG_DIRS.some((d) => dikePathIn(abs, d))) {
            status.dike.nonOwnerWriteRefused += 1
            statusDirty = true
            return `这一轮有别人的话，不改你家目录和配置里的文件；${OWNER()}的轮或你自己的轮再改。`
          }
        }
        if (DIKE_READ_FILE_TOOLS.has(tool)) {
          if (dikePathIn(abs, FISH_HOME)) {
            status.dike.nonOwnerReadRefused += 1
            statusDirty = true
            return '这一轮有别人的话，不读你家目录里的私密文档；没读到不等于没有。'
          }
          if (LB_PRIVATE_DIRS.some((d) => dikePathIn(abs, d)) || DIKE_BC_CONFIG_DIRS.some((d) => dikePathIn(abs, d))) {
            status.dike.nonOwnerReadRefused += 1
            statusDirty = true
            return '这一轮有别人的话，这个目录不开；没读到不等于没有。'
          }
          if (dikePathIn(abs, DIKE_ATTACHMENTS_DIR)) {
            const bn = basename(abs).toLowerCase()
            const fullLow = abs.toLowerCase()
            if (!dikeState.turnAttachments.has(bn) && !dikeState.turnAttachments.has(fullLow)) {
              status.dike.nonOwnerMediaRefused += 1
              statusDirty = true
              return '这一轮有别人的话，不是这一轮发进来的桌面附件不开。'
            }
          }
          if (fishMediaImage(tool, abs)) {
            status.dike.nonOwnerMediaRefused += 1
            statusDirty = true
            return '这张图在私人媒体目录里。这一轮还有其他人在场，等只有私聊消息时再看。'
          }
          if (tool === 'read_image' && (dikePathIn(abs, ONEBOT_MEDIA_DIR) || dikePathIn(abs, DOUBAO_OUT))) {
            const bn = basename(abs).toLowerCase()
            const chatSet = singleChat !== null ? gateTable.media.get(singleChat) : undefined
            const inChat = (chatSet instanceof Set && chatSet.has(bn)) || dikeState.turnAttachments.has(bn)
            if (!inChat) {
              status.dike.nonOwnerMediaRefused += 1
              statusDirty = true
              return '这一轮还有其他人在场，别的聊天或来路不明的图不能打开。私聊的旧图等只有私聊消息时再看。'
            }
          }
        }
      }
    }
    return undefined
  }

  // 4) v2-P4 确定性事项卡（local-bridge.cards-p4.json）
  const P4_CAT_REV_RE = /([^。！？!?\n]{0,40}?(?:改到|挪到|推迟到|延后到|提前到|取消了?|不去了|不做了|不用做了|算了不做|先不做|已经做完|做完了|弄完了|办完了)[^。！？!?\n]{0,36})/
  const p4OutsiderOwnerRe = lbDynRe(() => `(?:${OWNER_ALT()})`, '')
  const P4_OUTSIDER_ACT_RE = /(?:改到|挪到|推迟|延后|取消|不去|不做|不用|说她|让我转告|托我带话|替她带话|约好|待办|日程)/
  let cardsP4State = (() => {
    try {
      const s = JSON.parse(readFileSync(CARDS_P4_STATE_FILE, 'utf8'))
      return { lastOn: s?.lastOn === true }
    } catch { return { lastOn: false } }
  })()
  const saveCardsP4State = () => {
    try {
      const tmp = `${CARDS_P4_STATE_FILE}.tmp-${process.pid}`
      writeFileSync(tmp, JSON.stringify(cardsP4State), 'utf8')
      renameSync(tmp, CARDS_P4_STATE_FILE)
    } catch { /* ignore*/ }
  }
  const cardsP4ReadSwitch = () => {
    let on = false
    try {
      if (existsSync(CARDS_P4_FILE)) {
        const j = JSON.parse(readFileSync(CARDS_P4_FILE, 'utf8'))
        if (j && typeof j === 'object' && !Array.isArray(j) && j.on === true) on = true
      }
    } catch { on = false }
    status.cardsP4.state = on ? 'on' : 'off'
    if (cardsP4State.lastOn === true && on === false) {
      cardsP4State.lastOn = false
      saveCardsP4State()
      status.cardsP4.superseded += 1
      statusDirty = true
      const sc = ctx.get?.('sessionController')
      const sid = mainSessionId()
      if (typeof sc?.prompt === 'function' && sid !== null) {
        void sc.prompt(
          {
            requestId: `sys-card-p4-off-${Date.now()}`,
            sessionId: sid,
            mode: 'queue',
            content: [{ type: 'text', text: '（事项卡已停用，之前附过的待办状态候选不再作准，以你的便条为准。）' }],
          },
          AbortSignal.timeout(30_000),
        ).catch(() => {})
      }
    } else if (cardsP4State.lastOn === false && on === true) {
      cardsP4State.lastOn = true
      saveCardsP4State()
    }
    return on
  }
  const cardsP4NoteFor = ({ channel, chat, text, role, others, inbox }) => {
    if (inbox || !cardsP4ReadSwitch()) return ''
    const own = qqOwnText(text).replace(/\s+/g, ' ').trim()
    if (own === '') return ''
    const isPureOwner = role === 'admin' && !others && ((channel === 'qq' && chat === REACH_CHAT) || (channel === 'claude' && chat === 'desk'))
    if (isPureOwner) {
      const m = P4_CAT_REV_RE.exec(own)
      if (m === null) return ''
      const clause = [...m[1].trim()].slice(0, 60).join('')
      const card = `（事项卡：${OWNER()}刚提到「${clause}」——程序按原话整理的待办状态候选，以你的便条为准。）`
      status.cardsP4.ownerRevision += 1
      statusDirty = true
      return [...card].length <= 120 ? card : [...card].slice(0, 119).join('') + '）'
    }
    if (role !== 'admin' || others || String(chat).startsWith('group:')) {
      if (p4OutsiderOwnerRe.test(own) && P4_OUTSIDER_ACT_RE.test(own)) {
        status.cardsP4.outsiderPending += 1
        statusDirty = true
        return `（待${OWNER()}确认：这句只算待${OWNER()}确认，${OWNER()}确认之前原约不算取消；${OWNER()}本人在私聊里没这样说过；见到${OWNER()}时问一句。）`
      }
    }
    return ''
  }

  // 5) v2-P2 assembleView 只读影子审计（llm/stream 调用，严格零改写）
  const dikeAuditAssembleView = (options, hers) => {
    try {
      if (!hers || options?.purpose) return
      const sid = String(options?.sessionId ?? '')
      const g = AUD.turnGate(AUD.turnOf(gateTable, sid), AUD.POLICY_DEFAULT)
      const isOwnerOpen = g.cls === 'open' && !g.uncertain && !g.lost
      const key = `${sid}|aud:${isOwnerOpen ? 'owner' : `${g.cls}:${g.single ?? 'multi'}`}`
      status.assembleView.checked += 1
      status.assembleView.lastKey = key
      if (isOwnerOpen) {
        status.assembleView.ownerTurns += 1
        return
      }
      status.assembleView.nonOwnerTurns += 1
      const msgs = Array.isArray(options?.messages) ? options.messages : []
      let wouldFilter = 0
      const ownerNeedle = `qq:${REACH_CHAT}`
      for (const m of msgs) {
        const blocks = Array.isArray(m?.content) ? m.content : []
        let priv = false
        for (const b of blocks) {
          const t = typeof b?.text === 'string' ? b.text : ''
          if (t.includes(FISH_DESK_LABEL) || t.includes(ownerNeedle)) { priv = true; break }
          if (b?.type === 'tool-call' && (b.name === 'her_diary' || b.name === 'her_people')) { priv = true; break }
        }
        if (priv) wouldFilter += 1
      }
      status.assembleView.wouldFilterMessages += wouldFilter
      statusDirty = true
    } catch { /* 影子审计绝不影响主链*/ }
  }

  // 6) D-03 常驻时间目录（local-bridge.directory.json，按 03:00 日界每天最多刷一次，<=1,000 字，纯日期与条数，零私人名词）
  let lbSqliteMod = undefined
  const lbLoadSqlite = () => {
    if (lbSqliteMod !== undefined) return lbSqliteMod
    try { lbSqliteMod = createRequire(import.meta.url)('node:sqlite') } catch { lbSqliteMod = null }
    return lbSqliteMod
  }
  const lbFactDbDefault = () => (process.env.DSH_FISH_DREAM_DIR ? join(process.env.DSH_FISH_DREAM_DIR, 'fact.db') : stateFile('local-bridge.fact.db'))
  let dirSwCache = { sig: '', on: false, plinthTools: false, factDb: '' }
  const directorySwitchCfg = () => {
    let st
    try { st = statSync(DIRECTORY_SWITCH_FILE) } catch {
      dirSwCache = { sig: 'none', on: false, plinthTools: false, factDb: '' }
      status.directory.state = 'off'
      return dirSwCache
    }
    const sig = `${st.mtimeMs}:${st.size}`
    if (sig === dirSwCache.sig) return dirSwCache
    let on = false
    let plinthTools = false
    let factDb = ''
    try {
      const j = JSON.parse(readFileSync(DIRECTORY_SWITCH_FILE, 'utf8'))
      if (j && typeof j === 'object' && !Array.isArray(j) && j.on === true) {
        on = true
        plinthTools = j.plinthTools === true
        if (j.useFactDb === true) factDb = lbFactDbDefault()
        else if (typeof j.factDb === 'string' && isAbsolute(j.factDb)) factDb = resolve(j.factDb)
      }
    } catch { on = false; plinthTools = false; factDb = '' }
    dirSwCache = { sig, on, plinthTools, factDb }
    status.directory.state = on ? 'on' : 'off'
    statusDirty = true
    return dirSwCache
  }
  const directorySwitchOn = () => directorySwitchCfg().on

  let dirMemCache = (() => {
    try {
      const c = JSON.parse(readFileSync(DIRECTORY_CACHE_FILE, 'utf8'))
      if (c && typeof c.day === 'string' && typeof c.text === 'string') return c
    } catch { /* ignore*/ }
    return { day: '', text: '' }
  })()

  const lbIsNoteDormant = (n, day, dayMs, nshowSeen, nshowCounts) => {
    if (!n || typeof n !== 'object') return false
    if (n.status && n.status !== 'open') return false
    if (n.dormant === true) return true
    const dueStr = typeof n.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.due.trim())
      ? n.due.trim()
      : (typeof n.when === 'string' ? n.when.trim() : '')
    if (dueStr !== '' || (typeof n.waiting === 'string' && n.waiting.trim() !== '') || n.waiting === true) return false
    const progLast = Array.isArray(n.progress) && n.progress.length > 0 ? n.progress[n.progress.length - 1]?.at : ''
    const stamps = [n.created, n.revisedAt, progLast, n.closedAt, n.updatedAt, n.createdAt]
      .map((s) => Date.parse(String(s ?? '')))
      .filter((ms) => Number.isFinite(ms))
    if (stamps.length === 0) return false
    const touchedMs = Math.max(...stamps)
    if (dayMs - touchedMs < 14 * 86_400_000) return false
    const id = String(n.id ?? '').trim()
    const nudges = nshowCounts instanceof Map && nshowCounts.has(id)
      ? nshowCounts.get(id)
      : Number(n.nudgeCount ?? 0)
    if (!Number.isFinite(nudges) || nudges < 2) return false
    const lastSeenDay = nshowSeen instanceof Map ? (nshowSeen.get(id) ?? '') : ''
    if (lastSeenDay !== '') {
      const touchedDay = localDay(new Date(touchedMs))
      if (touchedDay > lastSeenDay) return false
    }
    return true
  }

  const buildDirectoryText = (day) => {
    const cfg = directorySwitchCfg()
    const fmtNum = (n) => Number(n || 0).toLocaleString('en-US')
    const dayMs = Date.parse(`${day}T12:00:00Z`) || Date.now()
    let evCount = 0
    let evFirst = ''
    let evLast = ''
    const nshowDaysById = new Map()
    const nshowLastSeen = new Map()
    try {
      const evFile = join(FISH_STATE_ROOT, 'events.jsonl')
      if (existsSync(evFile)) {
        const raw = readFileSync(evFile, 'utf8')
        for (const line of raw.split('\n')) {
          const s = line.trim()
          if (!s) continue
          const mTs = /"ts"\s*:\s*"(\d{4}-\d{2}-\d{2})/.exec(s)
          const mType = /"type"\s*:\s*"([^"]+)"/.exec(s)
          if (mType && mType[1] !== 'meta') {
            evCount += 1
            if (mTs) {
              if (evFirst === '' || mTs[1] < evFirst) evFirst = mTs[1]
              if (evLast === '' || mTs[1] > evLast) evLast = mTs[1]
            }
          } else if (s.includes('nshow:')) {
            const mShow = /"text"\s*:\s*"nshow:([^\s"\\]+)\s+(\d{4}-\d{2}-\d{2})"/.exec(s)
            if (mShow) {
              const nid = mShow[1]
              const nday = mShow[2]
              let set = nshowDaysById.get(nid)
              if (!set) { set = new Set(); nshowDaysById.set(nid, set) }
              set.add(nday)
              const prev = nshowLastSeen.get(nid)
              if (!prev || nday > prev) nshowLastSeen.set(nid, nday)
            }
          }
        }
      }
    } catch { /* ignore*/ }
    const nshowCounts = new Map()
    for (const [nid, days] of nshowDaysById) nshowCounts.set(nid, days.size)
    let diaryCount = 0
    let diaryFirst = ''
    let diaryLast = ''
    try {
      const dDir = join(FISH_STATE_ROOT, 'diary')
      if (existsSync(dDir)) {
        const ds = readdirSync(dDir).map((f) => /^(\d{4}-\d{2}-\d{2})\.md$/.exec(f)?.[1]).filter(Boolean).sort()
        diaryCount = ds.length
        if (ds.length > 0) { diaryFirst = ds[0]; diaryLast = ds[ds.length - 1] }
      }
    } catch { /* ignore*/ }
    let openNotes = 0
    let dormantNotes = 0
    try {
      const nf = join(FISH_STATE_ROOT, 'notes.json')
      if (existsSync(nf)) {
        const ns = JSON.parse(readFileSync(nf, 'utf8'))
        if (Array.isArray(ns)) {
          for (const x of ns) {
            if (x?.status && x.status !== 'open') continue
            if (lbIsNoteDormant(x, day, dayMs, nshowLastSeen, nshowCounts)) dormantNotes += 1
            else openNotes += 1
          }
        }
      }
    } catch { /* ignore*/ }
    let lifeFirst = ''
    let lifeLast = ''
    try {
      if (existsSync(LIFE_RECORD)) {
        const lr = readFileSync(LIFE_RECORD, 'utf8')
        const hs = [...lr.matchAll(/^## (\d{4}-\d{2}-\d{2})\b/gm)].map((m) => m[1]).sort()
        if (hs.length > 0) { lifeFirst = hs[0]; lifeLast = hs[hs.length - 1] }
      }
    } catch { /* ignore*/ }
    let factCount = 0
    let factFirst = ''
    let factLast = ''
    if (cfg.factDb !== '' && !DIKE_BACKUPS_RE.test(cfg.factDb)) {
      const sq = lbLoadSqlite()
      if (sq?.DatabaseSync) {
        let db = null
        try {
          const lst = lstatSync(cfg.factDb)
          if (lst.isFile() && !lst.isSymbolicLink() && lst.nlink <= 1) {
            db = new sq.DatabaseSync(cfg.factDb, { readOnly: true })
            db.exec('PRAGMA busy_timeout = 5000;')
            const r = db.prepare('SELECT COUNT(*) AS n, MIN(day_key) AS d0, MAX(day_key) AS d1 FROM facts WHERE tombstoned = 0').get()
            factCount = Number(r?.n ?? 0)
            factFirst = typeof r?.d0 === 'string' ? r.d0 : ''
            factLast = typeof r?.d1 === 'string' ? r.d1 : ''
          }
        } catch { /* ignore*/ } finally {
          try { db?.close() } catch { /* ignore*/ }
        }
      }
    }

    const lines = [
      '## 你的时间目录（每天凌晨更新一次）',
      `- 今天日界：${day}。`,
      evCount > 0
        ? `- 事件流（her_recall）：${evFirst} 至 ${evLast}，共 ${fmtNum(evCount)} 条经历与判断。`
        : '- 事件流（her_recall）：当前还没有记录。',
      diaryCount > 0
        ? `- 日记本（her_diary）：${diaryFirst} 至 ${diaryLast}，共 ${fmtNum(diaryCount)} 篇。`
        : '- 日记本（her_diary）：当前还没有写过。',
      dormantNotes > 0
        ? `- 待办便条（her_note）：当前活跃 ${fmtNum(openNotes)} 张（另有 ${fmtNum(dormantNotes)} 张静置，her_note 传 filter:'dormant' 可看）。`
        : `- 待办便条（her_note）：当前开着 ${fmtNum(openNotes)} 张。`,
      ...(factCount > 0 ? [`- 事实库（context_search / context_query）：${factFirst} 至 ${factLast}，共 ${fmtNum(factCount)} 条原话与事件。`] : []),
      ...(lifeFirst !== '' ? [`- 合流前旧对话（从前的日子.md，用 read 读）：${lifeFirst} 至 ${lifeLast}。`] : []),
      cfg.plinthTools || factCount > 0
        ? '- 跨段原话与统计：用 context_search 按词找原话或传 aroundRef 看前后脉络，用 context_query 在当轮只读快照上跑 SELECT SQL 做计数、间隔天数与跨表核对；折起的历史用 search_context / decompress，QQ 各处用 qq_history。'
        : '- 这条对话里折起的过去与近期原话：用 search_context 按词或整句找，大块用 decompress 看子块目录或传 offset / limit 翻页；QQ 各处聊天原话用 qq_history 翻。',
    ]
    const full = lines.join('\n')
    return [...full].length <= DIRECTORY_MAX_CHARS ? full : [...full].slice(0, DIRECTORY_MAX_CHARS - 1).join('') + '…'
  }

  const directorySectionText = (now = Date.now()) => {
    if (!directorySwitchOn()) return null
    const day = nightDay(now)
    if (dirMemCache.day !== day || dirMemCache.text === '') {
      const text = buildDirectoryText(day)
      dirMemCache = { day, text }
      status.directory.refreshed += 1
      status.directory.day = day
      status.directory.chars = [...text].length
      statusDirty = true
      try {
        const tmp = `${DIRECTORY_CACHE_FILE}.tmp-${process.pid}`
        writeFileSync(tmp, JSON.stringify(dirMemCache), 'utf8')
        renameSync(tmp, DIRECTORY_CACHE_FILE)
      } catch { /* ignore*/ }
    }
    return dirMemCache.text
  }

  const DIRECTORY_COMPRESS_NUDGE = '（顺手提醒：最近对话攒得比较长了，这会儿没人催，有空可以把前面已经用完的工具输出和闲话用 compress 收一收。）'
  const directoryWakeCompressLine = () => {
    if (!directorySwitchOn() || lastMainInputTokens < DIRECTORY_NUDGE_TOKENS) return ''
    status.directory.wakeNudges += 1
    statusDirty = true
    return DIRECTORY_COMPRESS_NUDGE
  }

  // 7) D-05 / 第 70 条：答前递旧话（local-bridge.offer.json：off / dry / on；优先读私密原话池 + 单双字倒排，不在则回退 events.jsonl）
  const OFFER_STOP_UNI = new Set([...'的了是我你\u4ed6她它们吗呢吧啊呀哦噢喔哈嘿嗯唔呐啦嘛么呗哇诶欸嗷喵在有就不也都还又很这那和跟与及或而但一个着过把被给让对于之以为得地呃哎唉嘻呵嗨'])
  const OFFER_STOP_BI = new Set([
    '什么', '怎么', '这个', '那个', '这样', '那样', '这么', '那么', '就是', '不是', '还是', '可以', '没有', '一个', '一下', '一样',
    '我们', '你们', '\u4ed6们', '她们', '自己', '知道', '觉得', '因为', '所以', '但是', '然后', '如果', '已经', '的话', '是不', '有点',
    '一点', '这种', '那种', '时候', '的时', '了吗', '了吧', '是吗', '的吗', '好的', '嗯嗯', '哈哈', '喵喵',
    '私聊', '醒一', '一醒', '引用', '合并', '并转', '转发', '桌面', '戳一', '一戳', '图片', '表情', '情包', '卡片', '教学', '学模', '模式',
  ])
  const OFFER_STOP_WORD = new Set(['qq', 'user', 'message', 'nickname', 'mid', 'private', 'group', 'desk', 'http', 'https', 'www', 'com', 'cn',
    'html', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'media', 'onebot'])
  const offerIsCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)
  const offerNormText = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/gu, '')

  const offerLatencies = []
  const offerRecordMs = (ms) => {
    const r = Math.round(ms * 100) / 100
    status.offer.lastMs = r
    offerLatencies.push(r)
    if (offerLatencies.length > 200) offerLatencies.shift()
    const sorted = [...offerLatencies].sort((a, b) => a - b)
    status.offer.p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(offerLatencies.length * 0.95))] ?? r
  }
  const OFFER_ANAPHORA_CUE = /(?:老样子|跟上次一样|和上次一样|上次那|之前那|前阵子那|那件事|那个事|还是那样|还是老毛病|又犯了|好点没|好些了没|那个怎么样|后来呢|办得怎样|定下来没|改到哪天|还算数|还去吗|还是有点|老地方|按之前说的)/
  const RESIDENT_MAP_FILE = stateFile('local-bridge.resident-map.json')
  const lbOwnerOnlyReaders = (raw) => {
    let arr = raw
    if (typeof raw === 'string') { try { arr = JSON.parse(raw) } catch { return false } }
    return Array.isArray(arr)
      && arr.length > 0
      && arr.every((r) => r === 'fish' || r === 'owner' || r === 'cat')
      && arr.some((r) => r === 'owner' || r === 'cat')
  }
  const offerSwitch = () => {
    try {
      if (!existsSync(OFFER_SWITCH_FILE)) { status.offer.mode = 'off'; return { mode: 'off', minScore: OFFER_MIN_SCORE, tokenizer: 'unibi', factDb: '', stateAnchors: false } }
      const j = JSON.parse(readFileSync(OFFER_SWITCH_FILE, 'utf8'))
      const m = j?.mode === 'on' ? 'on' : j?.mode === 'dry' ? 'dry' : 'off'
      const minScore = typeof j?.minScore === 'number' && Number.isFinite(j.minScore) && j.minScore > 0 ? j.minScore : OFFER_MIN_SCORE
      const tokenizer = j?.tokenizer === 'bigram' ? 'bigram' : 'unibi'
      let factDb = ''
      if (j?.useFactDb === true) factDb = lbFactDbDefault()
      else if (typeof j?.factDb === 'string' && isAbsolute(j.factDb)) factDb = resolve(j.factDb)
      const stateAnchors = j?.stateAnchors === true || (j?.stateAnchors !== false && factDb !== '')
      status.offer.mode = m
      return { mode: m, minScore, tokenizer, factDb, stateAnchors }
    } catch {
      status.offer.mode = 'off'
      return { mode: 'off', minScore: OFFER_MIN_SCORE, tokenizer: 'unibi', factDb: '', stateAnchors: false }
    }
  }
  const OFFER_STOPWORDS_RE = new RegExp('^(?:什么|怎么|这个|那个|一个|可以|不是|没有|就是|还是|因为|所以|如果|但是|我们|你们|\u4ed6们|她们)$')
  const offerTokensBigram = (text) => {
    const s = String(text ?? '').normalize('NFKC').toLowerCase()
    const out = []
    const hanSeqs = s.match(/[\u4e00-\u9fff]{2,}/g) ?? []
    for (const seq of hanSeqs) {
      const chars = [...seq]
      for (let i = 0; i < chars.length - 1; i += 1) out.push(chars[i] + chars[i + 1])
    }
    const words = s.match(/[a-z0-9_.-]{3,}/g) ?? []
    for (const w of words) out.push(w)
    return out.filter((tok) => !OFFER_STOPWORDS_RE.test(tok))
  }
  const offerTokensUniBi = (text) => {
    const s = String(text ?? '').normalize('NFKC').toLowerCase()
    const out = []
    const cps = [...s]
    let i = 0
    while (i < cps.length) {
      const c = cps[i].codePointAt(0)
      if (offerIsCjk(c)) {
        let j = i
        while (j < cps.length && offerIsCjk(cps[j].codePointAt(0))) j++
        for (let k = i; k < j; k++) {
          const u = cps[k]
          if (!OFFER_STOP_UNI.has(u)) out.push(u)
          if (k > i) {
            const bg = cps[k - 1] + u
            if (!OFFER_STOP_BI.has(bg)) out.push(bg)
          }
        }
        i = j
        continue
      }
      if (/[\p{L}\p{M}\p{N}]/u.test(cps[i])) {
        let j = i
        while (j < cps.length && !offerIsCjk(cps[j].codePointAt(0)) && /[\p{L}\p{M}\p{N}]/u.test(cps[j])) j++
        const w = cps.slice(i, j).join('')
        if (/\p{L}/u.test(w) && [...w].length >= 2 && !OFFER_STOP_WORD.has(w)) out.push(`w:${w}`)
        i = j
        continue
      }
      i++
    }
    return out
  }
  const offerTokens = (text, tokenizer = 'unibi') => (tokenizer === 'bigram' ? offerTokensBigram(text) : offerTokensUniBi(text))

  const OFFER_CORPUS_TAIL_BYTES = 512 * 1024
  const OFFER_FTS_NOISE_WORDS = [
    '是什么时候', '什么时候', '为什么', '叫什么', '是什么', '怎么样', '有没有', '是不是', '多少钱', '哪一天', '多少次', '几次',
    '还记得', '记得吗', '来着', '上次', '之前', '那次', '那个', '这个', '多久', '多少', '怎么', '什么', '哪个', '哪些', '哪里', '哪儿', '哪天',
  ]
  const offerIsFtsCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0xf900 && c <= 0xfaff)
  const offerIsAsciiAlnum = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)
  const offerSafeHex12 = (seed) => createHash('sha256').update(String(seed ?? ''), 'utf8').digest('hex').slice(0, 12)
    .replace(/(\d{4})(\d)/g, (_, pre, d) => pre + 'abcdef'[Number(d) % 6])
  const offerScrubVisibleId = (rawId) => {
    const s = String(rawId ?? '').trim()
    if (s === '') return ''
    if (/^qq:(?:group|private):h[0-9a-f]{16}$/i.test(s)) return s.toLowerCase()
    if (/(?:rt:)?qq:(?:group|private):\d{5,}/i.test(s) || /\d{6,}/.test(s)) {
      return `ref_${offerSafeHex12(s)}`
    }
    return s
  }
  const offerReadTailUtf8 = (fp, size, maxBytes = OFFER_CORPUS_TAIL_BYTES) => {
    if (!(size > maxBytes)) return readFileSync(fp, 'utf8')
    let fd = null
    try {
      fd = openSync(fp, 'r')
      const buf = Buffer.allocUnsafe(maxBytes)
      const n = readSync(fd, buf, 0, maxBytes, size - maxBytes)
      const raw = buf.subarray(0, Math.max(0, n)).toString('utf8')
      const nl = raw.indexOf('\n')
      return nl >= 0 ? raw.slice(nl + 1) : raw
    } finally {
      if (fd !== null) { try { closeSync(fd) } catch { /* ignore*/ } }
    }
  }
  const offerBuildFtsGrams = (rawText, tokenizer = 'unibi') => {
    const raw = String(rawText ?? '').normalize('NFKC').toLowerCase().trim()
    if (raw === '') return { primary: [], uni: [] }
    let cleaned = raw
    if ([...cleaned].length >= 5) {
      for (const nw of OFFER_FTS_NOISE_WORDS) cleaned = cleaned.split(nw).join(' ')
    }
    const extractFrom = (src) => {
      const primary = []
      const uni = []
      const seenP = new Set()
      const seenU = new Set()
      const addP = (g) => { if (!seenP.has(g)) { seenP.add(g); primary.push(g) } }
      const addU = (g) => { if (!seenU.has(g)) { seenU.add(g); uni.push(g) } }
      let i = 0
      while (i < src.length) {
        const c = src.charCodeAt(i)
        if (offerIsFtsCjk(c)) {
          let j = i
          while (j < src.length && offerIsFtsCjk(src.charCodeAt(j))) j++
          const len = j - i
          let runBi = 0
          for (let k = i; k < j; k++) {
            const ch = src[k]
            const h1 = src.charCodeAt(k).toString(16)
            if (!OFFER_STOP_UNI.has(ch)) addU(`u${h1}`)
            if (k + 1 < j) {
              const bg = ch + src[k + 1]
              if (!OFFER_STOP_BI.has(bg)) {
                const h2 = src.charCodeAt(k + 1).toString(16)
                addP(`b${h1}_${h2}`)
                runBi += 1
              }
            }
          }
          if (tokenizer !== 'bigram' && (len === 1 || runBi === 0)) {
            for (let k = i; k < j; k++) {
              const ch = src[k]
              if (!OFFER_STOP_UNI.has(ch)) addP(`u${src.charCodeAt(k).toString(16)}`)
            }
          }
          i = j
          continue
        }
        if (offerIsAsciiAlnum(c)) {
          let j = i
          while (j < src.length && (offerIsAsciiAlnum(src.charCodeAt(j)) || src.charCodeAt(j) === 0x5f || src.charCodeAt(j) === 0x2d)) j++
          const word = src.slice(i, j).replace(/^[-_]+|[-_]+$/g, '')
          const flat = word.replace(/[-_]/g, '')
          if (flat.length >= 2 && /[a-z0-9]/.test(flat) && !OFFER_STOP_WORD.has(flat)) {
            addP(`w_${flat}`)
          }
          i = j
          continue
        }
        i++
      }
      return { primary, uni }
    }
    let res = extractFrom(cleaned)
    if (res.primary.length === 0 && res.uni.length === 0 && cleaned !== raw) {
      res = extractFrom(raw)
    }
    return {
      primary: res.primary.slice(0, 16),
      uni: tokenizer === 'bigram' ? [] : res.uni.slice(0, 12),
    }
  }

  let offerIdxCache = { sig: '', source: 'none', useFactDbFts: false, factDbPath: '', factCount: 0, overBudget: false, docs: [], postings: new Map(), avgDl: 1, anchors: [] }
  const offerSafeRegularStat = (fp) => {
    try {
      if (typeof fp !== 'string' || fp === '' || DIKE_BACKUPS_RE.test(fp)) return null
      const lst = lstatSync(fp)
      if (!lst.isFile() || lst.isSymbolicLink() || lst.nlink > 1) return null
      return lst
    } catch { return null }
  }
  const offerLoadIndex = (t0, tokenizer, factDbPath = '') => {
    const factSt = factDbPath !== '' ? offerSafeRegularStat(factDbPath) : null
    const factWalSt = factSt !== null ? offerSafeRegularStat(`${factDbPath}-wal`) : null
    const mapSt = offerSafeRegularStat(RESIDENT_MAP_FILE)
    const corpusSt = factSt === null ? offerSafeRegularStat(OFFER_CORPUS_FILE) : null
    const evFile = join(FISH_STATE_ROOT, 'events.jsonl')
    let evSt = null
    if (factSt === null) {
      try { evSt = statSync(evFile) } catch { evSt = null }
    }
    if (factSt === null && mapSt === null && corpusSt === null && evSt === null) {
      status.offer.source = 'none'
      status.offer.corpusDocs = 0
      return null
    }
    const sig = `${tokenizer}|f:${factSt ? `${factSt.mtimeMs}:${factSt.size}` : '0'}|fw:${factWalSt && factWalSt.size > 0 ? `${factWalSt.mtimeMs}:${factWalSt.size}` : '0'}|m:${mapSt ? `${mapSt.mtimeMs}:${mapSt.size}` : '0'}|c:${corpusSt ? `${corpusSt.mtimeMs}:${corpusSt.size}` : '0'}|e:${evSt ? `${evSt.mtimeMs}:${evSt.size}` : '0'}`
    if (sig === offerIdxCache.sig) {
      status.offer.source = offerIdxCache.source
      status.offer.corpusDocs = offerIdxCache.useFactDbFts ? offerIdxCache.factCount : offerIdxCache.docs.length
      return offerIdxCache.overBudget ? 'budget' : offerIdxCache
    }
    if (performance.now() - t0 > OFFER_BUDGET_MS) return 'budget'

    const docs = []
    const postings = new Map()
    const anchors = []
    const seenAnchorKeys = new Set()
    let totalDl = 0
    let maxCorpusTs = 0
    let usedCorpus = false
    let useFactDbFts = false
    let factCount = 0

    const pushAnchor = (kind, id, date, topic, summary) => {
      const tp = String(topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 24)
      const sm = String(summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
      if (tp === '' && sm === '') return
      const key = `${kind}|${tp}|${sm}`
      if (seenAnchorKeys.has(key)) return
      seenAnchorKeys.add(key)
      anchors.push({ kind, id: String(id ?? ''), date: String(date ?? ''), topic: tp, summary: sm, toks: new Set(offerTokens(`${tp} ${sm}`, tokenizer)) })
    }

    const pushDoc = (id, mid, tsMs, date, kind, text) => {
      const toks = offerTokens(text, tokenizer)
      if (toks.length === 0) return
      const tf = new Map()
      for (const tok of toks) tf.set(tok, (tf.get(tok) ?? 0) + 1)
      const dIdx = docs.length
      docs.push({ id, mid, tsMs, date, kind, text, norm: offerNormText(text), dl: toks.length })
      totalDl += toks.length
      for (const [tok, f] of tf) {
        let p = postings.get(tok)
        if (!p) { p = []; postings.set(tok, p) }
        p.push(dIdx, f)
      }
    }

    const cacheLegacyOverBudget = (fallbackSource) => {
      status.offer.source = fallbackSource
      status.offer.corpusDocs = 0
      offerIdxCache = { sig, source: fallbackSource, useFactDbFts: false, factDbPath: '', factCount: 0, overBudget: true, docs: [], postings: new Map(), avgDl: 1, anchors }
      return 'budget'
    }

    if (factSt !== null && factSt.size > 0) {
      const sq = lbLoadSqlite()
      if (sq?.DatabaseSync) {
        let db = null
        try {
          db = new sq.DatabaseSync(factDbPath, { readOnly: true })
          db.exec('PRAGMA busy_timeout = 50; PRAGMA query_only = ON;')
          let cRow = null
          try { cRow = db.prepare('SELECT COUNT(*) AS n FROM facts_fts_docsize').get() } catch { cRow = null }
          if (!cRow || !(Number(cRow.n) > 0)) {
            cRow = db.prepare('SELECT COUNT(*) AS n FROM facts WHERE tombstoned = 0').get()
          }
          factCount = Number(cRow?.n ?? 0)
          useFactDbFts = true
          try {
            const nRows = db.prepare("SELECT note_id, title, summary, status, dormant, updated_ts, readers_json FROM notes WHERE status = 'open' AND dormant = 0 AND superseded_by = '' ORDER BY updated_ts DESC LIMIT 8").all()
            for (const nr of nRows) {
              if (!lbOwnerOnlyReaders(nr.readers_json)) continue
              const dt = Number.isFinite(Number(nr.updated_ts)) && Number(nr.updated_ts) > 0 ? localDay(new Date(Number(nr.updated_ts))) : ''
              const nBody = [nr.title, nr.summary].filter((x) => typeof x === 'string' && x.trim() !== '').join('：')
              pushAnchor('便条', nr.note_id, dt, '', nBody)
            }
          } catch { /* ignore*/ }
          try {
            const bRows = db.prepare("SELECT belief_id, topic, body, verdict, ts, day_key, readers_json FROM beliefs WHERE tombstoned = 0 AND superseded_by = '' AND verdict NOT IN ('refuted', 'dropped') ORDER BY ts DESC LIMIT 8").all()
            for (const br of bRows) {
              if (!lbOwnerOnlyReaders(br.readers_json)) continue
              const dt = typeof br.day_key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(br.day_key)
                ? br.day_key
                : (Number.isFinite(Number(br.ts)) && Number(br.ts) > 0 ? localDay(new Date(Number(br.ts))) : '')
              pushAnchor('近况判断', br.belief_id, dt, br.topic, br.body)
            }
          } catch { /* ignore*/ }
        } catch { /* fallback to corpus*/ } finally {
          try { db?.close() } catch { /* ignore*/ }
        }
      }
    }

    if (mapSt !== null && mapSt.size > 0 && mapSt.size <= 32_768) {
      try {
        const mj = JSON.parse(readFileSync(RESIDENT_MAP_FILE, 'utf8'))
        for (const a of (Array.isArray(mj?.stateAnchors) ? mj.stateAnchors : []).slice(0, 12)) {
          if (!a || typeof a !== 'object') continue
          if (a.readers !== undefined && !lbOwnerOnlyReaders(a.readers)) continue
          pushAnchor(String(a.kind ?? '状态锚点'), a.id ?? '', a.date ?? '', a.topic ?? a.anchor ?? '', a.summary ?? a.text ?? '')
        }
      } catch { /* ignore*/ }
    }

    if (useFactDbFts) {
      status.offer.source = 'factdb'
      status.offer.corpusDocs = factCount
      offerIdxCache = { sig, source: 'factdb', useFactDbFts: true, factDbPath, factCount, overBudget: false, docs: [], postings: new Map(), avgDl: 1, anchors }
      return offerIdxCache
    }

    const fallbackCorpusSt = corpusSt ?? offerSafeRegularStat(OFFER_CORPUS_FILE)
    if (fallbackCorpusSt !== null && fallbackCorpusSt.size > 0) {
      let rawC = ''
      try { rawC = offerReadTailUtf8(OFFER_CORPUS_FILE, fallbackCorpusSt.size, OFFER_CORPUS_TAIL_BYTES) } catch { rawC = '' }
      for (const line of rawC.split('\n')) {
        if (performance.now() - t0 > OFFER_BUDGET_MS) return cacheLegacyOverBudget('corpus')
        const s = line.trim()
        if (!s) continue
        let row
        try { row = JSON.parse(s) } catch { continue }
        if (!row || typeof row !== 'object') continue
        const text = String(row.text ?? '').replace(/\s+/g, ' ').trim()
        if (text === '' || text.startsWith('diary:') || text.startsWith('letter:')) continue
        const tsMs = Number(row.tsMs)
        if (!Number.isFinite(tsMs) || tsMs <= 0) continue
        const spk = (row.speaker === 'owner' || row.speaker === 'cat') ? 'owner' : 'fish-say'
        const date = typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : localDay(new Date(tsMs))
        pushDoc(String(row.id ?? ''), String(row.mid ?? ''), tsMs, date, spk, text)
        if (tsMs > maxCorpusTs) maxCorpusTs = tsMs
        usedCorpus = true
      }
    }

    let fallbackEvSt = evSt
    if (fallbackEvSt === null) {
      try { fallbackEvSt = statSync(evFile) } catch { fallbackEvSt = null }
    }
    if (fallbackEvSt !== null) {
      let rawE = ''
      try { rawE = readFileSync(evFile, 'utf8') } catch { rawE = '' }
      for (const line of rawE.split('\n')) {
        if (performance.now() - t0 > OFFER_BUDGET_MS) return cacheLegacyOverBudget(usedCorpus ? 'corpus' : 'events')
        const s = line.trim()
        if (!s) continue
        let ev
        try { ev = JSON.parse(s) } catch { continue }
        if (!ev || typeof ev !== 'object') continue
        if (ev.type !== 'utterance' && ev.type !== 'heard' && ev.type !== 'revise') continue
        if (ev.type === 'heard' && ev.via === 'qq') continue
        if (ev.scene && String(ev.scene) !== 'private' && String(ev.scene) !== '') continue
        const text = String(ev.text ?? '').replace(/\s+/g, ' ').trim()
        if (text === '' || text.startsWith('diary:') || text.startsWith('letter:')) continue
        const tsMs = Date.parse(String(ev.ts ?? ''))
        if (!Number.isFinite(tsMs)) continue
        if (usedCorpus && tsMs <= maxCorpusTs) continue
        pushDoc(String(ev.id ?? ''), '', tsMs, localDay(new Date(tsMs)), ev.type === 'heard' ? 'owner' : 'fish-note', text)
      }
    }

    const source = usedCorpus ? 'corpus' : 'events'
    status.offer.source = source
    status.offer.corpusDocs = docs.length
    offerIdxCache = { sig, source, useFactDbFts: false, factDbPath: '', factCount: 0, overBudget: false, docs, postings, avgDl: docs.length > 0 ? totalDl / docs.length : 1, anchors }
    return offerIdxCache
  }

  const offerQueryFactDbFts = (idx, own, qToks, sw, tombIds, now, t0) => {
    const sq = lbLoadSqlite()
    if (!sq?.DatabaseSync || idx.factCount <= 0) return []
    const { primary, uni } = offerBuildFtsGrams(own, sw.tokenizer)
    const GRAM_SAFE_RE = /^(?:u[0-9a-f]{2,6}|b[0-9a-f]{2,6}_[0-9a-f]{2,6}|w_[a-z0-9]{1,64})$/
    const pGrams = primary.filter((g) => GRAM_SAFE_RE.test(g))
    const uGrams = uni.filter((g) => GRAM_SAFE_RE.test(g))
    if (pGrams.length === 0 && uGrams.length === 0) return []

    let db = null
    let rawRows = []
    const tombBlockedFacts = new Set()
    try {
      db = new sq.DatabaseSync(idx.factDbPath, { readOnly: true })
      db.exec('PRAGMA busy_timeout = 50; PRAGMA query_only = ON;')
      const probeStmt = db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM facts_fts WHERE facts_fts MATCH ? LIMIT 65)')
      const sqlOrdered = 'SELECT f.fact_id, f.ref_id, f.ts, f.day_key, f.speaker, f.body, f.readers_json, bm25(facts_fts) AS bm FROM facts_fts JOIN facts f ON f.rowid = facts_fts.rowid WHERE facts_fts MATCH ? AND f.tombstoned = 0 ORDER BY bm LIMIT 32'
      const sqlCapped = 'SELECT f.fact_id, f.ref_id, f.ts, f.day_key, f.speaker, f.body, f.readers_json, bm25(facts_fts) AS bm FROM facts_fts JOIN facts f ON f.rowid = facts_fts.rowid WHERE facts_fts MATCH ? AND f.tombstoned = 0 LIMIT 32'
      const runGroup = (grams) => {
        if (grams.length === 0) return []
        const selective = []
        const broad = []
        for (const g of grams) {
          if (performance.now() - t0 > OFFER_BUDGET_MS) return 'budget'
          const hitCount = Number(probeStmt.get(g)?.n ?? 0)
          if (hitCount > 0 && hitCount <= 64) selective.push(g)
          else if (hitCount > 64) broad.push(g)
        }
        if (selective.length > 0) {
          return db.prepare(sqlOrdered).all(selective.join(' OR '))
        }
        if (broad.length >= 2) {
          const andRows = db.prepare(sqlCapped).all(broad.slice(0, 4).join(' AND '))
          if (andRows.length > 0 || broad.length === 2) return andRows
          const pairs = []
          for (let i = 0; i + 1 < Math.min(broad.length, 4); i++) pairs.push(`(${broad[i]} AND ${broad[i + 1]})`)
          return db.prepare(sqlCapped).all(pairs.join(' OR '))
        }
        if (broad.length === 1) {
          return db.prepare(sqlCapped).all(broad[0])
        }
        return []
      }
      rawRows = runGroup(pGrams)
      if (rawRows === 'budget') return 'budget'
      if (rawRows.length === 0 && uGrams.length > 0) {
        rawRows = runGroup(uGrams)
        if (rawRows === 'budget') return 'budget'
      }
      if (tombIds.size > 0 && rawRows.length > 0) {
        try {
          const refStmt = db.prepare('SELECT ref_id FROM fact_refs WHERE fact_id = ?')
          for (const row of rawRows) {
            const fid = String(row?.fact_id ?? '')
            if (fid === '') continue
            const refs = refStmt.all(fid)
            if (refs.some((r) => tombIds.has(String(r?.ref_id ?? '')))) tombBlockedFacts.add(fid)
          }
        } catch { /* ignore*/ }
      }
    } catch {
      return []
    } finally {
      try { db?.close() } catch { /* ignore*/ }
    }

    if (!Array.isArray(rawRows) || rawRows.length === 0) return []
    const cands = []
    const dfMap = new Map()
    let totalDl = 0
    for (const row of rawRows) {
      if (!lbOwnerOnlyReaders(row.readers_json)) continue
      const fid = String(row.fact_id ?? '')
      const rid = String(row.ref_id ?? '')
      if ((fid !== '' && (tombIds.has(fid) || tombBlockedFacts.has(fid))) || (rid !== '' && tombIds.has(rid))) continue
      const text = String(row.body ?? '').replace(/\s+/g, ' ').trim()
      if (text === '' || text.startsWith('diary:') || text.startsWith('letter:')) continue
      const tsMs = Number(row.ts)
      if (!Number.isFinite(tsMs) || tsMs <= 0 || now - tsMs < OFFER_RECENT_SKIP_MS) continue
      const toks = offerTokens(text, sw.tokenizer)
      if (toks.length === 0) continue
      const tf = new Map()
      for (const tok of toks) tf.set(tok, (tf.get(tok) ?? 0) + 1)
      for (const tok of tf.keys()) dfMap.set(tok, (dfMap.get(tok) ?? 0) + 1)
      totalDl += toks.length
      const spk = (row.speaker === 'owner' || row.speaker === 'cat') ? 'owner' : (row.speaker === 'fish' ? 'fish-say' : 'fish-note')
      const date = typeof row.day_key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day_key) ? row.day_key : localDay(new Date(tsMs))
      const ftsBm = Number.isFinite(Number(row.bm)) ? -Number(row.bm) : 0
      cands.push({
        doc: { id: fid, mid: rid, tsMs, date, kind: spk, text, norm: offerNormText(text), dl: toks.length },
        tf,
        ftsBm,
      })
    }
    if (cands.length === 0) return []
    const N = Math.max(idx.factCount, cands.length, 1)
    const avgDl = totalDl > 0 ? totalDl / cands.length : 1
    const scored = []
    for (const c of cands) {
      let score = 0
      for (const qt of qToks) {
        const f = c.tf.get(qt)
        if (!f) continue
        const df = dfMap.get(qt) ?? 1
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
        const denom = f + OFFER_BM25_K1 * (1 - OFFER_BM25_B + OFFER_BM25_B * (c.doc.dl / avgDl))
        score += idf * ((f * (OFFER_BM25_K1 + 1)) / denom)
      }
      const effScore = Math.max(score, c.ftsBm)
      if (effScore >= sw.minScore) scored.push({ doc: c.doc, score: effScore })
    }
    return scored
  }

  const offerPickAnchors = (anchors, qToks, max = 3, minOverlap = 0) => {
    if (!Array.isArray(anchors) || anchors.length === 0) return []
    const qSet = new Set(qToks)
    const ranked = anchors.map((a, idx) => {
      let overlap = 0
      for (const t of qSet) if (a.toks.has(t)) overlap += 1
      return { a, overlap, idx }
    }).filter((x) => x.overlap >= minOverlap)
    ranked.sort((x, y) => y.overlap - x.overlap || x.idx - y.idx)
    // 只合并已选中的同一条线索，不用排名更低的线索补位。
    const top = ranked.slice(0, max)
    const unique = top.filter(({ a }, i) => a.id === '' || top.findIndex((x) => x.a.id === a.id) === i)
    return unique.map(({ a }) => {
      const head = [a.date, a.kind, a.topic].filter((x) => x !== '').join(' · ')
      const aid = offerScrubVisibleId(a.id)
      return `- ${head ? `${head}｜` : ''}${a.summary}${aid ? `（${aid}）` : ''}`
    })
  }

  const offerCleanInput = (raw) => String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/(?:^|\n)[ \t]*(?:```|~~~)[\s\S]*$/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/^[ \t]*>[^\n]*(?:\n[ \t]*>[^\n]*)*/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const offerMaybePick = ({ channel, chat, text, role, others, inbox }) => {
    const sw = offerSwitch()
    if (sw.mode === 'off') return ''
    const isOwnerTurn = !inbox && role === 'admin' && !others && ((channel === 'qq' && chat === REACH_CHAT) || (channel === 'claude' && chat === 'desk'))
    if (!isOwnerTurn) {
      status.offer.skippedNonOwner += 1
      statusDirty = true
      return ''
    }
    const ownRaw = qqOwnText(text).replace(HEARD_INLINE_RE, '')
    let ownBodyRaw = ownRaw
    if (ownBodyRaw.includes('<user_message')) {
      const envs = [...ownBodyRaw.matchAll(HEARD_ENVELOPE_RE)]
      if (envs.length > 0) ownBodyRaw = envs.map((m) => String(m[2] ?? '').trim()).filter(Boolean).join('\n')
      else ownBodyRaw = ownBodyRaw.replace(/<\/?user_message\b[^>]*>/g, '')
    }
    const ownBody = offerCleanInput(ownBodyRaw)
    const own = ownBody
    const qToks = [...new Set(offerTokens(own, sw.tokenizer))]
    const qBodyToks = qToks
    const isAnaphora = sw.stateAnchors && OFFER_ANAPHORA_CUE.test(ownBody)
    const isShortFollowup = sw.stateAnchors && qBodyToks.length >= 1 && [...ownBody].length <= 30
    if (qBodyToks.length < 2 && !isAnaphora && !isShortFollowup) {
      status.offer.skippedShort += 1
      statusDirty = true
      return ''
    }
    const t0 = performance.now()
    status.offer.checked += 1
    const idx = offerLoadIndex(t0, sw.tokenizer, sw.factDb)
    if (idx === 'budget') {
      offerRecordMs(performance.now() - t0)
      status.offer.skippedBudget += 1
      statusDirty = true
      return ''
    }
    const docCount = idx ? (idx.useFactDbFts ? idx.factCount : idx.docs.length) : 0
    if (idx === null || (docCount === 0 && (!sw.stateAnchors || idx.anchors.length === 0))) {
      offerRecordMs(performance.now() - t0)
      return ''
    }
    const tombIds = dikeLoadTombstoneIds()
    const now = Date.now()
    let scored = []
    if (idx.useFactDbFts) {
      if (qBodyToks.length >= 2 && idx.factCount > 0) {
        const ftsRes = offerQueryFactDbFts(idx, own, qToks, sw, tombIds, now, t0)
        if (ftsRes === 'budget') {
          offerRecordMs(performance.now() - t0)
          status.offer.skippedBudget += 1
          statusDirty = true
          return ''
        }
        scored = ftsRes
      }
    } else if (qBodyToks.length >= 2) {
      const N = idx.docs.length
      const scores = new Float64Array(N)
      const touched = []
      for (const qt of qToks) {
        if (performance.now() - t0 > OFFER_BUDGET_MS) {
          offerRecordMs(performance.now() - t0)
          status.offer.skippedBudget += 1
          statusDirty = true
          return ''
        }
        const p = idx.postings.get(qt)
        if (!p) continue
        const df = p.length >> 1
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
        for (let i = 0; i < p.length; i += 2) {
          const d = p[i]
          const doc = idx.docs[d]
          if (now - doc.tsMs < OFFER_RECENT_SKIP_MS) continue
          if ((doc.id !== '' && tombIds.has(doc.id)) || (doc.mid !== '' && tombIds.has(doc.mid))) continue
          const f = p[i + 1]
          const denom = f + OFFER_BM25_K1 * (1 - OFFER_BM25_B + OFFER_BM25_B * (doc.dl / idx.avgDl))
          if (scores[d] === 0) touched.push(d)
          scores[d] += idf * ((f * (OFFER_BM25_K1 + 1)) / denom)
        }
      }
      for (const d of touched) {
        if (scores[d] >= sw.minScore) scored.push({ doc: idx.docs[d], score: scores[d] })
      }
    }
    offerRecordMs(performance.now() - t0)
    if (scored.length === 0) {
      if (sw.stateAnchors && idx.anchors.length > 0 && (isAnaphora || isShortFollowup)) {
        const liveAnchors = idx.anchors.filter((a) => a.id === '' || !tombIds.has(a.id))
        const anchorLines = offerPickAnchors(liveAnchors, qBodyToks, OFFER_MAX_SNIPPETS, isAnaphora ? 0 : 1)
        if (anchorLines.length > 0) {
          status.offer.anaphoraHits = (status.offer.anaphoraHits ?? 0) + 1
          status.offer.dryHits += 1
          statusDirty = true
          if (sw.mode !== 'on') return ''
          status.offer.injected += 1
          return ['（近期挂着的线索锚点，不一定指同一件事，可顺着词用 context_search / context_query 翻原话：', ...anchorLines, '）'].join('\n')
        }
      }
      if (qBodyToks.length < 2 && !isAnaphora) status.offer.skippedShort += 1
      else status.offer.skippedBelowScore += 1
      statusDirty = true
      return ''
    }
    scored.sort((a, b) => b.score - a.score || b.doc.tsMs - a.doc.tsMs)
    const matched = sw.stateAnchors && idx.anchors.length > 0
      ? idx.anchors.find((a) => (a.id === '' || !tombIds.has(a.id)) && qBodyToks.some((qt) => a.toks.has(qt)))
      : null
    const factCap = matched && OFFER_MAX_SNIPPETS > 1 ? OFFER_MAX_SNIPPETS - 1 : OFFER_MAX_SNIPPETS
    const top = []
    const seenNorm = new Set()
    for (const item of scored) {
      if (seenNorm.has(item.doc.norm)) continue
      seenNorm.add(item.doc.norm)
      top.push(item)
      if (top.length >= factCap) break
    }
    status.offer.dryHits += 1
    statusDirty = true
    if (sw.mode !== 'on') return ''
    status.offer.injected += 1
    const items = top.map(({ doc }) => {
      const who = doc.kind === 'owner' ? `${OWNER()}当时说：` : doc.kind === 'fish-say' ? '你当时说：' : '你当时记下：'
      const body = [...doc.text].length > OFFER_SNIPPET_CHARS ? [...doc.text].slice(0, OFFER_SNIPPET_CHARS - 1).join('') + '…' : doc.text
      const did = offerScrubVisibleId(doc.id)
      return `- ${doc.date}｜${who}${body}${did ? `（${did}）` : ''}`
    })
    if (matched) {
      const head = [matched.date, matched.kind, matched.topic].filter((x) => x !== '').join(' · ')
      const mid = offerScrubVisibleId(matched.id)
      items.push(`- 关联线索卡｜${head ? `${head}：` : ''}${matched.summary}${mid ? `（${mid}）` : ''}`)
    }
    if (items.length > OFFER_MAX_SNIPPETS) items.length = OFFER_MAX_SNIPPETS
    return ['（整理程序按字面找的旧话，不一定相关：', ...items, '）'].join('\n')
  }

  // 7b) 日常前缀缓存安全事实总览（local-bridge:fact-map，只读验证过的 firstDay / lastDay / totalFacts，零原句零隐私字段）
  const RESIDENT_DAY_RE = /^\d{4}-\d{2}-\d{2}$/
  let residentOverviewCache = { sig: '', text: '' }
  const readResidentOverviewSafe = () => {
    const st = offerSafeRegularStat(RESIDENT_MAP_FILE)
    if (st === null || st.size <= 0 || st.size > 65_536) {
      residentOverviewCache = { sig: 'none', text: '' }
      return ''
    }
    const sig = `${st.mtimeMs}:${st.size}`
    if (sig === residentOverviewCache.sig) return residentOverviewCache.text
    let text = ''
    try {
      const j = JSON.parse(readFileSync(RESIDENT_MAP_FILE, 'utf8'))
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        const firstDay = typeof j.firstDay === 'string' && RESIDENT_DAY_RE.test(j.firstDay) ? j.firstDay : ''
        const lastDay = typeof j.lastDay === 'string' && RESIDENT_DAY_RE.test(j.lastDay) ? j.lastDay : ''
        const totalFacts = Number.isInteger(j.totalFacts) && j.totalFacts > 0 ? j.totalFacts : 0
        if (totalFacts > 0 && firstDay !== '' && lastDay !== '' && firstDay <= lastDay) {
          text = [
            '## 事实库常驻总览（每日对账更新，零原话引用）',
            `- 覆盖日期：${firstDay} 至 ${lastDay}（共 ${totalFacts.toLocaleString('en-US')} 条可见记录；按当前说话人受众隔离）。`,
            '- 需要查具体原话、前后脉络或计数统计时，用 context_search / context_query 按词或时间段翻查。',
          ].join('\n')
        }
      }
    } catch {
      text = ''
    }
    residentOverviewCache = { sig, text }
    return text
  }
  const addFactMap = (agent) => {
    const sp = agent?.ctx?.systemPrompt
    if (typeof sp?.context !== 'function') return
    try {
      agentKeep(agent, sp.context({ name: 'local-bridge:fact-map', order: 9480, interpolate: false, text: () => readResidentOverviewSafe() }))
    } catch { /* 假宿主或老宿主没有 context() 时不影响主链 */ }
  }

  // 8) 干净原话准实时 WAL 增量入库 + turn/end 同步钩子（local-bridge.fact-sync.json，默认关；零信封/零旧话卡片/零真号/逐条 OneBot mid）
  const FACT_SYNC_SWITCH_FILE = stateFile('local-bridge.fact-sync.json')
  let factStoreModPromise = null
  let factDisposed = false
  let factRtSeq = 0
  let factRtChain = Promise.resolve()

  const loadFactStoreMod = () => {
    if (factDisposed) return Promise.resolve(null)
    if (factStoreModPromise === null) {
      factStoreModPromise = import('@mochi-fish/ledger-core/fact-store').catch(() => null)
    }
    return factStoreModPromise
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      factDisposed = true
      if (factStoreModPromise) factStoreModPromise.then((FS) => FS?.closeFactSqlWorkers?.()).catch(() => {})
    }, 'local-bridge.fact-workers')
  }

  let lbLedgerCoreFallback = undefined
  const factGetLedgerCore = () => {
    if (ledgerCore !== null) return ledgerCore
    const L = heardLedger()
    if (L?.core) return L.core
    if (lbLedgerCoreFallback !== undefined) return lbLedgerCoreFallback
    try { lbLedgerCoreFallback = createRequire(import.meta.url)('@mochi-fish/ledger-core') } catch { lbLedgerCoreFallback = null }
    return lbLedgerCoreFallback
  }
  let factFallbackKeyCache = { path: '', key: null }
  const readRawHmacKeyFile = (keyFile) => {
    try {
      const lst = lstatSync(keyFile)
      if (!lst.isFile() || lst.isSymbolicLink() || lst.nlink > 1 || lst.size > 256) return null
      const buf = readFileSync(keyFile)
      if (buf.length === 32) return buf
      const hex = /^([0-9a-f]{64})\r?\n?$/i.exec(buf.toString('utf8').trim())
      return hex ? Buffer.from(hex[1], 'hex') : null
    } catch {
      return null
    }
  }
  const factGetOrCreateFallbackKey = (fallbackDir = '') => {
    try {
      const cfgDir = fallbackDir !== '' ? fallbackDir : (readFactSyncCfg()?.factDb ? dirname(readFactSyncCfg().factDb) : '')
      const rawBase = cfgDir !== '' ? cfgDir : LB_STATE_DIR
      if (typeof rawBase !== 'string' || rawBase === '' || !isAbsolute(rawBase) || DIKE_BACKUPS_RE.test(rawBase)) return null
      const baseDir = resolve(rawBase)
      const keyFile = join(baseDir, 'fact-hmac.key')
      if (factFallbackKeyCache.path === keyFile && factFallbackKeyCache.key instanceof Uint8Array && factFallbackKeyCache.key.length === 32) {
        return factFallbackKeyCache.key
      }
      const existing = readRawHmacKeyFile(keyFile)
      if (existing !== null) {
        factFallbackKeyCache = { path: keyFile, key: existing }
        return existing
      }
      mkdirSync(baseDir, { recursive: true })
      const fresh = randomBytes(32)
      try {
        writeFileSync(keyFile, fresh, { flag: 'wx', mode: 0o600 })
        factFallbackKeyCache = { path: keyFile, key: fresh }
        return fresh
      } catch (err) {
        if (err?.code === 'EEXIST') {
          const raced = readRawHmacKeyFile(keyFile)
          if (raced !== null) {
            factFallbackKeyCache = { path: keyFile, key: raced }
            return raced
          }
        }
      }
    } catch { /* ignore*/ }
    return null
  }
  const factGetLedgerHmacKey = (core, fallbackDir = '') => {
    try {
      const kNow = typeof ledgerKeyNow === 'function' ? ledgerKeyNow() : null
      if (kNow instanceof Uint8Array && kNow.length === 32) return kNow
      if (core && typeof core.loadKey === 'function') {
        const L = heardLedger()
        for (const r of [L?.root, ledgerRootDir, process.env.FISH_LEDGER_DIR]) {
          if (typeof r === 'string' && r !== '' && isAbsolute(r) && !DIKE_BACKUPS_RE.test(r)) {
            const k = core.loadKey(r)
            if (k instanceof Uint8Array && k.length === 32) return k
          }
        }
      }
    } catch { /* ignore*/ }
    return factGetOrCreateFallbackKey(fallbackDir)
  }
  const factGroupPrincipalOf = (rawGroup, fallbackDir = '') => {
    const sub = String(rawGroup ?? '').replace(/^qq:/, '')
    const normSub = sub.startsWith('group:') ? sub : `group:${sub}`
    if (/^group:h[0-9a-f]{16}$/.test(normSub)) return `qq:${normSub}`
    const core = factGetLedgerCore()
    const key = factGetLedgerHmacKey(core, fallbackDir)
    if (key instanceof Uint8Array && key.length === 32) {
      if (core && typeof core.readersOfChat === 'function') {
        const rc = core.readersOfChat(key, { channel: 'qq', chat: normSub })
        if (typeof rc?.principal === 'string' && /^qq:group:h[0-9a-f]{16}$/.test(rc.principal)) {
          return rc.principal
        }
      }
      const groupId = normSub.slice('group:'.length)
      const hex16 = createHmac('sha256', key).update(Buffer.from(`id\nqq:group\n${groupId}`, 'utf8')).digest('hex').slice(0, 16)
      return `qq:group:h${hex16}`
    }
    return 'qq:group:unknown'
  }
  const factPrivateChannelOf = (rawChatOrAddr, fallbackDir = '') => {
    const sub = String(rawChatOrAddr ?? '').replace(/^qq:/, '')
    if (/^private:h[0-9a-f]{16}$/.test(sub)) return `qq:${sub}`
    const peerId = sub.startsWith('private:') ? sub.slice('private:'.length) : sub
    if (peerId === '') return 'qq:private:unknown'
    const core = factGetLedgerCore()
    const key = factGetLedgerHmacKey(core, fallbackDir)
    if (key instanceof Uint8Array && key.length === 32) {
      const hex16 = createHmac('sha256', key).update(`qq:private:${peerId}`, 'utf8').digest('hex').slice(0, 16)
      return `qq:private:h${hex16}`
    }
    return 'qq:private:unknown'
  }
  const factOpaqueRtId = (chatScope, mid, ts, seq, fallbackDir = '') => {
    const core = factGetLedgerCore()
    const key = factGetLedgerHmacKey(core, fallbackDir)
    const rawInput = `${chatScope}:${mid || `${ts}:${seq}`}`
    const hex = key instanceof Uint8Array && key.length === 32
      ? createHmac('sha256', key).update(rawInput, 'utf8').digest('hex')
      : randomBytes(16).toString('hex')
    const hex16 = hex.slice(0, 16).replace(/(\d{4})(\d)/g, (_, pre, d) => pre + 'abcdef'[Number(d) % 6])
    return `rt_${hex16}`
  }

  const readFactSyncCfg = () => {
    try {
      if (!existsSync(FACT_SYNC_SWITCH_FILE)) return null
      const j = JSON.parse(readFileSync(FACT_SYNC_SWITCH_FILE, 'utf8'))
      if (!j || typeof j !== 'object' || Array.isArray(j) || j.on !== true) return null
      let factDb = ''
      if (j.useFactDb === true) factDb = lbFactDbDefault()
      else if (typeof j.factDb === 'string' && isAbsolute(j.factDb) && !DIKE_BACKUPS_RE.test(j.factDb)) factDb = resolve(j.factDb)
      const script = typeof j.script === 'string' && isAbsolute(j.script) && existsSync(j.script) ? resolve(j.script) : ''
      const args = Array.isArray(j.args) ? j.args.filter((x) => typeof x === 'string' && x.length <= 256) : ['--incremental']
      return { factDb, script, args }
    } catch {
      return null
    }
  }

  let lbSpawnSyncFn = undefined
  const lbLoadSpawnSync = () => {
    if (lbSpawnSyncFn !== undefined) return lbSpawnSyncFn
    try { lbSpawnSyncFn = createRequire(import.meta.url)('node:child_process').spawnSync } catch { lbSpawnSyncFn = null }
    return lbSpawnSyncFn
  }
  let bridgeHeadlessNodeCache = { pathEnv: undefined, bin: '' }
  const resolveBridgeHeadlessNode = () => {
    const base = String(process.execPath || '').split(/[\\/]/).pop()?.toLowerCase() ?? ''
    if ((base === 'node' || base === 'node.exe') && Number(String(process.versions?.node ?? '0').split('.')[0]) >= 22) {
      return process.execPath
    }
    const pathEnv = String(process.env.PATH || '')
    if (bridgeHeadlessNodeCache.pathEnv === pathEnv && bridgeHeadlessNodeCache.bin !== '') {
      return bridgeHeadlessNodeCache.bin
    }
    const spSync = lbLoadSpawnSync()
    const sepChar = process.platform === 'win32' ? ';' : ':'
    const names = process.platform === 'win32' ? ['node.exe', 'node'] : ['node']
    for (const d of pathEnv.split(sepChar)) {
      const dir = d.trim()
      if (!dir) continue
      for (const n of names) {
        const full = join(dir, n)
        try {
          if (!statSync(full).isFile() || typeof spSync !== 'function') continue
          const pr = spSync(
            full,
            ['-e', 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)'],
            {
              stdio: 'ignore',
              timeout: 1500,
              windowsHide: true,
              env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
            },
          )
          if (pr && !pr.error && pr.status === 0) {
            bridgeHeadlessNodeCache = { pathEnv, bin: full }
            return full
          }
        } catch { /* next */ }
      }
    }
    bridgeHeadlessNodeCache = { pathEnv, bin: process.execPath }
    return process.execPath
  }

  const cleanEnvelopeBody = (rawEnvBody, quotes) => {
    let body = String(rawEnvBody ?? '').replace(/\r/g, '').replace(/^\n/, '').replace(/\n$/, '')
    if (body.includes('[合并转发]') || body.split('\n').some((s) => s.trim().startsWith('[合并转发') || s.trim().startsWith('一段合并转发（编号'))) {
      return ''
    }
    const known = (Array.isArray(quotes) ? quotes : []).filter((q) => typeof q === 'string' && q !== '').map((q) => q.replace(/\r/g, ''))
    const hit = known.find((q) => body === q || body.startsWith(`${q}\n`))
    if (hit !== undefined) {
      body = body.slice(hit.length + 1)
    } else {
      const lines = body.split('\n')
      const at = lines.map((s, i) => (s.trim().startsWith('[引用]') || HEARD_PLAIN_QUOTE_RE.test(s.trim()) ? i : -1)).filter((i) => i >= 0)
      if (at.length > 0) body = lines.slice(at.at(-1)).join('\n')
    }
    const kept = []
    for (const line of body.split('[引用]').join('').split('\n')) {
      const c = line.replace(HEARD_PLAIN_QUOTE_RE, '').replace(HEARD_INLINE_RE, '').trim().replace(HEARD_AT_RE, '').trim()
      if (c !== '') kept.push(c)
    }
    return kept.join('\n').trim()
  }

  // 原件号与同一聊天内的发送、撤回共用。话题只区分读者，不另起消息编号。
  const telegramFactId = (messageKey, chat, mid, dir) => {
    const key = messageKey ? messageKey(chat, mid) : chat + ':' + mid
    return 'rt_tg_' + factOpaqueRtId('telegram', key, 0, 0, dir).slice(3)
  }
  const telegramFact = (chat, mid, body, speaker, messageKey, dir, at = Date.now()) => {
    const core = factGetLedgerCore()
    const key = factGetLedgerHmacKey(core, dir)
    const audience = core?.readersOfChat(key, { channel: 'telegram', chat })
    const channel = chat === 'owner' ? 'telegram:owner' : audience?.principal ?? 'telegram:' + factOpaqueRtId('telegram:room', chat, 0, 0, dir)
    const fid = telegramFactId(messageKey, chat, mid, dir)
    return {
      factId: fid, refId: fid, seq: ++factRtSeq, ts: at, channel, speaker, body,
      role: speaker === 'fish' ? 'assistant' : 'user', kind: 'utterance', readers: audience?.readers ?? ['fish'], unfolded: true,
    }
  }

  const parseInboundCleanItems = ({ channel, chat, label, text, him, others, quotes, debounced, telegram, fallbackDir = '' }) => {
    if (channel === 'telegram') {
      // 第 55 条：攒成一轮的，一条一条记，编号和时刻都用各自的
      const rows = Array.isArray(debounced)
        ? debounced.map(({ tg, role, at }) => ({ ...tg, at, own: role === 'admin', messageKey: tg?.key ? () => tg.key : undefined }))
        : [{ ...telegram, own: him }]
      return rows.filter((r) => r.id && r.original?.trim())
        .map((r) => telegramFact(chat, r.id, r.original.trim(), r.own || r.pairedSender ? 'owner' : 'member', r.messageKey, fallbackDir, r.at))
    }
    if (/^教学模式/.test(String(label ?? ''))) return []
    const chatScope = `${channel}:${chat}`
    const isDesk = channel === 'claude' && chat === 'desk'
    const isGroup = channel === 'qq' && String(chat ?? '').startsWith('group:')
    const isOwnerPriv = isDesk || (chatScope === OWNER_ADDRESS && him === true && !others)
    const groupPrincipal = isGroup ? factGroupPrincipalOf(chat, fallbackDir) : ''
    const normChannel = isDesk
      ? 'claude:desk'
      : isGroup
        ? groupPrincipal
        : channel === 'qq'
          ? (isOwnerPriv ? 'qq:private' : factPrivateChannelOf(chat, fallbackDir))
          : offerScrubVisibleId(chatScope)
    const readers = isOwnerPriv
      ? ['fish', 'owner']
      : isGroup
        ? ['fish', 'owner', groupPrincipal]
        : ['fish']

    const rawUnits = Array.isArray(debounced) && debounced.length > 0
      ? debounced.map((d) => ({ text: String(d?.text ?? ''), quotes: d?.quotes ?? quotes, ts: Number(d?.at) || Date.now(), midHint: d?.mid ? String(d.mid) : '' }))
      : [{ text: String(text ?? ''), quotes, ts: Date.now(), midHint: '' }]

    const out = []
    for (const u of rawUnits) {
      if (isDesk) {
        const clean = u.text.replace(/\r/g, '').trim()
        if (clean !== '') {
          const seq = ++factRtSeq
          const fid = factOpaqueRtId(chatScope, '', u.ts, seq, fallbackDir)
          out.push({ factId: fid, seq, refId: fid, msgIds: [], ts: u.ts, channel: 'claude:desk', speaker: 'claude', role: 'user', kind: 'utterance', body: clean, readers, unfolded: true })
        }
        continue
      }
      const envs = [...u.text.matchAll(HEARD_ENVELOPE_RE)]
      if (envs.length > 0) {
        for (const m of envs) {
          const attrs = String(m[1] ?? '')
          const qq = HEARD_QQ_RE.exec(attrs)?.[1] ?? ''
          const mid = (/\bmid="([^"]*)"/.exec(attrs)?.[1] || u.midHint || '').trim()
          const nick = (/\bnickname="([^"]*)"/.exec(attrs)?.[1] ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\d{5,}/g, '').trim()
          const clean = cleanEnvelopeBody(m[2], u.quotes)
          if (clean === '') continue
          const isOwnerSender = LB_OWNER_KNOWN && qq !== '' && qq === String(OWNER_QQ)
          const speaker = isOwnerSender ? 'owner' : (nick !== '' ? `member:${nick.slice(0, 24)}` : 'member')
          const seq = ++factRtSeq
          const fid = factOpaqueRtId(chatScope, mid, u.ts, seq, fallbackDir)
          out.push({
            factId: fid,
            seq,
            refId: fid,
            msgIds: mid !== '' ? [mid] : [],
            ts: u.ts,
            channel: normChannel,
            speaker,
            role: 'user',
            kind: 'utterance',
            body: clean,
            readers,
            unfolded: true,
          })
        }
        continue
      }
      const plains = qqPlainMessages(u.text)
      for (const pm of plains) {
        const clean = cleanEnvelopeBody(pm.body, u.quotes)
        if (clean === '') continue
        const mid = String(pm.mid ?? u.midHint ?? '').trim()
        const isOwnerSender = LB_OWNER_KNOWN && String(pm.qq ?? '') === String(OWNER_QQ)
        const nick = String(pm.nick ?? '').replace(/\d{5,}/g, '').trim()
        const speaker = isOwnerSender ? 'owner' : (nick !== '' ? `member:${nick.slice(0, 24)}` : 'member')
        const seq = ++factRtSeq
        const fid = factOpaqueRtId(chatScope, mid, u.ts, seq, fallbackDir)
        out.push({
          factId: fid,
          seq,
          refId: fid,
          msgIds: mid !== '' ? [mid] : [],
          ts: u.ts,
          channel: normChannel,
          speaker,
          role: 'user',
          kind: 'utterance',
          body: clean,
          readers,
          unfolded: true,
        })
      }
    }
    return out
  }

  function factRealtimeEnqueue(buildPayload) {
    if (factDisposed) return
    const cfg = readFactSyncCfg()
    if (!cfg || cfg.factDb === '') return
    const targetDb = cfg.factDb
    factRtChain = factRtChain.then(async () => {
      if (factDisposed) return
      const FS = await loadFactStoreMod()
      if (factDisposed || !FS || (typeof FS.appendTurnFactsAsync !== 'function' && typeof FS.appendTurnFacts !== 'function')) return
      const payload = buildPayload()
      if (!payload) return
      if (typeof FS.appendTurnFactsAsync === 'function') {
        await FS.appendTurnFactsAsync(targetDb, payload)
      } else {
        await FS.appendTurnFacts(targetDb, payload)
      }
      status.factSync ??= { runs: 0, errors: 0, lastAt: null }
      status.factSync.runs += 1
      status.factSync.lastAt = new Date().toISOString()
      statusDirty = true
    }).catch(() => {
      status.factSync ??= { runs: 0, errors: 0, lastAt: null }
      status.factSync.errors += 1
      statusDirty = true
    })
  }

  function factRealtimeInbound(routeArgs) {
    if (factDisposed) return
    const cfg = readFactSyncCfg()
    if (!cfg || cfg.factDb === '') return
    const fallbackDir = dirname(cfg.factDb)
    const items = parseInboundCleanItems({ ...routeArgs, fallbackDir })
    if (items.length === 0) return
    const tombIds = [...dikeLoadTombstoneIds()]
    factRealtimeEnqueue(() => ({ facts: items, tombstones: { ids: tombIds } }))
  }

  function factRealtimeOutbound({ address, text, ids, channel }) {
    if (factDisposed) return
    const cfg = readFactSyncCfg()
    if (!cfg || cfg.factDb === '') return
    const fallbackDir = dirname(cfg.factDb)
    const clean = String(text ?? '').replace(HEARD_INLINE_RE, '').trim()
    if (clean === '' || clean === '[戳一戳]') return
    const addr = String(address ?? '').trim()
    if (addr.startsWith('telegram:')) {
      const [mid] = ledgerPlatformIds(ids)
      if (!mid) return
      const row = telegramFact(addr.slice('telegram:'.length), mid, clean, 'fish', channel.messageKey, fallbackDir)
      factRealtimeEnqueue(() => ({ facts: [row] }))
      return
    }
    const isDesk = addr === 'claude:desk'
    const isOwnerPriv = isDesk || addr === OWNER_ADDRESS
    const isGroup = addr.startsWith('qq:group:')
    const groupPrincipal = isGroup ? factGroupPrincipalOf(addr, fallbackDir) : ''
    const normChannel = isDesk
      ? 'claude:desk'
      : isGroup
        ? groupPrincipal
        : addr.startsWith('qq:')
          ? (isOwnerPriv ? 'qq:private' : factPrivateChannelOf(addr, fallbackDir))
          : offerScrubVisibleId(addr)
    const readers = isOwnerPriv ? ['fish', 'owner'] : isGroup ? ['fish', 'owner', groupPrincipal] : ['fish']
    const pids = ledgerPlatformIds(ids)
    const mid = pids[0] ?? ''
    const ts = Date.now()
    const seq = ++factRtSeq
    const fid = factOpaqueRtId(`out:${addr}`, mid, ts, seq, fallbackDir)
    const row = {
      factId: fid,
      seq,
      refId: fid,
      msgIds: pids,
      ts,
      channel: normChannel,
      speaker: 'fish',
      role: 'assistant',
      kind: 'utterance',
      body: clean,
      readers,
      unfolded: true,
    }
    factRealtimeEnqueue(() => ({ facts: [row], tombstones: { ids: [...dikeLoadTombstoneIds()] } }))
  }

  function factRealtimeRecall(mid) {
    if (factDisposed) return
    const m = String(mid ?? '').trim()
    if (m === '') return
    factRealtimeEnqueue(() => ({ tombstones: { ids: [m] } }))
  }

  let factSyncRunning = false
  let factSyncQueued = false
  function factSyncTrigger () {
    if (factDisposed) return
    const cfg = readFactSyncCfg()
    if (!cfg || cfg.script === '') return
    if (factSyncRunning) { factSyncQueued = true; return }
    factSyncRunning = true
    factSyncQueued = false
    status.factSync ??= { runs: 0, errors: 0, lastAt: null }
    try {
      const nodeBin = resolveBridgeHeadlessNode()
      const child = spawn(nodeBin, [cfg.script, ...cfg.args], {
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
      child.unref?.()
      child.on('error', () => {
        status.factSync.errors += 1
        statusDirty = true
      })
      child.on('close', (code) => {
        factSyncRunning = false
        if (code === 0) {
          status.factSync.runs += 1
          status.factSync.lastAt = new Date().toISOString()
        } else {
          status.factSync.errors += 1
        }
        statusDirty = true
        if (factSyncQueued) factSyncTrigger()
      })
    } catch {
      factSyncRunning = false
      status.factSync.errors += 1
      statusDirty = true
    }
  }


