  // ---- 2. 鱼的身份段 / QQ 会话的发图提示 ----
  // bili-scroll 的数据目录：与它的 stateDirOf 一致（宿主 dshHomePath 优先，兜底 <dsh-home>/bili-duty）
  const scrollDir = () => {
    try {
      const p = ctx.get?.('dshHomePath')
      if (typeof p === 'function') return String(p('bili-duty'))
      if (typeof p === 'string' && p !== '') return join(p, 'bili-duty')
    } catch { /* 用兜底*/ }
    return join(DSH_HOME, 'bili-duty')
  }
  // 每轮组装都会调用；seen.md 与日报目录都没变就不重读（lbStamp 那一套判法，目录照同样的规则）
  let scrollCache = { seen: undefined, out: undefined, read: null, text: '' }
  const scrollSeenSection = (visible) => {
    const dir = scrollDir()
    const seenFile = join(dir, 'seen.md')
    const outDir = join(dir, 'out')
    const seen = lbStamp(seenFile)
    if (seen === null) return ''
    const out = lbStamp(outDir) // 还没有日报是 null
    const read = visible.has('bili_humanism_read')
    if (read === scrollCache.read && lbStampSame(scrollCache.seen, seen) && lbStampSame(scrollCache.out, out)) return scrollCache.text

    const latest = new Map()
    for (const row of parseScrollSeen(readFileSync(seenFile, 'utf8'))) latest.set(row.bvid, row)
    const recent = [...latest.values()].slice(-SCROLL_RECENT).reverse()
    let text = ''
    if (recent.length > 0) {
      const tiers = parseScrollTiers(outDir)
      const lines = recent.map((r) => {
        const verdict = r.status === '跳过' ? '它跳过了' : `它${r.status}${tiers.has(r.bvid) ? `，评「${tiers.get(r.bvid)}」` : ''}`
        return `- ${r.date} · 《${r.title}》· ${r.up} · ${r.bvid} · ${verdict}`
      })
      text = [
        '## bili-scroll 替你刷过的视频',
        '有个叫 bili-scroll 的帮手，会用同一个 B 站账号在后台替你刷视频、写日报。下面这些是它刷的，不是你自己看的——你只知道它挑了哪些、怎么评的：',
        ...lines,
        ...(visible.has('bili_humanism_read') ? ['想自己看哪一条，用 bili_humanism_read 读它的 BV 号。'] : []),
      ].join('\n')
    }
    scrollCache = { seen, out, read, text }
    status.lastScrollSeen = recent.length
    return text
  }

  // QQ 群近况：群会话 id 来自 onebot 的映射表（/new 换过会话也能跟上），日志按修改时间与大小缓存
  const groupCache = new Map()
  const findSessionLog = (sessionId) => {
    let dirs = []
    try { dirs = readdirSync(SESSIONS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { return null }
    for (const d of dirs) {
      const file = join(SESSIONS_DIR, d.name, sessionId, 'session.v4.jsonl.zstd')
      if (existsSync(file)) return file
    }
    return null
  }
  const groupDigestSection = () => {
    if (typeof zlib.zstdDecompressSync !== 'function') return ''
    let map = {}
    try { map = JSON.parse(readFileSync(ONEBOT_CHAT_MAP, 'utf8')) } catch { return '' }
    const since = Date.now() - GROUP_DIGEST_HOURS * 3600_000
    const blocks = []
    let total = 0
    for (const [chatId, entry] of Object.entries(map)) {
      if (!chatId.startsWith('group:')) continue
      const sessionId = typeof entry === 'string' ? entry : entry?.session
      if (typeof sessionId !== 'string' || sessionId === '') continue
      const file = findSessionLog(sessionId)
      if (file === null) continue
      const stat = statSync(file)
      const key = `${file}:${stat.mtimeMs}:${stat.size}`
      let cached = groupCache.get(chatId)
      if (cached?.key !== key) {
        cached = { key, messages: parseGroupMessages(readZstdJsonl(file)) }
        groupCache.set(chatId, cached)
      }
      const recent = cached.messages.filter((m) => m.time >= since).slice(-GROUP_DIGEST_MAX)
      if (recent.length === 0) continue
      total += recent.length
      const hhmm = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
      blocks.push([`群 ${chatId.slice('group:'.length)}：`, ...recent.map((m) => `- ${hhmm(m.time)} ${m.who}：${m.text}`)].join('\n'))
    }
    status.lastGroupDigest = total
    if (blocks.length === 0) return ''
    return [
      '## QQ 群里最近的对话（只在私下给你看）',
      `下面是最近 ${GROUP_DIGEST_HOURS} 小时 QQ 群里的对话摘录，按时间先后，「你」是你自己在群里说的。这些话群里的人都看得到；反过来，你和${OWNER()}私下说的事不要带到群里。`,
      ...blocks,
    ].join('\n')
  }

