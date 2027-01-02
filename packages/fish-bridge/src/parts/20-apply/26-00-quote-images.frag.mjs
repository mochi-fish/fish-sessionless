  // ---- 38. 引用里的图（她只看到「[图片]」）----
  // onebot 展开引用时只留文字：expandQuote → segmentText 只取 parseMessage(...).text，原消息里的图在那一步扔了。
  // 桥接管 expandQuote：get_msg 拿到原消息（有 @ 判定那一步核过的就直接用，次数和原来一样），文字照 onebot 原来的拼法，
  // 原消息里的图（最多 3 张）用 onebot 的下载器另开一份严的（不收内网和本机地址、每一跳都查、8MB、只下 QQ 图床），
  // 换成和直接发图一样的「[图片:路径]」「[表情包:路径]」，她照样用 read_image 看。
  // 下载失败、超时（8 秒）、拼法对不上、有人手打了「[图片]」：留着原来的样子，消息照常送她。语音、视频、文件不碰。
  // 被引用的不是主人、也不是她，这一轮就算「有别人的话」（和带着群友原话一样标 x：不发说说、不用眼耳嘴）。
  const QUOTE_IMAGE_MAX = 3
  const QUOTE_IMAGE_TIMEOUT_MS = 8000
  const QUOTE_IMAGE_MAX_BYTES = 8 * 1024 * 1024
  const QUOTE_IMAGE_HOST_RE = /(?:^|\.)(?:qpic\.cn|multimedia\.nt\.qq\.com\.cn|gxh\.vip\.qq\.com)$/i
  const QUOTE_ADMIN_QQ = REACH_CHAT.slice('private:'.length)
  const quoteScope = new AsyncLocalStorage() // 正在过 onebot 管道的那条消息：{ others }
  let quoteLib = null // { parseMessage, cqUnescape, store }：拿不到 onebot 的这几样，引用就照原来的样子
  // expanded 展开了几次；images 下下来几张；failed 试了没下下来；hostRefused 不是 QQ 图床没下；mismatch 拼法或占位对不上整段没换；
  // timeouts 超时；quotedOthers 引用了别人
  status.quote = { state: 'off', expanded: 0, images: 0, failed: 0, hostRefused: 0, mismatch: 0, timeouts: 0, quotedOthers: 0, lastError: '' }
  const quoteHostOk = (url) => {
    try {
      const u = new URL(String(url))
      return (u.protocol === 'https:' || u.protocol === 'http:') && QUOTE_IMAGE_HOST_RE.test(u.hostname)
    } catch { return false }
  }
  // 第 40 条：onebot 0.10.0 的 expandQuote 自己把引用里的 image 段都下了（主媒体库，内网地址也下、不限张数），
  // 下好的另起一行写成「[引用里的图片:完整路径]」，拼法跟 quoteWithImages 认的对不上，第 38 条就整段放过、限制全落空。
  // 交给它的改成一份拷贝：image 段换成文字段，字和 onebot 的 parseMessage 给 image 段拼的一样（普通图「[图片]」，
  // sub_type 是 1 的表情包「[表情包:file 或 url]」），它就不下图、拼出来也和 0.9.19 一样；下图还是 quoteWithImages 拿真的 data 做
  const quoteTextOnly = (data) => {
    if (data === null || typeof data !== 'object' || !Array.isArray(data.message) || !data.message.some((s) => s?.type === 'image')) return data
    const label = (d) => {
      const sub = d?.sub_type ?? d?.['sub-type']
      if (String(sub) !== '1') return '[图片]'
      const name = d?.file || d?.url
      return name ? `[表情包:${name}]` : '[表情包]'
    }
    return { ...data, message: data.message.map((s) => (s?.type === 'image' ? { type: 'text', data: { text: label(s.data) } } : s)) }
  }
  /**
   * 第 43 条：onebot 拼「[引用]昵称: 原话」用的是被引用那条的 sender.nickname。被引用的不是主人时，交给它的拷贝里昵称先过冒充记号那道
   * （notOwnerShown：记号哪儿有都去，正好叫「主人」「你」的、自己写成「主人（一串数字）」的带上真的 QQ 号；去完是空的用 QQ 号）。
   * 原来的 data 不改。合并转发里节点的昵称是 onebot 自己展开的，桥不经手，没改
*/
  const quoteNickShown = (data) => {
    if (data === null || typeof data !== 'object' || data.sender === null || typeof data.sender !== 'object' || typeof data.sender.nickname !== 'string') return data
    const uid = String(data.sender.user_id ?? data.user_id ?? '')
    if (uid === OWNER_QQ) return data
    const n = notOwnerShown(data.sender.nickname, uid) || uid
    return n === data.sender.nickname ? data : { ...data, sender: { ...data.sender, nickname: n } }
  }
  /** 引用原文里的图下下来，换进 onebot 拼好的那段引用文字；拿不准的一律原样返回*/
  const quoteWithImages = async (bridgeInstance, data, text) => {
    if (quoteLib === null || typeof text !== 'string' || text === '') return text
    const segments = Array.isArray(data?.message) ? data.message : undefined
    const raw = typeof data?.raw_message === 'string' ? data.raw_message : ''
    const parsed = quoteLib.parseMessage(segments, raw)
    const name = data?.sender?.nickname ?? ''
    const head = ['[引用]' + (name !== '' ? name + ': ' : ''), name !== '' ? '引用了 ' + name + ' 的话：' : '引用了一句：'].find((h) => text === h + quoteLib.cqUnescape(parsed.text))
    if (head === undefined) return text
    const refs = (Array.isArray(parsed.media) ? parsed.media : []).filter((m) => m?.kind === 'image')
    if (refs.length === 0) return text
    // 占位和图对得上才换：普通图一张一个「[图片]」，表情包一张一个它自己的标签（有人手打了同样的字就对不上，不换）
    const plainCount = refs.filter((r) => typeof r.stickerLabel !== 'string').length
    const countOf = (s) => parsed.text.split(s).length - 1
    const labelsOk = refs.every((r) => typeof r.stickerLabel !== 'string' || countOf(r.stickerLabel) === refs.filter((x) => x.stickerLabel === r.stickerLabel).length)
    if (countOf('[图片]') !== plainCount || !labelsOk) {
      status.quote.mismatch += 1
      return text
    }
    // 只有 file 的图：问 get_image 要地址，地址也只收 QQ 图床
    const resolveHash = async (kind, file) => {
      if (kind !== 'image') return undefined
      const res = await bridgeInstance.guardedConnectionCall('get_image', { file })
      const url = typeof res?.url === 'string' ? res.url : undefined
      return url !== undefined && quoteHostOk(url) ? { url } : undefined
    }
    const fetchOne = async (ref) => {
      if (typeof ref.url === 'string' && ref.url !== '') {
        if (!quoteHostOk(ref.url)) { status.quote.hostRefused += 1; return { refused: true } }
        return quoteLib.store.resolve({ kind: 'image', url: ref.url }, resolveHash)
      }
      if (typeof ref.file === 'string' && ref.file !== '' && !ref.file.startsWith('file://')) return quoteLib.store.resolve({ kind: 'image', file: ref.file }, resolveHash)
      return undefined
    }
    const got = []
    const work = (async () => {
      for (const ref of refs.slice(0, QUOTE_IMAGE_MAX)) {
        let r
        try { r = await fetchOne(ref) } catch { r = undefined }
        got.push(r)
      }
    })()
    let timer
    const timedOut = await Promise.race([work.then(() => false), new Promise((r) => { timer = setTimeout(() => r(true), QUOTE_IMAGE_TIMEOUT_MS) })])
    clearTimeout(timer)
    if (timedOut) status.quote.timeouts += 1
    const done = got.slice() // 超时以后后台还在下的不等
    let body = parsed.text
    let cursor = 0
    refs.forEach((ref, i) => {
      const sticker = typeof ref.stickerLabel === 'string'
      const ph = sticker ? ref.stickerLabel : '[图片]'
      const at = body.indexOf(ph, cursor)
      if (at < 0) return
      const path = typeof done[i]?.path === 'string' ? done[i].path : null
      let piece
      if (path !== null) { piece = `[${sticker ? '表情包' : '图片'}:${path}]`; status.quote.images += 1 }
      else {
        piece = sticker ? '[表情包]' : '[图片]'
        if (i < QUOTE_IMAGE_MAX && done[i]?.refused !== true) status.quote.failed += 1
      }
      body = body.slice(0, at) + piece + body.slice(at + ph.length)
      cursor = at + piece.length
    })
    statusDirty = true
    return head + quoteLib.cqUnescape(body)
  }

  // 只有写入前的断线能等重连。WS closed / transport stopped 可能已有消息在途。
  const qqBeforeWrite = (err) => err?.name === 'OneBotNotConnectedError' && err.message === 'OneBot WebSocket not connected'
  const qqOutbox = (bridge) => {
    const connection = bridge.deps?.connection
    if (typeof connection?.onStatus !== 'function' || typeof connection.connected !== 'boolean') return null
    const pending = new Map()
    let stopped = false
    let reconnects = 0
    const onStatus = connection.onStatus
    connection.onStatus = function (up) {
      onStatus.call(this, up)
      if (!up) return
      reconnects += 1
      for (const item of pending.values()) item.resume?.()
    }
    const stop = () => {
      stopped = true
      connection.onStatus = onStatus
      for (const item of pending.values()) item.resume?.()
      pending.clear()
    }
    // 暂存的是投递循环停下来的位置。交回工具的结果先报待发，真正送到才走原来的回执和记账。
    const deliver = ({ channel, address, text, replyTo, fwdNodes, sessionId, exec }, run) => {
      const key = JSON.stringify([sessionId, address, replyTo, fwdNodes, text])
      const queued = (duplicate) => {
        try { ledgerImSendEarly({ exec, address, status: 'queued', reason: duplicate ? 'qq-duplicate' : 'qq-offline' }) } catch { /* 账本失败不改变投递 */ }
        return { ok: false, queued: true, message: duplicate
          ? '同一条 QQ 消息已经在待发中，请勿重复发送。'
          : 'QQ 未发出的部分已暂存，连上后按顺序发送。最多保留 15 分钟，退出后清空。请勿重复发送。' }
      }
      if (pending.has(key)) return queued(true)
      const parked = Promise.withResolvers()
      const item = { address }
      const first = () => [...pending.values()].find((p) => p.address === address)
      const cancel = (why) => Object.assign(new Error(why), { code: 'QQ_PENDING_STOP' })
      const { signal } = exec
      const sendPart = async (send, chat, body, opts) => {
        for (;;) {
          if (stopped || bridge.stopping) throw cancel('QQ 已停止')
          if (signal?.aborted) throw new Error(IM_STOPPED)
          if (item.until && Date.now() >= item.until) throw cancel('QQ 待发已过期')
          const head = first()
          const generation = reconnects
          if (connection.connected && (!head || head === item)) {
            if (item.until) {
              if (mainSessionId() !== sessionId || teach.on) throw cancel('会话或审批状态已变化')
              const refs = send === channel.forward
                ? body.map((node) => node.id).filter(Boolean)
                : [opts?.replyTo ?? /^\s*\[\[reply:([^\]\s]+)\]\]/.exec(body)?.[1]].filter(Boolean)
              if (refs.length) {
                const revoked = dikeLoadTombstoneIds()
                if (refs.some((id) => revoked.has(id))) throw cancel('待发引用已撤回')
              }
            }
            try {
              return await send(chat, body, opts)
            } catch (err) {
              if (!qqBeforeWrite(err)) throw err
              // 内嵌转发、长文转图可能在同一次调用里发过一部分。
              const threshold = bridge.deps.config?.textImageThreshold
              if (send === channel.send && (/\[\[\s*qq_forward/i.test(body) || (threshold > 0 && body.length > threshold))) throw new Error('QQ 断开前可能已经发出一部分')
              if (stopped || signal?.aborted || generation !== reconnects) continue
            }
          }
          if (!item.until) {
            // 并发调用可能一起通过入口检查，等正文准备好或写入前报错时才发现另一份。
            if (pending.has(key)) return queued(true)
            if (pending.size >= 20) throw cancel('QQ 待发已满')
            item.until = Date.now() + 15 * 60_000
            pending.set(key, item)
            parked.resolve(queued(false))
          }
          await new Promise((resolve) => {
            item.resume = resolve
            item.timer = setTimeout(resolve, item.until - Date.now())
            signal?.addEventListener('abort', resolve, { once: true })
          })
          clearTimeout(item.timer)
          signal?.removeEventListener('abort', item.resume)
          item.resume = null
        }
      }
      const done = run({
        send: (...args) => sendPart(channel.send, ...args),
        forward: (...args) => sendPart(channel.forward, ...args),
      }).finally(() => {
        if (pending.get(key) === item) {
          pending.delete(key)
          first()?.resume?.()
        }
      })
      return Promise.race([done, parked.promise])
    }
    return { deliver, stop }
  }

  // QQ：接管 dsh-onebot-qq 交消息给会话的那一步，发消息借它的 sendToChat
  const attachQQ = async () => {
    const mod = await import(pathToFileURL(ONEBOT_BRIDGE_JS).href)
    const proto = mod?.ChatBridge?.prototype
    const needed = ['dispatchFollowup', 'steerMessage', 'onSessionEvent', 'sendToChat', 'prefixTurn']
    if (needed.some((n) => typeof proto?.[n] !== 'function')) {
      throw new Error('dsh-onebot-qq 的 ChatBridge 没有预期的方法，可能升级改过了')
    }
    const original = {
      dispatchFollowup: proto.dispatchFollowup, steerMessage: proto.steerMessage, onSessionEvent: proto.onSessionEvent, processInbound: proto.processInbound, buildBody: proto.buildBody,
      expandQuote: proto.expandQuote, handleInbound: proto.handleInbound,
    }
    // 第 11 条要用 onebot 自己的群白名单判断和消息归一化；拿不到就不记群里的话，别的照旧
    try {
      const libDir = dirname(ONEBOT_BRIDGE_JS)
      const chat = await import(pathToFileURL(join(libDir, 'chat.js')).href)
      const inbound = await import(pathToFileURL(join(libDir, 'inbound.js')).href)
      if (typeof chat?.groupAllowed === 'function' && typeof inbound?.normalizeOneBot11 === 'function' && typeof original.processInbound === 'function') {
        onebotGroupAllowed = chat.groupAllowed
        onebotNormalize = inbound.normalizeOneBot11
      }
    } catch (err) {
      status.groups.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    }
    // 第 38 条：引用里的图要用 onebot 的消息解析和下载器（另开一份严的）；拿不到就照原来的样子
    try {
      const libDir = dirname(ONEBOT_BRIDGE_JS)
      const cq = await import(pathToFileURL(join(libDir, 'cq.js')).href)
      const media = await import(pathToFileURL(join(libDir, 'media.js')).href)
      if (typeof cq?.parseMessage === 'function' && typeof cq?.cqUnescape === 'function' && typeof media?.MediaStore === 'function' && typeof media.MediaStore.prototype?.resolve === 'function') {
        quoteLib = {
          parseMessage: cq.parseMessage,
          cqUnescape: cq.cqUnescape,
          store: new media.MediaStore(ONEBOT_MEDIA_DIR, 6, 2048, { maxBytes: QUOTE_IMAGE_MAX_BYTES, allowPrivateHosts: false }),
        }
      }
    } catch (err) {
      status.quote.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    }
    let bridge = null
    let outbox = null
    const seen = (instance) => {
      if (bridge === instance) return
      outbox?.stop()
      bridge = instance
      groupBridge = instance
      outbox = qqOutbox(instance)
      status.router.qq = 'attached'
      writeStatus()
    }
    // 宿主每个会话事件都会经过这里：借它拿到 onebot 的实例
    proto.onSessionEvent = function (...args) {
      seen(this)
      return original.onSessionEvent.apply(this, args)
    }
    // 第 72 条：DSH 刚开、还没有会话事件的时候也要拿得到它：往连接里递一个空事件，它不认，可是经过这里
    if (typeof original.handleInbound === 'function') {
      proto.handleInbound = function (...args) {
        seen(this)
        missedHook.heard(...args)
        return original.handleInbound.apply(this, args)
      }
    }
    // 第 24 条：有表情包的消息一张一张解析，表情包标成「[表情包:路径]」（@ 她的那条、私聊、合并转发都走这里）。
    // 不能整条下完再按下标贴标：onebot 下载失败时占位留着，下一张的路径会前移，标签就错位了
    if (typeof original.buildBody === 'function') {
      proto.buildBody = async function (text, media, chatId) {
        const list = Array.isArray(media) ? media : []
        const images = list.filter((m) => m?.kind === 'image')
        if (!images.some(isStickerRef)) return original.buildBody.call(this, text, media, chatId)
        let out = String(text)
        let cursor = 0
        for (const ref of images) {
          const at = out.indexOf('[图片]', cursor)
          if (at < 0) break
          const got = String(await original.buildBody.call(this, '[图片]', [ref], chatId))
          const piece = isStickerRef(ref) ? got.replace(/^\[图片/, '[表情包') : got
          out = out.slice(0, at) + piece + out.slice(at + '[图片]'.length)
          cursor = at + piece.length
        }
        const others = list.filter((m) => m?.kind !== 'image')
        return others.length > 0 ? original.buildBody.call(this, out, others, chatId) : out
      }
    }
    // 第 38 条：引用里的图。get_msg 由这里调（有核过的就用核过的），文字交给 onebot 原来的函数拼，再把图下下来换进去
    if (typeof original.expandQuote === 'function') {
      const expandQuoteBridge = async function (messageId, verifiedData) {
        seen(this)
        const idText = String(messageId ?? '').trim()
        // 第 42 条：拿不到 onebot 的解析和下载器（quoteLib 是 null）时也由这里调 get_msg、交去掉图的拷贝：
        // 以前交的是 undefined，onebot 0.10.0 会自己 get_msg、自己下图（它只看交进来的 data.message 里有没有 image 段）。id 不是数字的 onebot 自己就不展开
        if (!/^-?\d+$/.test(idText)) return original.expandQuote.call(this, messageId, quoteTextOnly(quoteNickShown(verifiedData)))
        let data = verifiedData
        if (data === undefined || data === null) {
          try { data = await this.guardedConnectionCall('get_msg', { message_id: Number(idText) }) } catch (err) {
            // 和 onebot 原来一样：展开失败就是空引用
            status.quote.lastError = `${new Date().toISOString()} get_msg ${String(err?.message ?? err).slice(0, 120)}`
            statusDirty = true
            return ''
          }
        }
        // 被引用的不是主人、也不是她，这一轮算有别人的话
        const sender = String(data?.sender?.user_id ?? data?.user_id ?? '')
        const selfId = String(this?.deps?.connection?.selfId ?? '') || FISH_QQ
        const scope = quoteScope.getStore()
        if (scope !== undefined && sender !== '' && sender !== QUOTE_ADMIN_QQ && sender !== selfId) {
          scope.others = true
          status.quote.quotedOthers += 1 // 引用了别人（这一轮是不是主人叫的，在 dispatchFollowup 里才定）
        }
        // 第 40 条：交给 onebot 的是去掉图的拷贝（0.10.0 不自己下图、拼法和 0.9.19 一样），下图用真的 data
        // 第 42 条：get_msg 回的不是东西（null）也交一个空的过去：交 null onebot 会当没给、自己再 get_msg 一次、自己下图
        // 第 43 条：被引用的不是主人时，交给 onebot 的拷贝里昵称过冒充记号那道（quoteNickShown）；quoteWithImages 用同一份，拼法才对得上
        const shown = quoteNickShown(data ?? {})
        const text = await original.expandQuote.call(this, messageId, quoteTextOnly(shown))
        status.quote.expanded += 1
        statusDirty = true
        // 第 42 条：没有 onebot 的下载器：图不下，文字照 onebot 拼的（交过去的拷贝里已经没有图，0.10.0 也不会自己下）
        if (quoteLib === null) { status.quote.state = 'no-onebot-lib'; status.quote.textOnly = (status.quote.textOnly ?? 0) + 1; return text }
        // 没有 quoteScope（第 11 条的入站包装没装上）就分不出要不要标 x：图不下，照原来的样子，状态里写明，上线体检拦得住
        if (scope === undefined) { status.quote.state = 'no-scope'; return text }
        try { return await quoteWithImages(this, shown, text) } catch (err) {
          status.quote.failed += 1
          status.quote.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 120)}`
          return text
        }
      }
      // 第 48 条：外面再包一层，把这条消息交给 onebot 的引用原串记进 quoteScope（quotes）：取主人的正文记 heard 时按原串整段裁掉被引用的那段
      proto.expandQuote = async function (...args) {
        const scope = quoteScope.getStore()
        const out = await expandQuoteBridge.apply(this, args)
        if (scope !== undefined && typeof out === 'string' && out !== '') (scope.quotes ??= []).push(out)
        return out
      }
      status.quote.state = quoteLib === null ? 'no-onebot-lib' : 'on'
    }
    // 群消息在 onebot 的 @ 判定之前先记下来；没叫到她的那些交给第 11 条决定要不要让她看
    if (onebotGroupAllowed !== null) {
      const inboundBridge = async function (rawInbound) {
        let inbound = rawInbound
        try { inbound = stickerInbound(rawInbound) } catch (err) { warn(`表情包没归一化：${err?.message ?? err}`) }
        // 第 42 条：叫她的那一句（onebot 自己拼的抬头和 <user_message nickname="…">）里，别人名字末尾的「（主人）」「（他）」去掉（主人自己的不动）
        const unmarked = notOwnerInbound(inbound)
        if (unmarked !== inbound) { inbound = unmarked; status.groups.nickUnmarked = (status.groups.nickUnmarked ?? 0) + 1; statusDirty = true }
        try {
          if (await fishCardInbound(inbound)) return undefined
        } catch (err) { warn(`卡片的回答没处理好，这句照常送她：${err?.message ?? err}`) }
        let entry = null
        try {
          if (inbound?.kind === 'group' && groupWatched(this, inbound.groupId)) {
            await backfillGroup(this, inbound.groupId, inbound.messageId === undefined ? undefined : String(inbound.messageId))
          }
          entry = groupInbound(this, inbound)
        } catch (err) {
          status.groups.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        }
        if (entry === null) return quoteScope.run({ others: false }, () => original.processInbound.call(this, inbound))
        const store = { gid: inbound.groupId, seq: entry.seq, called: false }
        const result = await groupScope.run(store, () => quoteScope.run({ others: false }, () => original.processInbound.call(this, inbound)))
        if (store.called) {
          try { inboxCalled(inbound.groupId, entry) } catch (err) { inboxErr(err) }
        } else {
          try { groupAmbient(inbound.groupId, entry) } catch (err) { warn(`群消息没处理好：${err?.message ?? err}`) }
          try { inboxCollect(inbound.groupId, entry) } catch (err) { inboxErr(err) }
        }
        return result
      }
      // 第 72 条：外面再包一层，主人的私聊管到哪一条了记一笔；没开着的时候说的先补上，排在这一条前面
      proto.processInbound = function (inbound) {
        seen(this)
        return missedHook.inbound(inbound, () => inboundBridge.call(this, inbound))
      }
      status.groups.state = 'on'
    }
    // 第 16 条：onebot 0.9.19 的连接把 notice 事件整个丢了（「notice / request events are intentionally ignored」）；
    // 0.10.0 起它把戳一戳交给 onNotice，变成一条「[戳一戳]」伪消息，和这里叠成两条、绕过这里的节流和「私聊只认主人」。
    // 戳一戳在这里截下来就不再交给原来的 onFrame（第 40 条）；别的帧照常走
    let connProto = null
    let originalOnFrame = null
    try {
      const conn = await import(pathToFileURL(join(dirname(ONEBOT_BRIDGE_JS), 'connection.js')).href)
      connProto = conn?.OneBotConnection?.prototype ?? null
      originalOnFrame = typeof connProto?.onFrame === 'function' ? connProto.onFrame : null
    } catch { /* 拿不到就不收戳*/ }
    // 群友正文里手打的 onebot 媒体记号（「[图片:…]」「[表情包:…]」这种）：onebot 把文字段原样拼进正文，和它自己写的记号分不出来，
    // 门和第 64 条会把它当成这一轮的图名。在 onebot 解析之前，把文字段里手打的记号开头的「[」换成全角「［」（onebot 自己写的记号不在文字段里，不受影响）
    // 接口回包（get_msg 引用原文、get_forward_msg 合并转发、翻聊天记录）也走 onFrame：回包里每一层消息的文字段一样改
    const OB_TYPED_MEDIA_RE = /(?:\[|&#91;)(图片|表情包|视频|语音|文件|引用里的图片)([:：])/g
    const OB_TYPED_MEDIA_MAX_NODES = 20000
    const obTypedMediaFix = (raw) => {
      if (!/(?:\[|&#91;)(?:图片|表情包|视频|语音|文件|引用里的图片)[:：]/.test(raw)) return null
      const frame = JSON.parse(raw)
      const isEvent = frame?.post_type === 'message' || frame?.post_type === 'message_sent'
      const isReply = typeof frame?.echo === 'string' && frame?.data !== null && typeof frame?.data === 'object'
      if (!isEvent && !isReply) return null
      let n = 0
      let nodes = 0
      const fix = (s) => String(s).replace(OB_TYPED_MEDIA_RE, (_m, kind, colon) => { n += 1; return `［${kind}${colon}` })
      // 一条消息：message / content 是段数组（文字段改 data.text）或 CQ 串；raw_message 照改
      const walk = (o, depth) => {
        if (o === null || typeof o !== 'object' || depth > 16 || ++nodes > OB_TYPED_MEDIA_MAX_NODES) return
        if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return }
        if (o.type === 'text' && o.data !== null && typeof o.data === 'object' && typeof o.data.text === 'string') o.data.text = fix(o.data.text)
        for (const k of ['message', 'content', 'raw_message']) if (typeof o[k] === 'string') o[k] = fix(o[k])
        for (const v of Object.values(o)) if (v !== null && typeof v === 'object') walk(v, depth + 1)
      }
      walk(isEvent ? frame : frame.data, 0)
      if (nodes > OB_TYPED_MEDIA_MAX_NODES) status.groups.typedMediaHuge = (status.groups.typedMediaHuge ?? 0) + 1
      if (n === 0) return null
      status.groups.typedMedia = (status.groups.typedMedia ?? 0) + n
      statusDirty = true
      return JSON.stringify(frame)
    }
    if (originalOnFrame !== null) {
      connProto.onFrame = function (data) {
        if (qqConn !== this) {
          qqConn = this
          missedHook.linked()
        }
        try {
          const fixed = obTypedMediaFix(typeof data === 'string' ? data : data?.toString?.() ?? '')
          if (fixed !== null) return originalOnFrame.call(this, typeof data === 'string' ? fixed : Buffer.from(fixed))
        } catch { /* 认不出就照原样交给 onebot*/ }
        try {
          const raw = typeof data === 'string' ? data : data?.toString?.()
          if (typeof raw === 'string' && (raw.includes('"poke"') || raw.includes('_recall"'))) {
            const frame = JSON.parse(raw)
            if (frame?.post_type === 'notice' && (frame.notice_type === 'group_recall' || frame.notice_type === 'friend_recall')) {
              try { dikeHandleRecallFrame(frame) } catch { /* ignore*/ }
            }
            if (frame?.post_type === 'notice' && (frame.sub_type === 'poke' || frame.notice_type === 'poke')) {
              void handlePoke(frame).catch((err) => warn(`戳一戳没送到她那里：${err?.message ?? err}`))
              status.groups.pokeSwallowed = (status.groups.pokeSwallowed ?? 0) + 1
              statusDirty = true
              return undefined
            }
          }
        } catch { /* 不是 JSON 就交给原来的*/ }
        return originalOnFrame.call(this, data)
      }
      status.groups.pokeHook = 'on'
    }
    proto.dispatchFollowup = async function (chatId, text, role, nickname, options) {
      seen(this)
      { const was = role; role = lbAdminRole(chatId, text, role); if (was !== role) { status.groups.adminNotOwner = (status.groups.adminNotOwner ?? 0) + 1; statusDirty = true } } // onebot 的 admin 单靠它不算主人
      if (groupChatOff(chatId)) return // 她关了这个群：不送，也不退回 onebot 自己的旧会话
      // 第 40 条：onebot 以后的「群聊旁观」（main 上 #58）派发时带 { bystander: true }：主人关了「没人叫她也送」的那两样，
      // 除非「热闹时瞄一眼」开着（GROUP_PEEK_ON），丢掉，也不退回 onebot 自己的旧会话
      if (options?.bystander === true && !GROUP_PEEK_ON) {
        status.groups.bystanderDropped = (status.groups.bystanderDropped ?? 0) + 1
        writeStatus()
        return
      }
      // 第 55 条：传入消息防抖：同一个聊天里接连来的先攒着，一起给她。攒下了就到此为止（送不进去时各自退回下面这条原路）
      if (options?.bystander !== true && debounceHooks.hold(this, { via: 'dispatch', chatId, text, role, nickname, fallback: () => original.dispatchFollowup.call(this, chatId, text, role, nickname, options) })) return
      let routed = false
      try {
        const group = await withGroupContext(chatId, this.prefixTurn(chatId, text))
        // 第 36 条：主人在私聊里说「看一眼」（认的是 onebot 交来的原话，不是拼过群里前文的正文；0.10.0 起私聊前面带「[HH:MM] 」，先去掉）
        const look = chatId === REACH_CHAT && role === 'admin' && lookAskText(qqOwnText(text))
        routed = await route({ channel: 'qq', chat: chatId, label: qqChatLabel(chatId, nickname), text: group.text, role, others: group.others === true || quoteScope.getStore()?.others === true, look, quotes: quoteScope.getStore()?.quotes })
        if (routed) group.done()
      } catch (err) {
        status.router.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        warn(`QQ 消息转给她失败，退回原来的会话：${err?.message ?? err}`)
      }
      if (routed) return
      status.router.fellBack += 1
      writeStatus()
      return original.dispatchFollowup.call(this, chatId, text, role, nickname, options)
    }
    // 语音转写、steer 策略和 /steer 都走这里。原来是插进这个聊天自己那条会话——onebot 启动时会把旧会话恢复出来，
    // 不接管的话转写会落进旧会话，旧会话的回复又被自动发回 QQ。它是同步的：先答应下来，送不进去再退回原路。
    proto.steerMessage = function (chatId, text) {
      seen(this)
      if (groupChatOff(chatId)) return true
      if (debounceHooks.hold(this, { via: 'steer', chatId, text, fallback: () => original.steerMessage.call(this, chatId, text) })) return true // 第 55 条
      const fallBack = (err) => {
        if (err !== undefined) status.router.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        status.router.fellBack += 1
        writeStatus()
        try { original.steerMessage.call(this, chatId, text) } catch { /* 旧路也走不通就只能丢了，和原来没有会话时一样*/ }
      }
      // 语音转写这些拿不到发话人：只有主人的私聊算主人的
      withGroupContext(chatId, text)
        .then((group) => route({ channel: 'qq', chat: chatId, label: qqChatLabel(chatId), text: group.text, role: chatId === REACH_CHAT ? 'admin' : 'member' })
          .then((routed) => { if (routed) group.done(); else fallBack() }))
        .catch(fallBack)
      return true
    }
    channels.set('qq', {
      get outbox () { return outbox },
      send: async (chat, text, opts) => {
        if (bridge === null) throw new Error(QQ_NOT_ATTACHED)
        if (typeof opts?.replyTo === 'string') return bridge.sendToChat(chat, text, { replyTo: opts.replyTo })
        return bridge.sendToChat(chat, text) // 第 28 条要发出去的 message_id
      },
      forward: async (chat, nodes) => {
        if (bridge === null) throw new Error(QQ_NOT_ATTACHED)
        return bridge.sendForward(chat, nodes)
      },
    })
    status.router.qq = 'patched'
    if (onebotNormalize !== null) missedHook.begin()
    return () => {
      outbox?.stop()
      proto.dispatchFollowup = original.dispatchFollowup
      proto.steerMessage = original.steerMessage
      proto.onSessionEvent = original.onSessionEvent
      if (original.processInbound !== undefined) proto.processInbound = original.processInbound
      if (original.handleInbound !== undefined) proto.handleInbound = original.handleInbound
      if (original.buildBody !== undefined) proto.buildBody = original.buildBody
      if (original.expandQuote !== undefined) { proto.expandQuote = original.expandQuote; status.quote.state = 'off' }
      if (originalOnFrame !== null) connProto.onFrame = originalOnFrame
      status.groups.state = 'off'
      channels.delete('qq')
    }
  }
  if (routerOn) {
    let undoQQ = null
    let stopped = false
    // 没装 dsh-onebot-qq 是正常装法（只用 Telegram、只用桌面），记一句就完；profile 的清单里写了却找不到，才是装坏了，照旧告警
    const listed = () => { try { return JSON.parse(readFileSync(join(LB_PROFILE_DIR, 'package.json'), 'utf8')).dependencies?.['dsh-onebot-qq'] !== undefined } catch { return false } }
    if (!existsSync(ONEBOT_BRIDGE_JS) && !listed()) {
      status.router.qq = 'not-installed'
      info(`没装 dsh-onebot-qq（找的是 ${ONEBOT_BRIDGE_JS}），QQ 不接。要接就装它再重启 DSH`)
    } else void attachQQ().then((undo) => {
      if (stopped) undo()
      else undoQQ = undo
    }, (err) => {
      status.router.qq = 'failed'
      status.router.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
      tell(`接不上 dsh-onebot-qq，QQ 照旧每个聊天各自一个会话：${err?.message ?? err}`)
      writeStatus()
    })
    const stopRouter = () => {
      stopped = true
      undoQQ?.()
    }
    if (typeof ctx.effect === 'function') ctx.effect(() => stopRouter, 'local-bridge.router')
    else ctx.on('dispose', stopRouter)
  }

