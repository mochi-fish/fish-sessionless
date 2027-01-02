  // ---- 35. 教学模式（im_send 先给主人看）----
  // 主人要的；她在 QQ 上补了两处：默认关、主人叫开才开；两边的话留在一个文件里，「差在哪儿」她自己写。
  // 开着时她每次 im_send 都先进队列（戳一戳、发到杀戮尖塔的除外），工具当场回「交给主人看了，还没发」，这一轮照常往下走。
  // 主人在她会话顶上的「审批」标签里处理（面板在包里的 ui/，经下面的 /api/fish-bridge/teach）：
  //   放行 = 照她写的发（「润：」照样交给回复器）；写一句建议 = 走 route(admin) 送她，标「X觉得这样表达更好」（X 是主人的全名，没配就是叫法），
  //   她用 im_review 四选一：发主人的、自己重写一句（不再审）、还是发原话（写理由，面板上给主人看）、不发；不发了 = 不发。
  //   放行和不发了不另开一轮：结果附在下一条送进她会话的消息后面（route 里经 teachHook 取，送失败放回去；
  //   杀戮尖塔的局面不带，那几条会被第 18 条剪掉）。结果一条都不丢，多了就把早的合成一句。
  // 有建议的那条，两句都记进她 home 里的 表达对照.md，「差在哪儿」那行空着，她在 im_review 的 diff 里写或者以后自己改。
  // 不给她报条数（不数她），编号按分钟起，不是往上涨的序号。只管 im_send：表情包和图（qqbot_send_file）、QQ 空间、MC 程序里说话、卡片都不经过这里。
  // 停用面板前先在面板里关掉教学模式；面板打不开时，停掉 DSH，把 local-bridge.teach.json 里的 "on" 改成 false 再起。
  // 面板一天多没来拿过列表，排队时如实告诉她，不替主人放行。
  const TEACH_FILE = stateFile('local-bridge.teach.json')
  const TEACH_PAIRS = join(FISH_HOME, '表达对照.md')
  const TEACH_LABEL = () => (OWNER_FULL() + '觉得这样表达更好') // 每次用时现算
  const TEACH_KEEP_MS = 7 * 24 * 3600_000
  const TEACH_FINAL = new Set(['sent', 'dropped', 'done', 'unsure', 'expired'])
  const TEACH_OPEN_STATES = ['pending', 'sending', 'suggested', 'asked', 'picking']
  status.teach = { on: false, queued: 0, approved: 0, suggested: 0, dropped: 0, picked: 0, failed: 0, lastError: '', lastErrorAt: 0, auth: '', authDenied: 0 } // 第 61 条：auth 是面板接口最后一次走的哪一道门
  let teachErrKind = ''
  const teachErr = (kind, msg) => {
    teachErrKind = kind
    status.teach.lastError = String(msg).slice(0, 240)
    status.teach.lastErrorAt = Date.now()
    warn(status.teach.lastError)
  }
  /** 同一类事后来做成了：那条红字撤掉*/
  const teachErrClear = (kind) => {
    if (teachErrKind !== kind) return
    teachErrKind = ''
    status.teach.lastError = ''
    status.teach.lastErrorAt = 0
  }
  const teachPad = (n) => String(n).padStart(2, '0')
  const teachClock = (ms) => { const d = new Date(ms); return `${teachPad(d.getHours())}:${teachPad(d.getMinutes())}` }
  const teachDay = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}-${teachPad(d.getDate())} ${teachClock(ms)}` }
  const teachOneLine = (s) => String(s ?? '').replace(/\r?\n+/g, ' / ').trim()
  const teachSnippet = (s) => { const c = [...teachOneLine(s)]; return c.length > 30 ? `${c.slice(0, 30).join('')}…` : c.join('') }
  const teachStrip = (s) => String(s ?? '').replace(REPLIER_OPT_IN_RE, '').trim()
  const TEACH_POKE_RE = /^\[戳一戳\]$/
  const teach = (() => {
    const empty = () => ({ on: false, items: [], notes: [] })
    if (!LB_FEAT.teach || !existsSync(TEACH_FILE)) return empty() // 第 54 条：教学模式这一样关着就一直关
    try {
      const s = JSON.parse(readFileSync(TEACH_FILE, 'utf8'))
      const items = (Array.isArray(s?.items) ? s.items : []).filter((it) =>
        typeof it?.id === 'string' && typeof it.address === 'string' && typeof it.text === 'string' && typeof it.state === 'string' && Number.isFinite(it.at))
      const notes = (Array.isArray(s?.notes) ? s.notes : []).filter((n) => typeof n?.id === 'string' && typeof n.kind === 'string')
      // 发到一半进程没了：不知道发没发出去，不再自动重发，面板上标出来，也告诉她
      for (const it of items) {
        if (it.state !== 'sending' && it.state !== 'picking') continue
        Object.assign(it, { state: 'unsure', error: '发到一半桥重启了，不知道发出去没有', decidedAt: Date.now() })
        notes.push({ id: it.id, at: it.at, kind: 'unsure', address: it.address, snippet: teachSnippet(it.text), msg: '' })
      }
      return { on: s?.on === true, items, notes }
    } catch (err) {
      // 坏文件改名留着，免得下一次保存把它盖掉；从空的开始（教学模式算关着）
      try { renameSync(TEACH_FILE, `${TEACH_FILE}.bad-${Date.now()}`) } catch { /* 留着原样*/ }
      teachErr('load', `教学模式的队列文件坏了，已改名留着，从空的开始（教学模式关着）：${String(err?.message ?? err).slice(0, 120)}`)
      return empty()
    }
  })()
  status.teach.on = teach.on
  // 面板最近一次来拿列表的时间（只在内存里，桥起来时算一次）：很久没人看，排队时如实告诉她
  let teachSeenAt = Date.now()
  /**
   * 编号按她交给主人的那一分钟起（t-1110-0213，同一分钟再有就加 b、c…），不是一直往上涨的序号：不替她数交过几句。
   * 生成时查队列和 表达对照.md，不跟旧条目撞号（队列文件重置了也一样）
*/
  const teachNewId = (at) => {
    const d = new Date(at)
    const base = `t-${teachPad(d.getMonth() + 1)}${teachPad(d.getDate())}-${teachPad(d.getHours())}${teachPad(d.getMinutes())}`
    let pairs = ''
    try { pairs = readFileSync(TEACH_PAIRS, 'utf8') } catch { /* 还没有*/ }
    const used = (id) => teach.items.some((it) => it.id === id) || pairs.includes(`（${id}）`) || pairs.includes(`（${id} · `)
    for (const s of ['', ...'bcdefghjkmnpqrstuvwxyz']) if (!used(base + s)) return base + s
    for (;;) { const id = `${base}-${Math.random().toString(36).slice(2, 6)}`; if (!used(id)) return id }
  }
  // 两次存盘之间也会过期。查看和选择时按当时的时间算，作废通知仍只在保存时写入。
  const teachOverdue = (it, now) => it.state === 'asked' && now - (it.decidedAt ?? it.at) > TEACH_KEEP_MS
  const saveTeach = () => {
    const now = Date.now()
    teach.items = teach.items.filter((it) => !(TEACH_FINAL.has(it.state) && now - (it.pickedAt ?? it.decidedAt ?? it.at) > TEACH_KEEP_MS))
    for (const it of teach.items) {
      if (!teachOverdue(it, now)) continue
      Object.assign(it, { state: 'expired', decidedAt: now })
      teach.notes.push({ id: it.id, at: it.at, kind: 'expired', address: it.address, snippet: teachSnippet(it.text), msg: '' })
    }
    try {
      writeFileSync(`${TEACH_FILE}.tmp`, JSON.stringify(teach, null, 1))
      renameSync(`${TEACH_FILE}.tmp`, TEACH_FILE)
      teachErrClear('save')
      return true
    } catch (err) {
      teachErr('save', `教学模式的队列没存上：${String(err?.message ?? err).slice(0, 160)}`)
      return false
    }
  }
  /** 地址在她眼里叫什么*/
  const teachWhere = (address) => {
    if (address === OWNER_ADDRESS) return (OWNER() + '的私聊')
    const m = address.match(/^qq:(private|group):(\d+)$/)
    if (m !== null) return m[1] === 'group' ? `QQ 群 ${m[2]}` : `QQ 私聊 ${m[2]}`
    if (address === 'claude:desk') return 'Claude 的 desk'
    if (address.startsWith('mc:')) return '我的世界'
    if (address.startsWith('vrc:')) return 'VRChat 头顶'
    return address
  }
  /** 群里她写这句之前的几句，给主人判断用（只在面板上看，不送她）*/
  const teachContext = (address) => {
    const m = address.match(/^qq:group:(\d+)$/)
    const lines = m === null ? [] : groups[m[1]]?.lines
    if (!Array.isArray(lines)) return []
    return lines.slice(-8).map((l) => ({ at: l.at, who: l.self ? '她' : String(l.who ?? ''), text: String(l.text ?? '') }))
  }
  /** 有建议的那条记进 表达对照.md：返回 '' 是记上了，否则是没记上的原因*/
  const teachPairAdd = (it) => {
    try {
      mkdirSync(dirname(TEACH_PAIRS), { recursive: true })
      const head = existsSync(TEACH_PAIRS) ? '' : ('# 表达对照\n\n教学模式里' + OWNER() + '改过的句子。每条：我原来那句、' + OWNER() + '改的那句（我重写了的话还有我后来发的那句）、差在哪儿（我自己写，不抄' + OWNER() + '的话）。\n')
      appendFileSync(TEACH_PAIRS, `${head}\n## ${teachDay(it.at)} · ${teachWhere(it.address)}（${it.id}）\n- 我原来那句：${teachOneLine(it.text)}\n- ${OWNER()}改的那句：${teachOneLine(it.suggestion)}\n- 差在哪儿：\n`)
      teachErrClear('pairs')
      return ''
    } catch (err) {
      const why = String(err?.message ?? err).slice(0, 160)
      teachErr('pairs', `表达对照.md 没写上：${why}`)
      return why
    }
  }
  const TEACH_PICK_LEGACY = 'c' + 'at' // im_review 的 pick 以前的写法，读到就当 owner
  const teachPickOf = (p) => (p === TEACH_PICK_LEGACY ? 'owner' : p)
  const TEACH_PICK_WORDS = { owner: ('发了' + OWNER() + '的那句'), rewrite: '我重写了一句发的', mine: '还是发了我原来那句', none: '没发' }
  /**
   * 她选完：标题后面记上最后怎么发的；重写的那句也记上；她写了 diff 就填进空着的「差在哪儿」。
   * 只认这一条自己的标题行（行首「## 」、行尾「（t-N）」，从后往前找，再核对下一行是这一条的原话），
   * 不会改到别的同号旧条目。返回 '' 是改上了（或者没什么要改），否则是没改上的原因。
*/
  const teachPairSettle = (it) => {
    let s
    try { s = readFileSync(TEACH_PAIRS, 'utf8') } catch (err) { return err?.code === 'ENOENT' ? '表达对照.md 不在了' : `表达对照.md 读不出来：${err?.message ?? err}` }
    const lines = s.split('\n')
    const mark = `（${it.id}）`
    const orig = `- 我原来那句：${teachOneLine(it.text)}`
    let h = -1
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].startsWith('## ') && lines[i].endsWith(mark) && lines[i + 1] === orig) { h = i; break }
    }
    if (h < 0) return '表达对照.md 里找不到这一条（标题或原话改过）'
    let end = h + 1
    while (end < lines.length && !lines[end].startsWith('## ')) end += 1
    lines[h] = `${lines[h].slice(0, -mark.length)}（${it.id} · ${TEACH_PICK_WORDS[teachPickOf(it.pick)] ?? it.pick}）`
    const b = lines.findIndex((l, i) => i > h && i < end && l.startsWith('- 差在哪儿：'))
    let note = ''
    if (teachPickOf(it.pick) === 'rewrite' && typeof it.rewrite === 'string') {
      const at = b >= 0 ? b : end
      lines.splice(at, 0, `- 我后来发的：${teachOneLine(it.rewrite)}`)
    }
    if (typeof it.diff === 'string' && it.diff !== '') {
      let stop = h + 1
      while (stop < lines.length && !lines[stop].startsWith('## ')) stop += 1
      const bi = lines.findIndex((l, i) => i > h && i < stop && l.startsWith('- 差在哪儿：'))
      if (bi >= 0 && lines[bi].trim() === '- 差在哪儿：') lines[bi] = `- 差在哪儿：${teachOneLine(it.diff)}`
      else if (bi >= 0) note = '「差在哪儿」那行你已经写过了，这次的 diff 没盖上去'
      else {
        // 那行被删掉或改了名：在这一条末尾补一行（跳过末尾的空行）
        let at = stop
        while (at > h + 1 && lines[at - 1].trim() === '') at -= 1
        lines.splice(at, 0, `- 差在哪儿：${teachOneLine(it.diff)}`)
      }
    }
    // 先写临时文件再换上去：写到一半失败，她写过的东西不会跟着没了
    const tmp = `${TEACH_PAIRS}.tmp`
    try {
      writeFileSync(tmp, lines.join('\n'))
      renameSync(tmp, TEACH_PAIRS)
      teachErrClear('pairs')
      return note
    } catch (err) {
      try { rmSync(tmp, { force: true }) } catch { /* 尽力*/ }
      const why = `表达对照.md 没改上：${String(err?.message ?? err).slice(0, 160)}`
      teachErr('pairs', why)
      return why
    }
  }
  /** 放行、不发了的结果：等下一条送进她会话的消息带过去，不为它另开一轮；一条都不丢*/
  const teachNote = (it, kind, msg = '', unsure = false) => {
    teach.notes.push({ id: it.id, at: it.at, kind, address: it.address, snippet: teachSnippet(it.text), msg: String(msg), ...(unsure ? { unsure: true } : {}) })
    saveTeach()
  }
  const teachNoteLine = (n) => {
    const head = `你 ${teachClock(n.at)} 要发到 ${n.address} 的「${n.snippet}」（${n.id}）`
    if (n.kind === 'sent') return `（教学模式：你 ${teachClock(n.at)} 交给${OWNER()}看的「${n.snippet}」（${n.id}），${OWNER()}放行了。${n.msg}）`
    if (n.kind === 'expired') return `（教学模式：${head}，${OWNER()}给了另一种写法，你一直没选，过了 7 天作废了，没发。）`
    if (n.kind === 'unsure') return `（教学模式：${head}发到一半桥重启了，不知道发出去没有${n.address.startsWith('qq:') ? '，可以翻一下那个聊天的记录看看' : ''}。）`
    // 第 47 条：主人放行时不知道到没到（超时、发出去之后断线），主人没有再放行：不说「没发出去」
    if (n.unsure === true) return `（教学模式：${head}，${OWNER()}放行时不知道发出去没有${n.address.startsWith('qq:') ? '，可以翻一下那个聊天的记录看看' : ''}；${OWNER()}没有再放行。）`
    if (n.msg !== '') return `（教学模式：${head}没发出去：放行时发不出去（${n.msg}），${OWNER()}就没再发。）`
    return `（教学模式：${head}，${OWNER()}没让发，没发出去。）`
  }
  const teachNotesText = (notes) => {
    // 上次没送进去、放回来的那几句已经是排好的字（kind 'text'），原样放在最前面
    const ready = notes.filter((n) => n.kind === 'text').map((n) => n.msg)
    const rest = notes.filter((n) => n.kind !== 'text')
    if (rest.length <= 6) return [...ready, ...rest.map(teachNoteLine)]
    // 多了：最近 5 条照原样写；只发出去一部分的、回复器换过说法的、作废的、不知道发没发的也照原样写；
    // 剩下的合成一句，三种结果分开说，不报一共几句
    const full = new Set(rest.slice(-5))
    for (const n of rest) {
      if (n.kind === 'expired' || n.kind === 'unsure' || n.unsure === true) full.add(n)
      if (n.kind === 'sent' && (!n.msg.startsWith('已发到') || n.msg.includes('发出去的是'))) full.add(n)
    }
    const older = rest.filter((n) => !full.has(n))
    const word = (n) => `${n.id}「${n.snippet}」${n.kind === 'sent' ? (OWNER() + '放行了') : n.msg !== '' ? ('放行时发不出去，' + OWNER() + '就没再发') : (OWNER() + '没让发')}`
    return [...ready, ...(older.length > 0 ? [`（教学模式：更早那几句的结果：${older.map(word).join('；')}。）`] : []), ...rest.filter((n) => full.has(n)).map(teachNoteLine)]
  }
  // route 送出去之前取走，送失败放回去（teachHook 在 route 前面声明）。杀戮尖塔的局面不带：第 18 条会把旧局面剪成两行
  teachHook = {
    take: (scope, meta) => {
      const sc = String(scope ?? '')
      if (sc === '' || sc === 'sts' || sc.startsWith('sts:') || teach.notes.length === 0) return []
      const isPureAdmin = meta?.role === 'admin' && meta?.others !== true && (sc === OWNER_ADDRESS || sc === 'claude:desk')
      const picked = []
      const kept = []
      for (const n of teach.notes) {
        const addr = String(n?.address ?? '')
        const match = isPureAdmin ? true : (addr !== '' && addr === sc)
        if (match) picked.push(n)
        else kept.push(n)
      }
      if (picked.length === 0) return []
      teach.notes = kept
      saveTeach()
      return teachNotesText(picked)
    },
    back: (lines, scope) => {
      const sc = String(scope ?? '')
      if (lines.length === 0 || sc === '' || sc === 'sts' || sc.startsWith('sts:')) return
      teach.notes = [{ id: '', at: Date.now(), kind: 'text', address: sc, snippet: '', msg: lines.join('\n') }, ...teach.notes]
      saveTeach()
    },
    /**
     * 夜里那一轮数「今天在哪儿说过话」，第 6 条数的是会话日志里原样写着 qq: 的 im_send 调用。教学模式按真发出去的来校正，
     * 跟那边同一个口径（同一个会话、调用时原样写的是不是 qq:）：
     * 今天调用、日志里数过、没发出去的减掉；日志里没数到（昨天交给主人的，或者写的是不带 qq: 的地址）、今天真发出去的加上
*/
    adjust: (since, sessionId) => {
      const out = new Map()
      const add = (chatId, d) => out.set(chatId, (out.get(chatId) ?? 0) + d)
      for (const it of teach.items) {
        if (it.session !== sessionId || !it.address.startsWith('qq:')) continue
        const chatId = it.address.slice(3)
        const counted = it.at >= since && it.rawQq === true
        const sentToday = typeof it.sentAt === 'number' && it.sentAt >= since
        const sentEver = typeof it.sentAt === 'number' || it.state === 'unsure'
        if (counted && !sentEver) add(chatId, -1)
        if (!counted && sentToday) add(chatId, 1)
      }
      return out
    },
  }
  const teachChannel = (address) => {
    const m = address.match(/^([a-z][a-z0-9-]*):(.+)$/)
    const channel = m === null ? undefined : channels.get(m[1])
    return channel === undefined ? { why: `现在没有接上 ${m?.[1] ?? address}，发不出去` } : { m, channel }
  }
  /** im_send 在教学模式里：只进队列*/
  const teachQueue = ({ address, raw, ja, text, sessionId }) => {
    if (REPLIER_OPT_IN_RE.test(text) && teachStrip(text) === '') return { ok: false, message: '「润：」后面是空的，没发' }
    const now = Date.now()
    const it = {
      id: teachNewId(now), at: now, session: sessionId, address, rawQq: /^qq:/.test(String(raw ?? '')), ja, text,
      role: mainTriggerRole, context: teachContext(address), state: 'pending',
    }
    teach.items.push(it)
    if (!saveTeach()) {
      teach.items = teach.items.filter((x) => x !== it)
      return { ok: false, message: `教学模式开着，可是交给${OWNER()}的队列没存上，这句没发：${status.teach.lastError}` }
    }
    // 主动找主人那一轮：她开了口，只是晚点才发（第 6 条只拿它记 spoke / silent）
    const r = reaching.get(sessionId)
    if (r?.state === 'running' && address === OWNER_ADDRESS) r.sent += 1
    status.teach.queued += 1
    note({ session: sessionId, teachQueued: address })
    writeStatus()
    // 主人的面板一天多没打开过（DSH 窗口没开，或者面板坏了）：如实说，不替主人放行
    const unseen = now - teachSeenAt > 24 * 3600_000 ? (OWNER() + '的审批面板一天多没打开过了，这句先排着。') : ''
    return { ok: true, message: `交给${OWNER()}看了，还没发出去（教学模式开着，这条是 ${it.id}）。${OWNER()}放行了就照你写的发到 ${address}；${OWNER()}有别的写法会另外告诉你，不用等。${unseen}` }
  }
  const teachFind = (id) => teach.items.find((it) => it.id === id)
  const teachBusy = new Set()
  /** 面板上的三个按钮（还有建议没送到她时的「再送一次」）*/
  const teachAct = async ({ id, action, text }) => {
    const it = teachFind(String(id ?? ''))
    if (it === undefined) return { ok: false, error: '没有这一条' }
    if (teachBusy.has(it.id)) return { ok: false, error: '这一条正在处理' }
    teachBusy.add(it.id)
    try {
      if (action === 'approve') {
        if (it.state !== 'pending') return { ok: false, error: '这一条已经处理过了' }
        const c = teachChannel(it.address)
        if (c.why !== undefined) { it.error = c.why; saveTeach(); return { ok: false, error: c.why } }
        Object.assign(it, { state: 'sending', error: undefined })
        if (!saveTeach()) { it.state = 'pending'; return { ok: false, error: status.teach.lastError } }
        const r = await imDeliver({ address: it.address, m: c.m, channel: c.channel, text: it.text, sessionId: it.session, reach: false, teachId: it.id })
        if (!r.ok && r.sentParts === 0) {
          // 第 47 条：不知道到没到的也退回待审。记号只会变成 true：先不知道、再放行确定没发，第一次那句仍可能已经到了（发出去了的那一支才清掉）
          Object.assign(it, { state: 'pending', error: r.message, unsure: it.unsure === true || r.outcome === 'unknown' ? true : undefined })
          status.teach.failed += 1
          saveTeach(); writeStatus()
          return { ok: false, error: r.message }
        }
        Object.assign(it, { state: 'sent', decidedAt: Date.now(), sentAt: Date.now(), sentText: r.said, replierUsed: r.replierUsed === true, ...(r.ok ? {} : { error: r.message }), unsure: undefined })
        status.teach.approved += 1
        teachNote(it, 'sent', r.note ?? r.message)
        writeStatus()
        return { ok: true }
      }
      if (action === 'drop') {
        if (it.state !== 'pending') return { ok: false, error: '这一条已经处理过了' }
        const failed = typeof it.error === 'string' && it.error !== '' ? it.error : ''
        Object.assign(it, { state: 'dropped', decidedAt: Date.now() })
        status.teach.dropped += 1
        teachNote(it, 'dropped', failed, failed !== '' && it.unsure === true)
        writeStatus()
        return { ok: true }
      }
      if (action === 'suggest' || action === 'resend') {
        if (action === 'suggest') {
          if (it.state !== 'pending') return { ok: false, error: '这一条已经处理过了' }
          if (typeof text !== 'string') return { ok: false, error: '建议要是一段字' }
          // 「润：」只是她给回复器的记号，主人的那句不交回复器：开头带着就去掉，免得原样发出去
          const s = teachStrip(text)
          if (s === '') return { ok: false, error: '建议是空的' }
          if (s === teachStrip(it.text)) return { ok: false, error: '跟她写的一样，要发就点放行' }
          Object.assign(it, { state: 'suggested', suggestion: s, decidedAt: Date.now(), error: undefined })
          status.teach.suggested += 1
          it.pairError = teachPairAdd(it)
          saveTeach()
        } else if (it.state !== 'suggested') return { ok: false, error: '这一条不用再送' }
        const kept = it.pairError === ''
          ? '两句都记进了你 home 里的 表达对照.md，「差在哪儿」那行空着，留给你自己写：可以写在 im_review 的 diff 里，也可以以后自己改文件。'
          : `这次没记进 表达对照.md（${it.pairError}），两句在${OWNER()}的面板上留着。`
        const told = [
          `你 ${teachClock(it.at)} 要发到 ${teachWhere(it.address)}（${it.address}）的那句，交给${OWNER()}看了，还没发出去（${it.id}）。`,
          `你原来写的：「${it.text}」`,
          `${TEACH_LABEL()}：「${it.suggestion}」`,
          `怎么发你定，用 im_review（id 填 ${it.id}）四选一：发${OWNER()}的这句（cat）；自己重写一句（rewrite，直接发，不再给${OWNER()}看）；还是发你原来那句（mine，写一句为什么，${OWNER()}会看到）；不发（none）。`,
          kept,
        ].join('\n')
        let ok = false
        try { ok = await route({ channel: 'qq', chat: REACH_CHAT, label: ('教学模式 · ' + OWNER()), text: told, role: 'admin' }) } catch (err) { it.error = `没送到她那里：${err?.message ?? err}` }
        if (ok) Object.assign(it, { state: 'asked', error: undefined })
        else it.error ??= '没送到她那里（她的会话现在接不上）'
        saveTeach(); writeStatus()
        return ok ? { ok: true } : { ok: false, error: it.error }
      }
      return { ok: false, error: '不认识的操作' }
    } finally {
      teachBusy.delete(it.id)
    }
  }
  const teachView = (it) => ({
    id: it.id, at: it.at, address: it.address, where: teachWhere(it.address), ja: it.ja, text: it.text,
    replier: REPLIER_OPT_IN_RE.test(it.text), others: it.role === 'member', context: it.context ?? [], state: it.state,
    suggestion: it.suggestion, pick: teachPickOf(it.pick), reason: it.reason, diff: it.diff, rewrite: it.rewrite, sentText: it.sentText,
    replierUsed: it.replierUsed === true, pairError: it.pairError || undefined,
    decidedAt: it.decidedAt, pickedAt: it.pickedAt, error: it.error,
  })

  // 她选：im_review
  const imReview = {
    name: 'im_review',
    description: ('教学模式里，你交给' + OWNER() + '看的那句，' + OWNER() + '给了另一种写法时用。每次都要填 id（送来的消息里写着，像 t-1110-0959）。pick 四选一：cat 发' + OWNER() + '的那句；') +
      ('rewrite 自己重写一句发出去（像 im_send 一样填 text_ja_jp 和 text_zh_cn，发的是 text_zh_cn，不再给' + OWNER() + '看）；') +
      ('mine 还是发你原来那句（reason 写为什么，' + OWNER() + '会看到）；none 不发。diff 可以不填，填了就写进 表达对照.md 那条的「差在哪儿」，用你自己的话。'),
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '那一条的编号，一定要填，像 t-1110-0959（送来的消息里写着）' },
        pick: { type: 'string', enum: ['cat', 'rewrite', 'mine', 'none'], description: 'cat / rewrite / mine / none' },
        text_ja_jp: { type: 'string', description: 'rewrite 时：你重写那句的日语，不会发出去' },
        text_zh_cn: { type: 'string', description: 'rewrite 时：你重写那句的中文，发出去的是这一句' },
        reason: { type: 'string', description: ('mine 时：为什么还是发原来那句（' + OWNER() + '会看到）；别的选法想写也可以') },
        diff: { type: 'string', description: '可以不填：差在哪儿，用你自己的话，写进 表达对照.md' },
      },
      required: ['id', 'pick'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      const id = typeof args?.id === 'string' ? args.id.trim() : ''
      const pick0 = typeof args?.pick === 'string' ? args.pick.trim() : ''
      const pick = pick0 === TEACH_PICK_LEGACY ? 'owner' : pick0 // 旧写法
      const it = teachFind(id)
      const now = Date.now()
      const state = it && teachOverdue(it, now) ? 'expired' : it?.state
      if (state !== 'asked' && state !== 'suggested') {
        const why = {
          pending: (OWNER() + '还没看这一条'), sending: (OWNER() + '放行了，正在发'), picking: '正在照你选的发', sent: (OWNER() + '已经放行，发出去了'),
          dropped: (OWNER() + '没让发'), done: '你已经选过了', expired: '过了 7 天没选，作废了，没发', unsure: '发到一半桥重启了，不知道发出去没有',
        }
        // 她选 mine 时三次漏了 id，原来只回「没有 这一条。」，她以为条目已经出队了。说清楚是哪一样不对、现在还有哪几条在等她
        // 只列真送到她那里的（asked）；suggested 是主人写了建议、还没送到她那里的，编号不给（她没见过那条建议）
        const waiting = teach.items.filter((x) => x.state === 'asked' && !teachOverdue(x, now)).map((x) => x.id)
        const unsent = teach.items.some((x) => x.state === 'suggested') ? (OWNER() + '还有写了建议、没送到你这里的，等' + OWNER() + '再送。') : ''
        const left = (waiting.length > 0 ? `等你选的还有：${waiting.join('、')}。` : '现在没有等你选的。') + unsent
        if (id === '') return { ok: false, message: `id 没填，这次没选、没发。要填那一条的编号（送来的消息里写着）。${left}` }
        return { ok: false, message: it === undefined ? `没有 ${id} 这一条，这次没选、没发。${left}` : `${id} 不在等你选：${why[state] ?? state}。` }
      }
      if (!['owner', 'rewrite', 'mine', 'none'].includes(pick)) return { ok: false, message: 'pick 要填 cat、rewrite、mine、none 里的一个。这次没发' }
      const str = (v) => (typeof v === 'string' ? v.trim() : '')
      const reason = str(args?.reason)
      const diff = str(args?.diff)
      const ja = str(args?.text_ja_jp)
      const zh = str(args?.text_zh_cn)
      if (pick === 'rewrite' && (ja === '' || zh === '')) return { ok: false, message: 'rewrite 要同时填 text_ja_jp（日语）和 text_zh_cn（中文），发出去的是 text_zh_cn。这次没发' }
      if (pick === 'rewrite' && REPLIER_OPT_IN_RE.test(zh) && teachStrip(zh) === '') return { ok: false, message: '「润：」后面是空的，没发' }
      if (pick === 'mine' && reason === '') return { ok: false, message: ('mine 要在 reason 里写一句为什么（' + OWNER() + '会看到）。这次没发') }
      if (teachBusy.has(it.id)) return { ok: false, message: `${it.id} 正在处理。` }
      teachBusy.add(it.id)
      try {
        const settle = (extra) => {
          Object.assign(it, { state: 'done', pick, pickedAt: Date.now(), error: undefined, ...(reason !== '' ? { reason } : {}), ...(diff !== '' ? { diff } : {}), ...extra })
          status.teach.picked += 1
          saveTeach()
          writeStatus()
          // 这一条当初就没记进 表达对照.md：文件里没有可改的，她写的 diff 只在面板上
          if (typeof it.pairError === 'string' && it.pairError !== '') return diff !== '' ? ('（你写的差在哪儿没写进 表达对照.md：这一条当初就没记上；在' + OWNER() + '的面板上留着。）') : ''
          const why = teachPairSettle(it)
          if (why !== '') { it.pairError = why; saveTeach() }
          return why === '' ? '' : `（${diff !== '' ? '你写的差在哪儿' : '这次的选法'}没写进 表达对照.md：${why}；在${OWNER()}的面板上留着。）`
        }
        if (pick === 'none') return { ok: true, message: `没发。${settle({})}` }
        const text = pick === 'owner' ? teachStrip(it.suggestion) : pick === 'rewrite' ? zh : it.text
        const c = teachChannel(it.address)
        if (c.why !== undefined) return { ok: false, message: `${c.why}。这次没发，${it.id} 还等你选` }
        Object.assign(it, { state: 'picking', ...(pick === 'rewrite' ? { rewrite: zh } : {}) })
        saveTeach()
        // 「[戳一戳]」跟 im_send 一样是戳回去，不是一句话
        const r = TEACH_POKE_RE.test(text)
          ? { ...(await pokeBack(it.address)), sentParts: 1, said: '[戳一戳]' }
          : await imDeliver({ address: it.address, m: c.m, channel: c.channel, text, sessionId: it.session, replier: pick !== 'owner', reach: false, teachId: it.id, signal: exec?.signal })
        // 中途被停下的要抛出去，她才看得到到了哪儿（和 im_send 一样）
        const back = (ok, message) => {
          if (exec?.signal?.aborted) throw new DOMException(message, 'AbortError')
          return { ok, message }
        }
        if (!r.ok && r.sentParts === 0) {
          it.state = 'asked'
          status.teach.failed += 1
          saveTeach()
          return back(false, `${String(r.message).replace(/。$/, '')}。${it.id} 还等你选`)
        }
        if (TEACH_POKE_RE.test(text) && r.ok !== true) {
          it.state = 'asked'
          saveTeach()
          return { ok: false, message: `${r.message ?? '没戳成'}。${it.id} 还等你选` }
        }
        const more = settle({ sentText: r.said, sentAt: Date.now(), replierUsed: r.replierUsed === true, ...(r.ok ? {} : { error: r.message }) })
        return back(r.ok, `${r.message}${more}`)
      } finally {
        teachBusy.delete(it.id)
      }
    },
  }

  // 面板的接口：只认 DSH 自己的鉴权（拿不到就拒，这条路由能以她的名义发消息），再认本机同源。
  // 宿主的 WebServer 在派发前自己鉴权（路由写明 auth 'required'），过了才把认出来的 peer 当第三个参数交给 handler。
  // 门（teachAuth）：认宿主交来的 peer；没交 peer 再找 connection.admit(req) 认一遍；都拿不到可信的结果 = 503（失败即关）
  const teachConnection = (c) => {
    for (const get of [() => c.get?.('connection'), () => Reflect.get(c, 'connection'), () => c.root?.connection, () => ctx.get?.('connection')]) {
      try {
        const conn = get()
        if (typeof conn?.admit === 'function') return conn
      } catch { /* 换下一个*/ }
    }
    return null
  }
  /** 宿主认出来的 peer：主人、没断开才放行（回 undefined）；断开 401、不是主人 403、形状不对 503*/
  const teachPeerVerdict = (peer) => {
    if (peer === null || typeof peer !== 'object') return 503
    let aborted
    let kind
    try { aborted = peer.signal?.aborted; kind = peer.principal?.kind } catch { return 503 }
    if (typeof aborted !== 'boolean') return 503
    if (aborted) return 401
    return kind === 'owner' ? undefined : 403
  }
  /** 回 undefined = 放行；数字 = 拒的状态码。status.teach.auth 记最后一次走的哪一道*/
  const teachAuth = (c, req, peer) => {
    const via = (v) => { if (status.teach.auth !== v) { status.teach.auth = v; statusDirty = true } }
    if (peer !== undefined) {
      via('peer')
      return teachPeerVerdict(peer)
    }
    const conn = teachConnection(c)
    if (typeof conn?.admit === 'function') {
      via('admit')
      let a
      try {
        let url = ''
        try { url = new URL(String(req.url ?? '/'), `http://${String(req.headers?.host ?? '127.0.0.1')}`).href } catch { url = '' }
        a = conn.admit({ headers: req.headers, method: req.method, url, socket: req.socket })
      } catch { return 503 }
      if (a !== null && typeof a === 'object' && Object.hasOwn(a, 'peer')) return teachPeerVerdict(a.peer)
      if (a !== null && typeof a === 'object' && [401, 403, 503].includes(a.rejection)) return a.rejection
      return 503
    }
    via('none')
    return 503
  }
  const teachSameOrigin = (req) => {
    const host = String(req.headers?.host ?? '')
    if (host === '') return true
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false
    const pick = String(req.headers?.origin || req.headers?.referer || '')
    if (pick === '') return true
    try {
      const u = new URL(pick)
      if (u.host.toLowerCase() === host.toLowerCase()) return true
      return `${u.hostname}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`.toLowerCase() === host.toLowerCase()
    } catch { return false }
  }
  const teachJson = (res, code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj))
  }
  const teachBody = (req) => new Promise((resolve) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    req.on('data', (c) => {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(String(c))
      size += b.length
      if (size > 64_000) { finish(null); req.destroy(); return }
      chunks.push(b)
    })
    req.on('end', () => { try { finish(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { finish(null) } })
    req.on('error', () => finish(null))
  })
  /** 面板拿的列表：没处理完的一条不落，处理完的给最近 50 条*/
  const teachList = (now) => {
    const items = teach.items.map((it) => teachOverdue(it, now) ? { ...it, state: 'expired' } : it)
    const open = items.filter((it) => !TEACH_FINAL.has(it.state))
    const when = (it) => it.pickedAt ?? it.decidedAt ?? it.at
    const fin = items.filter((it) => TEACH_FINAL.has(it.state)).sort((a, b) => when(b) - when(a)).slice(0, 50)
    return [...open, ...fin].map(teachView)
  }
  const teachHandler = (c) => async (req, res, peer) => {
    try {
      const denied = teachAuth(c, req, peer) // 第 61 条：认宿主交来的 peer / connection.admit；都拿不到 503
      if (denied !== undefined) {
        status.teach.authDenied += 1
        statusDirty = true
        return teachJson(res, denied, { ok: false, error: denied === 503 ? '拿不到 DSH 的信任栅栏，不放行' : '没通过 DSH 的信任栅栏' })
      }
      if (!teachSameOrigin(req)) return teachJson(res, 403, { ok: false, error: '只接受本机同源请求' })
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname.replace(/^\/api\/fish-bridge\/teach/, '') || '/'
      if (req.method === 'GET' && path === '/state') {
        teachSeenAt = Date.now()
        const session = url.searchParams.get('session')
        return teachJson(res, 200, {
          ok: true, on: teach.on, now: teachSeenAt, mine: session === null ? null : session === mainSessionId(),
          items: teachList(teachSeenAt), lastError: status.teach.lastError, lastErrorAt: status.teach.lastErrorAt,
          fullName: OWNER_FULL(), label: OWNER(),
        })
      }
      if (req.method === 'POST' && (path === '/mode' || path === '/act')) {
        const body = await teachBody(req)
        if (body === null || typeof body !== 'object' || Array.isArray(body)) return teachJson(res, 400, { ok: false, error: '请求不对' })
        if (path === '/mode') {
          if (typeof body.on !== 'boolean') return teachJson(res, 400, { ok: false, error: 'on 要是 true 或 false' })
          const was = teach.on
          teach.on = body.on
          if (!saveTeach()) { teach.on = was; return teachJson(res, 500, { ok: false, error: status.teach.lastError }) }
          status.teach.on = teach.on
          if (teachErrKind === 'load') teachErrClear('load')
          note({ teachMode: teach.on ? 'on' : 'off' })
          writeStatus()
          return teachJson(res, 200, { ok: true, on: teach.on })
        }
        const r = await teachAct({ id: body.id, action: body.action, text: body.text })
        return teachJson(res, r.ok ? 200 : 409, r)
      }
      return teachJson(res, 404, { ok: false, error: '没有这个接口' })
    } catch (err) {
      try { teachJson(res, 500, { ok: false, error: String(err?.message ?? err).slice(0, 200) }) } catch { /* 已经回过了*/ }
    }
  }
  ctx.inject?.(['webServer'], (inner) => {
    if (typeof inner?.webServer?.register !== 'function' || !LB_FEAT.teach) return // 第 54 条
    const mount = () => inner.webServer.register({ kind: 'prefix', path: '/api/fish-bridge/teach', auth: 'required', handler: teachHandler(inner) })
    try {
      if (typeof inner.effect === 'function') inner.effect(mount, 'local-bridge: 教学模式面板')
      else mount()
    } catch (err) {
      teachErr('mount', `面板的接口没挂上：${String(err?.message ?? err).slice(0, 160)}`)
    }
  })

  // 第 47 条：im_send 发 QQ 时出了错，分清「确实没发」和「不知道到没到」（分法照第 30 条 qzoneOutcome）。
  // 以前一律回「没发出去」：超时、发出去之后断线时她照着重发，群里就出现两遍（拆句时前面那几条也会再发）。
  // - notsent：发之前就被拒了。onebot 发送前的拒绝是 OneBotNotConnectedError、文案正好是「OneBot WebSocket not connected」
  //   （发出去之后断线也是同一个错误类，文案是 WS closed / transport stopped，所以只能按文案分，不能按类名）；桥这边还没接上 onebot；地址不对。
  // - refused：QQ 那头回了 retcode，明确说没发成（文案里带超时的不算，那头可能已经发出去了）。
  // - unknown：超时、发出去之后断线、传输出错、认不出的。
  // 别的渠道（我的世界、尖塔、claude:desk）照旧都算没发出去
  const IM_STOPPED = '这一轮被停下了'
  const imSendOutcome = (channelName, err) => {
    if (err?.message === IM_STOPPED) return 'notsent' // 这边自己停的：下一条根本没交出去
    if (channelName === 'telegram') return err?.code >= 400 && err.code < 500 ? 'refused' : 'unknown'
    if (channelName !== 'qq') return 'notsent'
    const msg = String(err?.message ?? err)
    if (qqBeforeWrite(err) || err?.code === 'QQ_PENDING_STOP') return 'notsent'
    if (msg === QQ_NOT_ATTACHED || /^invalid chat target: /.test(msg)) return 'notsent'
    if (/\bretcode -?\d+/.test(msg) && !/timed out|timeout|超时/i.test(msg)) return 'refused'
    return 'unknown'
  }
  // 第 68 条：发成时交回给 dsh-fish 的那几样（不进给她看的字）。to 只写渠道、不带号；发到主人的私聊 who 记成 owner，发到群 scene 记成 group
  const imSentFor = (address, said) => {
    if (typeof said !== 'string' || said.trim() === '') return {}
    const group = /^(?:qq:group:|telegram:-)/.test(address)
    const to = address.startsWith('telegram:') ? (group ? 'Telegram 群聊' : address === 'telegram:owner' ? 'Telegram 私聊' : 'Telegram')
      : address.startsWith('qq:') ? (group ? 'QQ 群' : 'QQ 私聊')
      : address === 'claude:desk' ? 'Claude 的 desk' : address.startsWith('mc:') ? '我的世界' : address.startsWith('vrc:') ? 'VRChat 头顶' : ''
    return { said, ...(to !== '' ? { to } : {}), ...(address === OWNER_ADDRESS || address === 'telegram:owner' ? { who: { id: 'owner', name: '' } } : group ? { scene: 'group' } : {}) }
  }
  /** 两条之间歇一下；这一轮被停下了就不歇了*/
  const imGap = (ms, signal) => new Promise((resolve) => {
    const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', end); resolve() }
    const timer = setTimeout(end, ms)
    if (signal?.aborted) end()
    else signal?.addEventListener('abort', end, { once: true })
  })
  /** 真发出去。结果的 outcome：sent / notsent / refused / unknown（第 47 条）*/
  const imDeliver = async ({ address, m, channel, text, sessionId, replier = true, reach = true, callId = undefined, teachId = undefined, replyTo = undefined, signal = undefined }) => {
    // 第 13 条：她在开头写「润：」的那一条才交给回复器；其余照她写的发。主人的那句不交
    const optIn = m[1] !== 'telegram' && replier && REPLIER_OPT_IN_RE.test(text)
    const plain = optIn ? text.replace(REPLIER_OPT_IN_RE, '').trim() : text
    if (plain === '') { try { ledgerDeliveryEnd({ address, outcome: 'notsent', reason: 'empty', sentParts: 0, of: 0, sessionId, callId, teachId }) } catch { /* 第 49 条：记不上只计数*/ } return { ok: false, outcome: 'notsent', sentParts: 0, message: '「润：」后面是空的，没发' } }
    const group = address.match(/^qq:group:(\d+)$/)
    const replied = replier ? await replierSay(address, group?.[1], plain, optIn) : {}
    const said = replied.text ?? plain
    // 第 15 条：QQ 上她的换行、一段太长的句末，拆成几条依次发；回复器那一句本来就短，不拆
    // Telegram 一条装不下的由它那边拆（长度怎么算是它的事），发到第几条照样在这里记
    const parts = m[1] === 'qq' && replied.text === undefined ? splitForChat(said) : channel.split?.(said) ?? [said]
    let sentParts = 0
    // Telegram：同一个聊天前一句（可能在等限流、可能分了几条）发完才轮到这一句
    const turnDone = await channel.turn?.(m[2])
    try {
      for (const [i, part] of parts.entries()) {
        if (i > 0) await imGap(splitGap(part), signal)
        // 主人按了停、宿主要关了：已经交出去的收不回来，没交的到这儿为止
        if (signal?.aborted) throw new Error(IM_STOPPED)
        const sentIds = await channel.send(m[2], part, { replyTo: i === 0 ? replyTo : undefined, signal })
        if (m[1] === 'qq' && sentIds?.queued) return sentIds
        sentParts += 1
        try { ledgerDelivered({ address, text: part, i, of: parts.length, ids: sentIds, sessionId, callId, teachId, replierUsed: replied.text !== undefined }) } catch { /* 第 49 条：记不上只计数*/ }
        try { factRealtimeOutbound({ address, text: part, ids: sentIds, channel }) } catch { /* ignore*/ }
        if (group !== null) groupSpoke(group[1], part)
      }
    } catch (err) {
      const why = String(err?.message ?? err)
      const outcome = imSendOutcome(m[1], err)
      try { ledgerDeliveryEnd({ address, outcome, sentParts, of: parts.length, sessionId, callId, teachId }) } catch { /* 第 49 条：记不上只计数*/ }
      if (sentParts > 0 && outcome !== 'unknown') handedHook.part({ callId, i: sentParts - 1, of: parts.length, replierUsed: replied.text !== undefined, exact: true }) // 第 71 条
      // Telegram 的一条能装几千字，被停下的停在第几条她也料不到：说清没发的从哪一句开始
      const next = m[1] === 'telegram' || why === IM_STOPPED ? parts[sentParts + (outcome === 'unknown' ? 1 : 0)] : undefined
      const from = next !== undefined ? `没发的从「${[...next.replace(/\s+/g, ' ')].slice(0, 20).join('')}」开始。` : ''
      if (outcome !== 'unknown') {
        if (sentParts === 0) return { ok: false, outcome, sentParts, message: `没发出去：${why}` }
        return { ok: false, outcome, sentParts, said, message: `只发出去前 ${sentParts} 条，后面没发出去：${why}${from !== '' ? `。${from}` : ''}` }
      }
      // 第 47 条：不知道到没到。不自动重发、不挡同样的话：照实说，叫她先翻一下那个聊天。拆句时说清前几条发出去了、第几条不知道、后面几条没发。
      // note 是给教学模式便条用的同一句（便条跟着下一条消息进她的会话，不写工具名，说法同第 40 条）
      const rest = parts.length - sentParts - 1
      const after = rest > 0 ? `，后面 ${rest} 条没发` : ''
      const head = parts.length === 1 ? '不知道这句到没到' : sentParts === 0 ? `第 1 条不知道到没到${after}` : `前 ${sentParts} 条发出去了；第 ${sentParts + 1} 条不知道到没到${after}`
      // Telegram 没有聊天记录可翻，只能照实说可能丢了
      if (m[1] === 'telegram') {
        const message = `${head}（${why}）。对方可能没收到，也可能已经收到了，请勿照原样重复发送，可以问一声对方收到没有。${from}`
        return { ok: false, outcome, sentParts, ...(sentParts > 0 ? { said } : {}), message }
      }
      return {
        ok: false, outcome, sentParts, ...(sentParts > 0 ? { said } : {}),
        message: `${head}（${why}）。可能已经发出去了：先用 ${QQ_HISTORY_TOOL} 翻一下 ${address} 最近几条，再决定要不要重发。`,
        note: `${head}（${why}），可以翻一下那个聊天的记录看看。`,
      }
    } finally {
      turnDone?.()
    }
    if (reach) {
      const r = reaching.get(sessionId)
      if (r?.state === 'running' && address === OWNER_ADDRESS) r.sent += 1
    }
    try { ledgerDeliveryEnd({ address, outcome: 'sent', sentParts, of: parts.length, sessionId, callId, teachId }) } catch { /* 第 49 条：记不上只计数*/ }
    if (parts.length > 1) status.router.split = (status.router.split ?? 0) + 1
    status.router.sent += 1
    talkSpoke(address)
    note({ session: sessionId, imSent: address, chars: said.length, ...(replied.text !== undefined ? { replier: true } : {}) })
    writeStatus()
    const how = replied.text !== undefined
      ? `发出去的是：「${said}」（回复器照你的意思换的说法）。`
      : replied.drifted ? '（回复器改得离你的意思太远，没用它的，按你写的原话发了。）'
        : replied.failed ? '（回复器没连上，按你写的原话发了。）'
          : optIn && replied.off ? '（回复器现在没开，「润：」去掉后按原话发了。）' : ''
    const split = parts.length > 1 ? `分成 ${parts.length} 条发的。` : ''
    // 撤了后面那句（「想配张表情包就接着发；没别的要发就停，不用再写什么」）：每发一条都收到一次的规则。
    // 桌面汇报回来也不放回去：当初汇报是把旧汇报从她上下文里藏掉之后才没的，不是这句管住的
    return { ok: true, outcome: 'sent', sentParts, said, replierUsed: replied.text !== undefined, message: `已发到 ${address}。${split}${how}`.trimEnd() }
  }

