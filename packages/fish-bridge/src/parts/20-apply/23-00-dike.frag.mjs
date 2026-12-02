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
  }
  status.cardsP4 = { state: 'off', ownerRevision: 0, outsiderPending: 0, superseded: 0 }
  status.assembleView = { mode: 'audit', checked: 0, ownerTurns: 0, nonOwnerTurns: 0, wouldFilterMessages: 0, ownerMisclassified: 0, lastKey: null }
  status.directory = { state: 'off', refreshed: 0, day: '', chars: 0, unifiedGuidance: 0, wakeNudges: 0 }
  status.offer = { mode: 'off', checked: 0, dryHits: 0, injected: 0, skippedNonOwner: 0, skippedShort: 0, skippedBudget: 0, skippedBelowScore: 0, lastMs: 0, p95Ms: 0 }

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
    if (routeInfo.inbox || routeInfo.channel === 'sts') return false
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
      const d = event?.data ?? {}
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
      if (rec.kind === 'owner' || rec.kind === 'desk-cmd' || rec.kind === 'claude' || (d.content === undefined && rec.kind === 'unknown' && rec.why === 'envelope' && rec.gate === 'a')) msgAud = 'owner'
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
    statusDirty = true
  }

  // 3) D-02 九通道内生安全堤（不看 gate.json）
  const DIKE_ALWAYS_DIRS = () => [
    ...DIKE_BC_STATE_DIRS,
    SESSIONS_DIR,
    LB_STATE_DIR,
    ...LB_PRIVATE_DIRS,
  ]
  const DIKE_SHELL_ALWAYS_RE = [
    /她认识的人/,
    /\bRULES\.md\b/i,
    /(?:billion|trillion)-context/i,
    /\.dsh[\\/]+sessions\b/i,
    /\.dsh-fish-ledger\b/i,
    ...LB_PRIVATE_DIR_RES,
  ]
  const DIKE_SHELL_NONOWNER_RE = [
    /\.dsh-fish\b/i,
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
      if (DIKE_SHELL_NONOWNER_RE.some((re) => re.test(cmd)) || !isAbsolute(String(cwd ?? '')) || dikePathIn(fishRealish(resolve(String(cwd))), FISH_HOME)) {
        if (/\.md\b|cat\b|type\b|get-content\b|set-content\b|out-file\b|add-content\b|remove-item\b|copy-item\b|move-item\b|ri\b|rm\b|cp\b|mv\b|gc\b|sc\b|ac\b|>>|>|\.dsh|(?:billion|trillion)-context/i.test(cmd) || LB_PRIVATE_DIR_RES.some((re) => re.test(cmd))) {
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
          if (tool === 'read_image' && (dikePathIn(abs, ONEBOT_MEDIA_DIR) || dikePathIn(abs, DOUBAO_OUT))) {
            const bn = basename(abs).toLowerCase()
            const chatSet = singleChat !== null ? gateTable.media.get(singleChat) : undefined
            const inChat = (chatSet instanceof Set && chatSet.has(bn)) || dikeState.turnAttachments.has(bn)
            if (!inChat) {
              status.dike.nonOwnerMediaRefused += 1
              statusDirty = true
              return '这一轮有别人的话，别的聊天里的图不开。'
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
  let dirSwCache = { sig: '', on: false }
  const directorySwitchOn = () => {
    let st
    try { st = statSync(DIRECTORY_SWITCH_FILE) } catch {
      dirSwCache = { sig: 'none', on: false }
      status.directory.state = 'off'
      return false
    }
    const sig = `${st.mtimeMs}:${st.size}`
    if (sig === dirSwCache.sig) return dirSwCache.on
    let on = false
    try {
      const j = JSON.parse(readFileSync(DIRECTORY_SWITCH_FILE, 'utf8'))
      on = Boolean(j && typeof j === 'object' && !Array.isArray(j) && j.on === true)
    } catch { on = false }
    dirSwCache = { sig, on }
    status.directory.state = on ? 'on' : 'off'
    statusDirty = true
    return on
  }

  let dirMemCache = (() => {
    try {
      const c = JSON.parse(readFileSync(DIRECTORY_CACHE_FILE, 'utf8'))
      if (c && typeof c.day === 'string' && typeof c.text === 'string') return c
    } catch { /* ignore*/ }
    return { day: '', text: '' }
  })()

  const buildDirectoryText = (day) => {
    const fmtNum = (n) => Number(n || 0).toLocaleString('en-US')
    let evCount = 0
    let evFirst = ''
    let evLast = ''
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
          }
        }
      }
    } catch { /* ignore*/ }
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
    try {
      const nf = join(FISH_STATE_ROOT, 'notes.json')
      if (existsSync(nf)) {
        const ns = JSON.parse(readFileSync(nf, 'utf8'))
        if (Array.isArray(ns)) openNotes = ns.filter((x) => !x?.status || x.status === 'open').length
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

    const lines = [
      '## 你的时间目录（每天凌晨更新一次）',
      `- 今天日界：${day}。`,
      evCount > 0
        ? `- 事件流（her_recall）：${evFirst} 至 ${evLast}，共 ${fmtNum(evCount)} 条经历与判断。`
        : '- 事件流（her_recall）：当前还没有记录。',
      diaryCount > 0
        ? `- 日记本（her_diary）：${diaryFirst} 至 ${diaryLast}，共 ${fmtNum(diaryCount)} 篇。`
        : '- 日记本（her_diary）：当前还没有写过。',
      `- 待办便条（her_note）：当前开着 ${fmtNum(openNotes)} 张。`,
      ...(lifeFirst !== '' ? [`- 合流前旧对话（从前的日子.md，用 read 读）：${lifeFirst} 至 ${lifeLast}。`] : []),
      '- 这条对话里折起的过去与近期原话：用 search_context 按词或整句找，大块用 decompress 看子块目录或传 offset / limit 翻页；QQ 各处聊天原话用 qq_history 翻。',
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

  // 7) D-05 答前递旧话（local-bridge.offer.json：off / dry / on）
  const offerLatencies = []
  const offerRecordMs = (ms) => {
    const r = Math.round(ms * 100) / 100
    status.offer.lastMs = r
    offerLatencies.push(r)
    if (offerLatencies.length > 200) offerLatencies.shift()
    const sorted = [...offerLatencies].sort((a, b) => a - b)
    status.offer.p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? r
  }
  const offerSwitch = () => {
    try {
      if (!existsSync(OFFER_SWITCH_FILE)) { status.offer.mode = 'off'; return { mode: 'off', minScore: OFFER_MIN_SCORE } }
      const j = JSON.parse(readFileSync(OFFER_SWITCH_FILE, 'utf8'))
      const m = j?.mode === 'on' ? 'on' : j?.mode === 'dry' ? 'dry' : 'off'
      const minScore = typeof j?.minScore === 'number' && Number.isFinite(j.minScore) && j.minScore > 0 ? j.minScore : OFFER_MIN_SCORE
      status.offer.mode = m
      return { mode: m, minScore }
    } catch {
      status.offer.mode = 'off'
      return { mode: 'off', minScore: OFFER_MIN_SCORE }
    }
  }
  const OFFER_STOPWORDS_RE = new RegExp('^(?:什么|怎么|这个|那个|一个|可以|不是|没有|就是|还是|因为|所以|如果|但是|我们|你们|\u4ed6们|她们)$')
  const offerTokens = (text) => {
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

  let offerIdxCache = { sig: '', docs: [], df: new Map(), avgDl: 1 }
  const offerLoadIndex = (t0) => {
    const evFile = join(FISH_STATE_ROOT, 'events.jsonl')
    let st
    try { st = statSync(evFile) } catch { return null }
    const sig = `${st.mtimeMs}:${st.size}`
    if (sig === offerIdxCache.sig) return offerIdxCache
    if (performance.now() - t0 > OFFER_BUDGET_MS) return 'budget'
    let raw = ''
    try { raw = readFileSync(evFile, 'utf8') } catch { return null }
    const docs = []
    const df = new Map()
    let totalDl = 0
    for (const line of raw.split('\n')) {
      if (performance.now() - t0 > OFFER_BUDGET_MS) return 'budget'
      const s = line.trim()
      if (!s) continue
      let ev
      try { ev = JSON.parse(s) } catch { continue }
      if (!ev || typeof ev !== 'object') continue
      if (ev.type !== 'utterance' && ev.type !== 'heard' && ev.type !== 'revise') continue
      if (ev.scene && String(ev.scene) !== 'private' && String(ev.scene) !== '') continue
      const text = String(ev.text ?? '').replace(/\s+/g, ' ').trim()
      if (text === '' || text.startsWith('diary:') || text.startsWith('letter:')) continue
      const tsMs = Date.parse(String(ev.ts ?? ''))
      if (!Number.isFinite(tsMs)) continue
      const toks = offerTokens(text)
      if (toks.length === 0) continue
      const tf = new Map()
      for (const tok of toks) tf.set(tok, (tf.get(tok) ?? 0) + 1)
      for (const tok of tf.keys()) df.set(tok, (df.get(tok) ?? 0) + 1)
      totalDl += toks.length
      docs.push({ id: String(ev.id ?? ''), tsMs, date: localDay(new Date(tsMs)), type: ev.type, text, dl: toks.length, tf })
    }
    offerIdxCache = { sig, docs, df, avgDl: docs.length > 0 ? totalDl / docs.length : 1 }
    return offerIdxCache
  }

  const offerMaybePick = ({ channel, chat, text, role, others, inbox }) => {
    const sw = offerSwitch()
    if (sw.mode === 'off') return ''
    const isOwnerTurn = !inbox && role === 'admin' && !others && ((channel === 'qq' && chat === REACH_CHAT) || (channel === 'claude' && chat === 'desk'))
    if (!isOwnerTurn) {
      status.offer.skippedNonOwner += 1
      return ''
    }
    const own = qqOwnText(text).replace(HEARD_INLINE_RE, '').replace(/\s+/g, ' ').trim()
    const qToks = [...new Set(offerTokens(own))]
    if (qToks.length < 2) {
      status.offer.skippedShort += 1
      return ''
    }
    const t0 = performance.now()
    status.offer.checked += 1
    const idx = offerLoadIndex(t0)
    if (idx === 'budget') {
      offerRecordMs(performance.now() - t0)
      status.offer.skippedBudget += 1
      return ''
    }
    if (idx === null || idx.docs.length === 0) {
      offerRecordMs(performance.now() - t0)
      return ''
    }
    const tombIds = dikeLoadTombstoneIds()
    const now = Date.now()
    const N = idx.docs.length
    const scored = []
    for (const doc of idx.docs) {
      if (performance.now() - t0 > OFFER_BUDGET_MS) {
        offerRecordMs(performance.now() - t0)
        status.offer.skippedBudget += 1
        return ''
      }
      if (now - doc.tsMs < OFFER_RECENT_SKIP_MS) continue
      if (doc.id !== '' && tombIds.has(doc.id)) continue
      let score = 0
      for (const qt of qToks) {
        const f = doc.tf.get(qt) ?? 0
        if (f === 0) continue
        const df = idx.df.get(qt) ?? 0
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
        const denom = f + OFFER_BM25_K1 * (1 - OFFER_BM25_B + OFFER_BM25_B * (doc.dl / idx.avgDl))
        score += idf * ((f * (OFFER_BM25_K1 + 1)) / denom)
      }
      if (score >= sw.minScore) scored.push({ doc, score })
    }
    offerRecordMs(performance.now() - t0)
    if (scored.length === 0) {
      status.offer.skippedBelowScore += 1
      statusDirty = true
      return ''
    }
    scored.sort((a, b) => b.score - a.score || b.doc.tsMs - a.doc.tsMs)
    const top = scored.slice(0, OFFER_MAX_SNIPPETS)
    status.offer.dryHits += 1
    statusDirty = true
    if (sw.mode !== 'on') return ''
    status.offer.injected += 1
    const items = top.map(({ doc }) => {
      const who = doc.type === 'heard' ? `${OWNER()}当时说：` : '你当时记下：'
      const body = [...doc.text].length > OFFER_SNIPPET_CHARS ? [...doc.text].slice(0, OFFER_SNIPPET_CHARS - 1).join('') + '…' : doc.text
      return `- ${doc.date}｜${who}${body}${doc.id ? `（${doc.id}）` : ''}`
    })
    return ['（整理程序按字面找的旧话，不一定相关：', ...items, '）'].join('\n')
  }


