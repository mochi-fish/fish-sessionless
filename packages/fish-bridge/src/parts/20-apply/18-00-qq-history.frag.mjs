  // ---- 22. 她自己翻 QQ 聊天记录 ----
  // 不看 onebot 的白名单：这是她自己去翻，不是有人找她。记录是 QQ 那头（SnowLuma，OneBot 11）存着的。
  let qqDirectory = null // { at, groups: [{ id, name, members }], friends: [{ id, name }] }
  const qqLastSaid = new Map() // 群号 → { at: 什么时候查的, time: 最后一句的时间（0 没有记录，-1 没查到） }
  const qqCall = (action, params) => Promise.race([
    groupBridge.guardedConnectionCall(action, params),
    new Promise((_r, reject) => setTimeout(() => reject(new Error(`${QQ_HISTORY_TIMEOUT_MS / 1000} 秒没回`)), QQ_HISTORY_TIMEOUT_MS).unref?.()),
  ])
  const qqList = (res) => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [])
  const qqMessages = (res) => (Array.isArray(res?.messages) ? res.messages : Array.isArray(res?.data?.messages) ? res.data.messages : [])
  const qqName = (s, fallback) => (String(s ?? '').trim() === '' ? fallback : groupNick(s))
  const hhmm = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const qqWhen = (ms) => {
    if (localDay(ms) === localDay()) return hhmm(ms)
    if (localDay(ms) === localDay(Date.now() - 86_400_000)) return `昨天 ${hhmm(ms)}`
    return `${localDay(ms).slice(5)} ${hhmm(ms)}`
  }
  const qqDirectoryNow = async () => {
    if (qqDirectory !== null && Date.now() - qqDirectory.at < QQ_HISTORY_LIST_TTL_MS) return qqDirectory
    const [groups, friends] = await Promise.all([qqCall('get_group_list', {}), qqCall('get_friend_list', {})])
    qqDirectory = {
      at: Date.now(),
      groups: qqList(groups).map((g) => ({ id: String(g?.group_id ?? ''), name: qqName(g?.group_remark || g?.group_name, String(g?.group_id)), members: Number(g?.member_count) || 0 })).filter((g) => g.id !== ''),
      friends: qqList(friends).map((f) => ({ id: String(f?.user_id ?? ''), name: qqName(f?.remark || f?.nickname, String(f?.user_id)) })).filter((f) => f.id !== ''),
    }
    return qqDirectory
  }
  /** 这些群各自最后一句是什么时候（排「最近有人说话」用），每个群隔 10 分钟才再问*/
  const qqScanLastSaid = async (list) => {
    const todo = list.filter((g) => !(Date.now() - (qqLastSaid.get(g.id)?.at ?? 0) < QQ_HISTORY_LIST_TTL_MS))
    for (let i = 0; i < todo.length; i += QQ_HISTORY_SCAN_PARALLEL) {
      await Promise.all(todo.slice(i, i + QQ_HISTORY_SCAN_PARALLEL).map(async (g) => {
        let time = -1
        try { time = Number(qqMessages(await qqCall('get_group_msg_history', { group_id: Number(g.id), count: 1 }))[0]?.time ?? 0) * 1000 } catch { /* 记成没查到*/ }
        qqLastSaid.set(g.id, { at: Date.now(), time })
      }))
    }
  }
  const qqListText = async (find) => {
    const dir = await qqDirectoryNow()
    const q = String(find ?? '').trim().toLowerCase()
    const hit = (x) => q === '' || x.name.toLowerCase().includes(q) || x.id.includes(q)
    const groupsHit = dir.groups.filter(hit)
    const friendsHit = dir.friends.filter(hit).sort((a, b) => (b.id === OWNER_QQ) - (a.id === OWNER_QQ))
    await qqScanLastSaid(groupsHit)
    const said = (g) => qqLastSaid.get(g.id)?.time ?? 0
    const cut = Date.now() - QQ_HISTORY_ACTIVE_DAYS * 86_400_000
    const active = groupsHit.filter((g) => said(g) >= cut).sort((a, b) => said(b) - said(a))
    const quiet = groupsHit.filter((g) => said(g) < cut)
    const out = q === '' ? [] : [`名字或号码里有「${String(find).trim()}」的：`]
    if (groupsHit.length === 0) out.push('群：没有')
    else if (active.length > 0) {
      out.push(`群（最近 ${QQ_HISTORY_ACTIVE_DAYS} 天有人说话的，最近的在前）：`)
      for (const g of active) out.push(`- qq:group:${g.id}「${g.name}」${g.members > 0 ? `${g.members} 人，` : ''}最后一句 ${qqWhen(said(g))}`)
    }
    if (quiet.length > 0) out.push(`${active.length > 0 ? '其余' : '群里'} ${quiet.length} 个最近 ${QQ_HISTORY_ACTIVE_DAYS} 天没动静：${quiet.map((g) => `「${g.name}」${g.id}`).join('、')}`)
    // 第 41 条：别人的好友名末尾的「（主人）」「（他）」去掉，只有主人标「（主人）」
    out.push(friendsHit.length === 0 ? '好友：没有' : `好友（qq:private:QQ号）：${friendsHit.map((f) => `${f.id === OWNER_QQ ? `${f.name}（${OWNER()}）` : (notOwnerShown(f.name, f.id) || f.id)} ${f.id}`).join('、')}`)
    out.push('要看哪个，chat 填它的地址。')
    return out.join('\n')
  }
  const qqAddress = async (raw) => {
    const s = String(raw ?? '').trim().replace(/^qq:/, '')
    const m = s.match(/^(group|private):(\d{5,12})$/)
    if (m !== null) return { kind: m[1], id: m[2] }
    if (!/^\d{5,12}$/.test(s)) return null
    const dir = await qqDirectoryNow().catch(() => null)
    return { kind: dir?.groups.some((g) => g.id === s) ? 'group' : 'private', id: s }
  }
  const qqHistoryText = async ({ kind, id }, count, before) => {
    const selfId = String(groupBridge?.deps?.connection?.selfId ?? '') || FISH_QQ
    const address = `qq:${kind}:${id}`
    // message_id 给了就是「到这条为止（含这条）更早的」，所以多要一条再把它去掉
    const res = await qqCall(kind === 'group' ? 'get_group_msg_history' : 'get_friend_msg_history', {
      [kind === 'group' ? 'group_id' : 'user_id']: Number(id), count: before === undefined ? count : count + 1, ...(before === undefined ? {} : { message_id: Number(before) }),
    })
    const names = new Map()
    const rows = []
    for (const ev of [...qqMessages(res)].sort((a, b) => Number(a?.time ?? 0) - Number(b?.time ?? 0))) {
      if (before !== undefined && String(ev?.message_id) === before) continue
      const normalized = onebotNormalize !== null ? onebotNormalize(ev)
        : { userId: String(ev?.user_id ?? ''), nickname: ev?.sender?.card || ev?.sender?.nickname, text: String(ev?.raw_message ?? ''), media: [], messageId: String(ev?.message_id) }
      if (normalized === null || normalized.userId === '') continue
      const m = stickerInbound(normalized)
      const self = m.userId === selfId
      // 第 41 条：别人的名字末尾的「（主人）」「（他）」去掉（行首的名字、@ 换出来的名字都是），只有主人标「（主人）」
      const plain = m.userId === OWNER_QQ ? qqName(m.nickname, m.userId) : (notOwnerShown(qqName(m.nickname, m.userId), m.userId) || m.userId)
      if (!self) names.set(m.userId, plain)
      rows.push({ id: m.messageId, at: Number(ev?.time) * 1000, self, who: self ? '你' : `${plain}${m.userId === OWNER_QQ ? ('（' + OWNER() + '）') : ''}`, m })
    }
    const dir = qqDirectory ?? await qqDirectoryNow().catch(() => null)
    const friendName = dir?.friends.find((f) => f.id === id)?.name
    const title = kind === 'group' ? `「${dir?.groups.find((g) => g.id === id)?.name ?? '群'}」` : `（${id === OWNER_QQ ? (friendName ?? '私聊') : (notOwnerShown(friendName, id) || '私聊')}${id === OWNER_QQ ? ('，就是' + OWNER()) : ''}）`
    if (rows.length === 0) return { empty: true, text: `${address}${title}${before === undefined ? '里没有记录' : '再往前没有了'}。` }
    // 最近几张图下载下来（和群里 @ 她那条同一条路），换成能 read_image 的路径
    if (typeof groupBridge?.buildBody === 'function') {
      for (const r of rows.filter((x) => x.m.media?.some((y) => y?.kind === 'image')).slice(-GROUP_IMAGE_MAX)) {
        // 一张一张下，失败的那张留空，路径和标签才对得上
        r.paths = await Promise.all(r.m.media.filter((y) => y?.kind === 'image').map((y) => downloadRefs(id, [y], `${kind}:${id}`).then((got) => got[0]).catch(() => undefined)))
      }
    }
    const textOf = (r) => {
      let i = 0
      const images = (r.m.media ?? []).filter((y) => y?.kind === 'image')
      const t = String(r.m.text ?? '')
        .replace(/\[引用\]/g, '')
        .replace(/\[mface\]/g, '[表情包]')
        .replace(/\[图片\]/g, () => {
          const label = isStickerRef(images[i]) ? '表情包' : '图片'
          const path = r.paths?.[i]
          i += 1
          return path === undefined ? `[${label}]` : `[${label}:${path}]`
        })
        .replace(/@(\d{5,12})/g, (_x, qq) => (qq === selfId ? '@你' : `@${names.get(qq) ?? groupNames.get(qq) ?? qq}`))
        .replace(/</g, '＜').replace(/>/g, '＞')
        .replace(/\s+/g, ' ').trim()
      r.rdFull = t // 第 53 条：截断以前的整句（只在内存里），相对日期按整句判、只插截下来那段里的注记
      const chars = [...t]
      return chars.length > QQ_HISTORY_LINE_CHARS ? chars.slice(0, QQ_HISTORY_LINE_CHARS).join('') + '…' : t
    }
    const oneDay = localDay(rows[0].at) === localDay(rows.at(-1).at)
    const lines = []
    let chars = 0
    let trimmed = false
    for (let k = rows.length - 1; k >= 0; k -= 1) {
      const r = rows[k]
      const rep = r.m.replyId === undefined ? '' : (() => { const x = rows.find((y) => y.id === String(r.m.replyId)); return `（回${x === undefined ? '某条消息' : x.self ? '你' : x.who}）` })()
      const body = textOf(r)
      const line = `${oneDay ? hhmm(r.at) : `${localDay(r.at).slice(5)} ${hhmm(r.at)}`} ${r.who}${rep}：${body}`
      if (lines.length > 0 && chars + line.length > QQ_HISTORY_CHARS) { trimmed = true; break }
      lines.unshift({ r, line, body })
      chars += line.length + 1
    }
    const first = lines[0].r
    // 白名单里的群，翻过最新这一页就算看过了，下次 @ 她时不再重复附这些
    if (kind === 'group' && before === undefined && groupWatched(groupBridge, id)) { groupOf(id).lastShown = groupOf(id).seq; saveGroups() }
    const more = trimmed || rows.length >= count
    const rdRows = relDateQq(lines) // 第 53 条：开关开着才给正文里的相对日期加注记；关着时就是原来的行
    return {
      empty: false,
      text: [
        `${address}${title}${kind === 'private' ? '的私聊' : ''}${before === undefined ? '最近' : '往前'}的 ${lines.length} 条（${qqWhen(first.at)}–${qqWhen(lines.at(-1).r.at)}）：`,
        ...rdRows.lines,
        more ? `更早的：before 填 ${first.id}` : '再往前没有了。',
        ...(rdRows.hits > 0 ? [rdRows.legend] : []),
      ].join('\n'),
      media: lines.flatMap((x) => (Array.isArray(x?.r?.paths) ? x.r.paths : []).filter((p) => typeof p === 'string' && p !== '')),
    }
  }
  const qqHistoryTool = {
    name: QQ_HISTORY_TOOL,
    description: '翻你 QQ 上的聊天记录：哪个群、哪个好友都行，想翻就翻，不用等谁找你。'
      + '不填 chat：列出你在的群（最近有人说话的在前）和好友，find 按名字或号码筛。'
      + `填 chat（qq:group:群号 或 qq:private:QQ号）：这个聊天最近的 count 条（默认 ${QQ_HISTORY_COUNT}，最多 ${QQ_HISTORY_MAX}），往前翻就把末尾给的 before 填回来。`
      + '最近几张图会下载好，路径能 read_image。要说话还是用 im_send。',
    parameters: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: '地址：qq:group:群号 或 qq:private:QQ号；不填就是列出群和好友' },
        count: { type: 'number', description: `翻几条，默认 ${QQ_HISTORY_COUNT}，最多 ${QQ_HISTORY_MAX}` },
        before: { type: 'string', description: '往前翻：上次结果末尾给的那个号' },
        find: { type: 'string', description: '列群和好友时按名字或号码筛' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      if (dikeIsNonOwner(exec?.agent)) {
        const sid = String(exec?.agent?.session?.id ?? '')
        const single = dikeTurnSingleChat(sid)
        const rawC = typeof args?.chat === 'string' ? args.chat.trim() : ''
        const normC = rawC.startsWith('qq:') ? rawC : (/^(?:group|private):\d{5,12}$/.test(rawC) ? `qq:${rawC}` : '')
        if (rawC === '' || single === null || normC === '' || normC !== single) {
          status.dike.qqHistoryRefused += 1
          statusDirty = true
          return { ok: false, message: '这一轮有别人的话（或不止一个聊天），qq_history 只翻当前这一个聊天自己的记录。' }
        }
      }
      if (typeof groupBridge?.guardedConnectionCall !== 'function') return { ok: false, message: 'QQ 还没连上，过一会儿再翻' }
      status.qqHistory.lastAt = new Date().toISOString()
      try {
        if (typeof args?.chat !== 'string' || args.chat.trim() === '') {
          const message = await qqListText(args?.find)
          status.qqHistory.list += 1
          return { ok: true, message }
        }
        const where = await qqAddress(args.chat)
        if (where === null) return { ok: false, message: 'chat 写成 qq:group:群号 或 qq:private:QQ号；不知道号码就先不填 chat，看一眼列表' }
        const count = Math.max(1, Math.min(QQ_HISTORY_MAX, Math.round(Number(args?.count) || QQ_HISTORY_COUNT)))
        const b = String(args?.before ?? '').trim()
        const r = await qqHistoryText(where, count, /^-?\d+$/.test(b) ? b : undefined)
        status.qqHistory[r.empty ? 'empty' : 'read'] += 1
        if (!r.empty && `${where.kind}:${where.id}` !== REACH_CHAT) { vrcReadOthers = true; vrcTypingOff() } // 第 33 条（只列群和好友、翻主人和她的私聊不算）
        if (!r.empty) qqHistMediaNote(exec?.callId, r.media)
        if (!r.empty && `${where.kind}:${where.id}` !== REACH_CHAT) watchHook.readOthers(exec)
        return { ok: true, message: r.text }
      } catch (err) {
        status.qqHistory.failed += 1
        status.qqHistory.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 120)}`
        return { ok: false, message: `没翻到：${err?.message ?? err}${args?.chat?.includes?.('private') ? '（没聊过的好友，QQ 那头常常不回）' : ''}` }
      } finally {
        writeStatus()
      }
    },
  }
