  // ---- 16. 戳一戳 ----
  // NapCat 的 notify/poke 事件：群里谁戳谁都记成一句；戳的是她就叫她一下（带上前面几句）；主人私聊戳她也送进来
  const lastPoker = new Map() // 'qq:group:<群>' / 'qq:private:<qq>' → 最近戳她的人
  let lastPrivatePokeAt = 0
  const pokeWords = (frame) => {
    const said = (Array.isArray(frame?.raw_info) ? frame.raw_info : []).filter((x) => x?.type === 'nor' && typeof x.txt === 'string').map((x) => x.txt)
    return { verb: said[0] || '戳了戳', tail: said[1] || '' }
  }
  const handlePoke = async (frame) => {
    if (groupBridge === null) return
    const self = String(frame.self_id ?? '') || String(groupBridge?.deps?.connection?.selfId ?? '') || FISH_QQ
    const from = String(frame.user_id ?? '')
    const target = String(frame.target_id ?? '')
    if (from === '' || from === self) return
    const { verb, tail } = pokeWords(frame)
    const now = Date.now()
    if (frame.group_id !== undefined && frame.group_id !== null) {
      const gid = String(frame.group_id)
      if (!groupWatched(groupBridge, gid)) return
      const nameOf = (uid) => (uid === self ? '你' : groupNames.get(uid) ?? uid)
      recordGroup(gid, { at: now, uid: from, who: nameOf(from), text: `（${verb}${nameOf(target)}${tail}）` })
      status.groups.pokes = (status.groups.pokes ?? 0) + 1
      if (target !== self) return
      lastPoker.set(`qq:group:${gid}`, from)
      if (groupMode(gid) === 'off') return
      const g = groupOf(gid)
      if (now - (g.lastPokeAt ?? 0) < POKE_GAP_MS || groupTalkedEnough(g, now)) return
      g.lastPokeAt = now
      scheduleGroup(gid, 'poke')
      return
    }
    // 私聊：白名单里只有主人
    if (target !== self || from !== OWNER_QQ) return
    lastPoker.set(`qq:private:${from}`, from)
    if (now - lastPrivatePokeAt < POKE_PRIVATE_GAP_MS) return
    lastPrivatePokeAt = now
    await route({ channel: 'qq', chat: `private:${from}`, label: qqChatLabel(`private:${from}`), text: `（${OWNER()}${verb}你${tail}）`, role: 'admin' })
  }
  /** 她要戳回去：戳这个聊天里最近戳她的那个人*/
  const pokeBack = async (address) => {
    const m = address.match(/^qq:(group|private):(\d+)$/)
    if (m === null) return { ok: false, message: '只有 QQ 聊天里能戳' }
    const who = lastPoker.get(address)
    if (who === undefined) return { ok: false, message: '这个聊天没有可用的 QQ 戳一戳通知。没回戳，也没发文字' }
    if (typeof groupBridge?.guardedConnectionCall !== 'function') return { ok: false, message: 'QQ 还没连上' }
    const params = m[1] === 'group' ? { group_id: Number(m[2]), user_id: Number(who) } : { user_id: Number(who) }
    try {
      await groupBridge.guardedConnectionCall(m[1] === 'group' ? 'group_poke' : 'friend_poke', params)
    } catch {
      try { await groupBridge.guardedConnectionCall('send_poke', params) } catch (err) { return { ok: false, message: `没戳出去：${err?.message ?? err}` } }
    }
    if (m[1] === 'group') groupSpoke(m[2], `（戳了戳${groupNames.get(who) ?? who}）`)
    status.groups.pokedBack = (status.groups.pokedBack ?? 0) + 1
    return { ok: true, message: '戳了。' }
  }

  const stopGroups = () => {
    for (const { timer } of groupTimers.values()) clearTimeout(timer)
    groupTimers.clear()
    flushGroups()
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => stopGroups, 'local-bridge.groups')
  else ctx.on('dispose', stopGroups)

