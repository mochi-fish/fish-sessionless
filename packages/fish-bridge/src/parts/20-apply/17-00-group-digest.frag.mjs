  // ---- 11. 群里的近况 ----
  // 允许的群里每一句都记下来；她被叫到、刚说过话、或偶尔自己去瞄的时候，把她还没看到的那几句给她
  const groupScope = new AsyncLocalStorage() // 正在过 onebot 管道的那条群消息：{ gid, seq, called }
  const groups = (() => {
    try {
      const saved = JSON.parse(readFileSync(GROUP_LOG, 'utf8'))
      return saved?.groups !== null && typeof saved?.groups === 'object' ? saved.groups : {}
    } catch { return {} }
  })()
  const groupTimers = new Map() // gid → { kind, first, timer }
  const groupBackfilled = new Set()
  // 第 23 条：她自己定的每个群送不送。没记的群就是 all
  const groupModes = (() => {
    try {
      const saved = JSON.parse(readFileSync(GROUP_SWITCH_FILE, 'utf8'))?.modes
      if (saved === null || typeof saved !== 'object') return {}
      return Object.fromEntries(Object.entries(saved).filter(([gid, m]) => /^\d+$/.test(gid) && (m === 'at' || m === 'off')))
    } catch { return {} }
  })()
  status.groups.modes = { ...groupModes }
  status.groups.swallowed = 0
  status.groups.nameTrigger = GROUP_NAME_ON
  status.groups.peekTrigger = GROUP_PEEK_ON
  status.groups.bystanderDropped = 0 // 第 40 条：onebot 以后的群聊旁观送来的（GROUP_PEEK_ON 关着），丢了几条
  const groupMode = (gid) => groupModes[gid] ?? 'all'
  /** chatId（group:群号）现在是不是整个不送*/
  const groupChatOff = (chatId) => {
    const m = /^group:(\d+)$/.exec(String(chatId ?? ''))
    if (m === null || groupMode(m[1]) !== 'off') return false
    status.groups.swallowed += 1
    statusDirty = true
    return true
  }
  const groupNames = new Map() // QQ 号 → 群里最近用的名字，把 @123 换成名字
  let onebotGroupAllowed = null
  let onebotNormalize = null
  let groupBridge = null // onebot 的 ChatBridge 实例：借它下载群里的图
  let qqConn = null // onebot 的连接：QQ 那头来过一帧才知道是哪一个（第 71 条看它连没连着）
  let groupSaveTimer = null
  const flushGroups = () => {
    if (groupSaveTimer !== null) clearTimeout(groupSaveTimer)
    groupSaveTimer = null
    try { writeFileSync(GROUP_LOG, JSON.stringify({ groups })) } catch { /* 重启后少几句上下文*/ }
    writeStatus()
  }
  const saveGroups = () => {
    if (groupSaveTimer !== null) return
    groupSaveTimer = setTimeout(flushGroups, 2000)
    groupSaveTimer.unref?.()
  }
  const localDay = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE')
  const groupOf = (gid) => {
    const g = (groups[gid] ??= {})
    g.seq ??= 0
    g.lines ??= []
    g.lastShown ??= 0
    g.lastSpokeAt ??= 0
    g.lastCalledAt ??= 0
    g.lastPeekAt ??= 0
    g.lastNameAt ??= 0
    g.lastFollowAt ??= 0
    g.followLeft ??= 0
    g.sentAt ??= []
    if (g.day !== localDay()) Object.assign(g, { day: localDay(), peeks: 0, names: 0 })
    return g
  }
  // 第 42 条：半角的「:」也去掉（「某人（主人）:」这种名片拼出来的行和主人的那行一样）
  const groupNick = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>&"'：:]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32) || '群友'
  const groupText = (raw, selfId) => {
    const t = String(raw ?? '')
      .replace(/\[引用\]/g, '')
      .replace(/\[mface\]/g, '[表情包]')
      .replace(/@(\d{5,12})/g, (_m, qq) => (qq === selfId ? '@你' : `@${groupNames.get(qq) ?? qq}`))
      .replace(/</g, '＜').replace(/>/g, '＞')
      .replace(/\s+/g, ' ').trim()
    const chars = [...t]
    return chars.length > GROUP_LINE_CHARS ? chars.slice(0, GROUP_LINE_CHARS).join('') + '…' : t
  }
  /** 记一句；同一条消息（message_id）只记一次。返回记下的那句，重复的返回 null*/
  const recordGroup = (gid, { id, at, uid, who, text, replyId, media, stickers, self = false }) => {
    const g = groupOf(gid)
    if (id !== undefined && g.lines.some((l) => l.id === id)) return null
    // 她自己的话 im_send 时已经记过（没有 message_id），补历史时按原话和时间认出来
    if (self && g.lines.some((l) => l.self && l.text === text && Math.abs(l.at - at) < 120_000)) return null
    let reply
    let replyUid // 第 42 条：被回的那句是谁（QQ 号），给她看「（回X）」时认冒充记号用
    if (replyId !== undefined) {
      const r = g.lines.find((l) => l.id === String(replyId))
      reply = r === undefined ? '某条消息' : r.self ? '你' : r.who
      if (r !== undefined && !r.self && typeof r.uid === 'string' && r.uid !== '') replyUid = r.uid
    }
    if (text === '' && reply === undefined) return null
    const entry = {
      seq: ++g.seq, ...(id !== undefined ? { id } : {}), at, uid, who, text,
      ...(reply !== undefined ? { reply } : {}), ...(replyUid !== undefined ? { replyUid } : {}), ...(media?.length > 0 ? { media } : {}), ...(stickers?.length > 0 ? { stickers } : {}),
      ...(self ? { self: true } : {}),
    }
    g.lines.push(entry)
    if (g.lines.length > GROUP_KEEP) g.lines.splice(0, g.lines.length - GROUP_KEEP)
    status.groups.recorded += 1
    saveGroups()
    return entry
  }
  /** 这个群在不在 onebot 的白名单里（拿不到白名单就当不在）*/
  const groupWatched = (bridgeInstance, gid) => {
    const policy = bridgeInstance?.deps?.policy
    return typeof gid === 'string' && gid !== '' && policy !== undefined && onebotGroupAllowed !== null && onebotGroupAllowed(gid, policy) === true
  }
  /** onebot 归一化过的一条群消息 → 记下来；不是允许的群、或是她自己发的（live）就不记*/
  const groupInbound = (bridgeInstance, inbound, { at = Date.now(), live = true } = {}) => {
    if (inbound?.kind !== 'group' || !groupWatched(bridgeInstance, inbound.groupId)) return null
    const selfId = String(bridgeInstance?.deps?.connection?.selfId ?? '') || FISH_QQ
    const self = inbound.userId === selfId
    if (self && live) return null
    // 主人的记号：是「（主人）」，以前是「（他）」。跟着 who 存进 groups.json（reply、正文里的「@名字（主人）」也带着），回复器那里两种都剥（第 13 条）
    // 第 41 条：别人的名片末尾自己写的「（主人）」「（他）」去掉，免得和主人的记号一样（groupNames、@ 换出来的名字跟着干净）
    const who = inbound.userId === OWNER_QQ ? `${groupNick(inbound.nickname)}（${OWNER()}）` : (notOwnerName(groupNick(inbound.nickname)) || '群友')
    // 第 42 条：@ 换出来的名字也带号（别人的名字还像主人的）
    if (!self) groupNames.set(inbound.userId, inbound.userId === OWNER_QQ ? who : notOwnerShown(who, inbound.userId))
    const id = inbound.messageId === undefined ? undefined : String(inbound.messageId)
    // 只记图的引用（onebot 归一化给的 file / url），先不下载。表情包分开记，文字里标成「[表情包]」（第 24 条）
    const fixed = stickerInbound(inbound)
    const images = (Array.isArray(fixed.media) ? fixed.media : []).filter((m) => m?.kind === 'image')
    const refOf = (m) => ({ kind: 'image', ...(m.url ? { url: m.url } : {}), ...(m.file ? { file: m.file } : {}), ...(m.subType && !isStickerRef(m) ? { subType: m.subType } : {}) })
    const media = images.filter((m) => !isStickerRef(m)).slice(0, GROUP_IMAGE_MAX).map(refOf)
    // 占位和消息段对不上时 stickerInbound 原样返回：商城表情和字符串 sub_type 的不在 media 里，从消息段补上
    const unmatched = fixed === inbound || fixed.stickerLoose === true ? (Array.isArray(inbound.segments) ? inbound.segments : [])
      .filter((s) => s?.type === 'mface' || (s?.type === 'image' && String(s.data?.sub_type ?? s.data?.['sub-type'] ?? '') === '1'))
      .filter((s) => !images.some((m) => (m.file && m.file === s.data?.file) || (m.url && m.url === s.data?.url))).map(stickerRefOf) : []
    const stickers = [...images.filter(isStickerRef), ...unmatched].slice(0, GROUP_IMAGE_MAX).map(refOf)
    let nth = 0
    // 对不上、但文字里已经写成「[表情包]」（0.9.17）：有人打的「[图片]」不算图，别按序号改
    const labelled = fixed.stickerLoose === true && String(fixed.text ?? '').includes('[表情包]')
    const marked = labelled ? String(fixed.text ?? '') : String(fixed.text ?? '').replace(/\[图片\]/g, (x) => (isStickerRef(images[nth++]) ? '[表情包]' : x))
    const entry = recordGroup(inbound.groupId, { id, at, uid: inbound.userId, who, text: groupText(marked, selfId), replyId: inbound.replyId, media, stickers, self })
    return entry
  }
  /** 下载一组图（onebot 的 buildBody，和 @ 她那条里的图同一条路），返回本地路径*/
  const downloadRefs = async (gid, refs, chatId = `group:${gid}`) => {
    const annotated = await Promise.race([
      groupBridge.buildBody(refs.map(() => '[图片]').join(''), refs, chatId),
      new Promise((_r, reject) => setTimeout(() => reject(new Error('下载图片超时')), GROUP_IMAGE_TIMEOUT_MS).unref?.()),
    ])
    return (String(annotated).match(/\[(?:图片|表情包):[^\]]+\]/g) ?? []).map((x) => x.slice(x.indexOf(':') + 1, -1))
  }
  /** 要给她看的这几句里，最近几条带图、带表情包的下载到本地，换成能 read_image 的路径*/
  const resolveGroupImages = async (gid, lines) => {
    if (typeof groupBridge?.buildBody !== 'function') return
    const todo = lines.filter((l) => (l.media?.length > 0 && l.paths === undefined) || (l.stickers?.length > 0 && l.stickerPaths === undefined)).slice(-GROUP_IMAGE_MAX)
    for (const l of todo) {
      try {
        if (l.media?.length > 0 && l.paths === undefined) {
          const got = await downloadRefs(gid, l.media)
          if (got.length > 0) l.paths = got.map((p) => `[图片:${p}]`)
          status.groups.images = (status.groups.images ?? 0) + got.length
        }
        if (l.stickers?.length > 0 && l.stickerPaths === undefined) {
          const got = await downloadRefs(gid, l.stickers)
          if (got.length > 0) l.stickerPaths = got.map((p) => `[表情包:${p}]`)
          status.groups.stickers = (status.groups.stickers ?? 0) + got.length
        }
      } catch (err) {
        status.groups.lastError = `${new Date().toISOString()} 群里的图没下载下来：${String(err?.message ?? err).slice(0, 120)}`
      }
    }
    if (todo.length > 0) saveGroups()
  }
  /** 她要收的那张图（群里的图或表情包，给过她的本地路径）原来的 QQ 链接；learn_meme 只收链接*/
  const linkForPath = (path) => {
    // 她看到的只有文件名，按文件名比（给了完整路径也行）
    const want = basename(String(path).trim().replace(/^\[(?:图片|表情包):/, '').replace(/\]$/, ''))
    for (const g of Object.values(groups)) {
      for (const l of g.lines ?? []) {
        for (const [paths, refs] of [[l.paths, l.media], [l.stickerPaths, l.stickers]]) {
          const i = (paths ?? []).findIndex((p) => basename(p.replace(/^\[(?:图片|表情包):/, '').replace(/\]$/, '')) === want)
          if (i >= 0 && refs?.[i]?.url) return refs[i].url
        }
      }
    }
    return null
  }
  /** 头一次见到这个群：补上 NapCat 那边最近的几十条（DSH 没开着的时候群里说的）*/
  const backfillGroup = async (bridgeInstance, gid, skipId) => {
    if (groupBackfilled.has(gid) || typeof bridgeInstance?.guardedConnectionCall !== 'function' || onebotNormalize === null) return
    groupBackfilled.add(gid)
    try {
      const res = await Promise.race([
        bridgeInstance.guardedConnectionCall('get_group_msg_history', { group_id: Number(gid), count: GROUP_BACKFILL }),
        new Promise((_r, reject) => setTimeout(() => reject(new Error('5 秒没回')), 5000).unref?.()),
      ])
      const list = Array.isArray(res?.messages) ? res.messages : Array.isArray(res?.data?.messages) ? res.data.messages : []
      let n = 0
      for (const ev of [...list].sort((a, b) => Number(a?.time ?? 0) - Number(b?.time ?? 0))) {
        if (skipId !== undefined && String(ev?.message_id) === skipId) continue
        const inbound = onebotNormalize(ev)
        const at = Number(ev?.time) * 1000
        if (inbound !== null && groupInbound(bridgeInstance, inbound, { at: Number.isFinite(at) ? at : Date.now(), live: false }) !== null) n += 1
      }
      status.groups.backfilled += n
    } catch (err) {
      status.groups.lastError = `${new Date().toISOString()} 补群 ${gid} 的历史失败：${String(err?.message ?? err).slice(0, 120)}`
    }
  }
  /**
   * 第 42 条：「（回X）」那一列也过冒充记号那道：新记的带着被回的那句的 QQ 号（replyUid），照 groupLineWho 说；
   * 旧记录没存号：是主人用过的名字照旧，别的去掉末尾的记号
*/
  const groupReplyWho = (l) => {
    const r = String(l.reply)
    if (typeof l.replyUid === 'string' && l.replyUid !== '') return groupLineWho({ who: r, uid: l.replyUid })
    if (r === '你' || r === '某条消息') return r
    const ownerWho = new Set([groupNames.get(OWNER_QQ), ...Object.values(groups).flatMap((g) => (Array.isArray(g?.lines) ? g.lines : []).filter((x) => x?.uid === OWNER_QQ && !x.self).map((x) => x.who))])
    return ownerWho.has(r) ? r : (notOwnerName(r) || '群友')
  }
  const groupLine = (l) => {
    const hhmm = new Date(l.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    // 下载过的图、表情包按顺序换成「[图片:路径]」「[表情包:路径]」
    let i = 0
    let j = 0
    let text = l.paths?.length > 0 ? String(l.text).replace(/\[图片\]/g, (m) => l.paths[i++] ?? m) : String(l.text)
    if (l.stickerPaths?.length > 0) text = text.replace(/\[表情包\]/g, (m) => l.stickerPaths[j++] ?? m)
    // 第 41 条：groups.json 里存着的旧记录，别人名字后面的冒充记号给她看时也去掉（groupLineWho）
    return `${hhmm} ${groupLineWho(l)}${l.reply !== undefined ? `（回${groupReplyWho(l)}）` : ''}：${text}`
  }
  /** 她还没看到的几句，按时间先后；before 是正在交给她的那一条（不含它和它之后的）*/
  const unseenLines = (gid, before = Infinity) => {
    const g = groupOf(gid)
    const since = Date.now() - GROUP_CONTEXT_HOURS * 3600_000
    return g.lines.filter((l) => l.seq > g.lastShown && l.seq < before && l.at >= since).slice(-GROUP_CONTEXT_MAX)
  }
