  // ---- 37. 梗百科（dsh-memewiki）----
  // 主人装的。她要的：自动预查关着（配置里写死，插件默认值也补丁成关），「串子程度」那个滑杆不用（串子开关关着，进不了她的上下文）。
  // 查词结果开头插件自带的「接梗规则」在她这儿去掉，「没收录」那句后面教她怎么回的半句也去掉；说明里不催她先查（第 24 条那里换）。
  // 只在她的工作区里改；规则原文对不上（插件升级改了字）就原样留着，status.memewiki.ruleKept 记一笔，回头核对。
  status.memewiki = { searched: 0, ruleStripped: 0, ruleKept: 0 }
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (!LB_FEAT.memewikiTrim || exec?.name !== 'search_meme_wiki' || !inFishWorkspace(exec?.agent)) return next()
    const decision = await next()
    status.memewiki.searched += 1
    statusDirty = true
    if (result?.isError === true || decision?.kind !== 'accept' || decision.content !== undefined || Object.hasOwn(decision, 'value')) return decision
    const text = memeWikiResult(result?.value)
    if (text === null) {
      if (typeof result?.value === 'string' && result.value.startsWith('[梗百科')) status.memewiki.ruleKept += 1
      return decision
    }
    status.memewiki.ruleStripped += 1
    return { ...decision, content: [{ type: 'text', text }] }
  })

  const addrShown = () => (!LB_OWNER_KNOWN && channels.has('telegram') ? 'telegram:owner' : ADDR_EXAMPLE)
  const imSend = {
    name: IM_SEND,
    // 回复器没配地址时不提「润：」，所以说明是读的时候现算的
    get description () {
      return (channels.has('telegram') ? 'Telegram 可用 telegram:owner、telegram:private:用户ID、telegram:聊天ID 或 telegram:群ID:话题ID。' : '') + lbImText(`把一句话发到某个聊天。chat 原样填消息上标的地址，如 ${addrShown()}（${LB_OWNER_KNOWN ? `${OWNER()}的 QQ 私聊` : channels.has('telegram') ? `${OWNER()}的 Telegram 私聊` : '对方的 QQ 私聊'}）或 qq:group:${EXAMPLE_GROUP()}。你在对话里写的字不会自动发出去，只有调这个才会。` +
        'text_ja_jp 和 text_zh_cn 都要填，是同一句话的日语和中文，先写日语那句；发出去的只有 text_zh_cn。' +
        'QQ 上 text_zh_cn 里换行的地方会拆成几条依次发，一段太长也会在句号后拆开。text_zh_cn 只写「[戳一戳]」且不带引用、转发时，回戳本聊天最近戳你的人。只认 QQ 戳一戳通知（私聊限主人），文字不算。' +
        (replierConfig() === null ? '' : 'text_zh_cn 开头写「润：」的那条会交给回复器帮你顺一句（它跑偏就还发原话）。') +
        '回某一条时 reply_to 填那条的编号（抬头里「这条编号」后面那串），对方会看到你引用了它。' +
        (LB_FEAT.bilingual
          ? 'forward 是合并转发：每项填 id 转一条已有的消息，或者填 name 和 text 自己写一条；只发转发时 text_ja_jp、text_zh_cn 都不填，都填了就先发转发再发这句话。'
          : 'forward 是合并转发：每项填 id 转一条已有的消息，或者填 name 和 text 自己写一条；只发转发时不填 text，都填了就先发转发再发这句话。') +
        `QQ 上别的事（查群成员、改名片、撤回、踢人……）用 ${QQ_OPS_TOOL}。`)
    },
    parameters: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: ('地址：渠道:聊天，如 ' + ADDR_EXAMPLE + '、qq:group:' + EXAMPLE_GROUP()) },
        ...(LB_FEAT.bilingual ? {
          text_ja_jp: { type: 'string', description: '这句话的日语，纯文本，先写这个。不会发出去' },
          text_zh_cn: { type: 'string', description: '同一句话的中文，纯文本。发出去的是这一句' },
        } : { text: { type: 'string', description: '要发的那句话，纯文本。发出去的就是这一句' } }), // 第 54 条
        reply_to: { type: 'string', get description () { return '要引用的那条消息的编号（抬头里「这条编号」后面那串数字）。' + (channels.has('telegram') ? 'QQ 和 Telegram 可用' : '只在 QQ 上有') } },
        forward: {
          type: 'array',
          description: '合并转发，最多 100 项。每项要么只填 id（转一条已有的消息），要么填 name 和 text（自己写一条，name 是显示的名字）。只在 QQ 上有',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '已有消息的编号' },
              name: { type: 'string', description: '自己写的这条显示成谁说的' },
              text: { type: 'string', description: '自己写的这条的内容' },
            },
          },
        },
      },
      required: ['chat'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, queued: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      const raw = typeof args?.chat === 'string' ? args.chat.trim() : ''
      // 第 54、63 条：bilingual 关着时只认 text；出站正文先剥除偶发的 <acp …> 标记
      const ja = LB_FEAT.bilingual ? (typeof args?.text_ja_jp === 'string' ? args.text_ja_jp.trim() : '') : ''
      const rawText = LB_FEAT.bilingual ? (typeof args?.text_zh_cn === 'string' ? args.text_zh_cn.trim() : '') : (typeof args?.text === 'string' ? args.text.trim() : '')
      const text = stripAcpTags(rawText)
      if (rawText !== '' && text !== rawText) { status.acpStripped = (status.acpStripped ?? 0) + 1; statusDirty = true }
      const replyTo = typeof args?.reply_to === 'string' || typeof args?.reply_to === 'number' ? String(args.reply_to).trim() : ''
      const fwd = Array.isArray(args?.forward) && args.forward.length > 0 ? args.forward : null
      if ((fwd === null || ja !== '' || rawText !== '') && ((LB_FEAT.bilingual && ja === '') || text === '')) {
        const old = LB_FEAT.bilingual && typeof args?.text === 'string' && args.text.trim() !== '' ? '只填了 text。' : ''
        try { ledgerImSendEarly({ exec, status: 'rejected', reason: 'args' }) } catch { /* 第 49 条：记不上只计数*/ }
        return {
          ok: false,
          message: LB_FEAT.bilingual
            ? `${old}要同时填 text_ja_jp（日语）和 text_zh_cn（中文），发出去的是 text_zh_cn${fwd !== null ? '；只发合并转发就两样都不填' : ''}。这次没发`
            : `${rawText !== '' && text === '' ? '去掉 <acp> 标记后正文是空的。' : ''}text 要填要发的那句话${fwd !== null ? '；只发合并转发就不填 text' : ''}。这次没发`,
        }
      }
      if (text !== '') relDateEcho(text, exec) // 第 53 条：只数她的话里有没有「（=20」，不改
      // 没带渠道前缀（private:… / group:…）按 QQ 算
      const address = /^(private|group):/.test(raw) ? `qq:${raw}` : raw
      const m = address.match(/^([a-z][a-z0-9-]*):(.+)$/)
      if (m === null) { try { ledgerImSendEarly({ exec, status: 'rejected', reason: 'address' }) } catch { /* 第 49 条：记不上只计数*/ } return { ok: false, message: `chat 要写成「渠道:聊天」，比如 ${addrShown()}` } }
      const channel = channels.get(m[1])
      if (channel === undefined) { try { ledgerImSendEarly({ exec, address, status: 'rejected', reason: 'channel' }) } catch { /* 第 49 条：记不上只计数*/ } return { ok: false, message: `现在没有接上 ${m[1]}，发不出去` } }
      // QQ 支持引用和合并转发，Telegram 支持引用。教学审批只认一句话。
      let fwdNodes = null
      if (replyTo !== '' || fwd !== null) {
        const bad = m[1] === 'telegram' && fwd !== null ? 'Telegram 不支持 QQ 合并转发'
          : m[1] !== 'qq' && m[1] !== 'telegram' ? '引用和合并转发只在 QQ 上能用'
          : teach.on ? '教学模式开着时不能引用、合并转发，只能发一句话'
            : replyTo !== '' && !/^-?\d{1,20}$/.test(replyTo) ? 'reply_to 要填那条消息的编号（抬头里「这条编号」后面那串数字）'
              : null
        if (bad !== null) { try { ledgerImSendEarly({ exec, address, status: 'rejected', reason: 'reply-forward' }) } catch { /* 第 49 条：记不上只计数*/ } return { ok: false, message: `${bad}。这次没发` } }
        if (fwd !== null) {
          const nodes = qqForwardNodes(fwd)
          if (typeof nodes === 'string') { try { ledgerImSendEarly({ exec, address, status: 'rejected', reason: 'forward' }) } catch { /* 第 49 条：记不上只计数*/ } return { ok: false, message: `${nodes}。这次没发` } }
          fwdNodes = nodes
        }
      }
      // 第 16 条：text 只写「[戳一戳]」就是戳回去（带了引用、转发的不算）
      if (m[1] === 'qq' && /^\[戳一戳\]$/.test(text) && fwdNodes === null && replyTo === '') { const pr = await pokeBack(address); try { ledgerImSendEarly({ exec, address, status: 'poke', ok: pr?.ok === true }) } catch { /* 第 49 条：记不上只计数*/ } return pr }
      const sessionId = String(exec?.agent?.session?.id ?? '')
      // 第 35 条：教学模式开着时先给主人看，这里只进队列。杀戮尖塔那个地址一律发不出去，不排队
      if (teach.on && m[1] !== 'sts') { const q = teachQueue({ address, raw, ja, text, sessionId }); try { ledgerImSendEarly({ exec, address, status: q?.ok === true ? 'queued' : 'rejected', reason: 'teach', teachId: ledgerTeachIdOf(q) }) } catch { /* 第 49 条：记不上只计数*/ } return q }
      const deliver = async (channel) => {
        // 第 63 条：先发合并转发，再发那句话
        let fwdSaid = ''
        if (fwdNodes !== null) {
          try {
            if (typeof channel.forward !== 'function') throw new Error(QQ_NOT_ATTACHED)
            const result = await channel.forward(m[2], fwdNodes)
            if (result?.queued) return result
          } catch (err) {
            const why = String(err?.message ?? err)
            const outcome = imSendOutcome(m[1], err)
            try { ledgerDeliveryEnd({ address, outcome, reason: 'forward', sentParts: 0, of: 1, sessionId, callId: exec?.callId }) } catch { /* 第 49 条：记不上只计数*/ }
            const rest = text !== '' ? '，后面那句话也没发' : ''
            return {
              ok: false,
              message: outcome === 'unknown'
                ? `合并转发不知道到没到（${why}）${rest}。可能已经发出去了：先用 ${QQ_HISTORY_TOOL} 翻一下 ${address} 最近几条，再决定要不要重发。`
                : `合并转发没发出去：${why}${rest}`,
            }
          }
          fwdSaid = `合并转发（${fwdNodes.length} 项）已发到 ${address}。`
          if (text === '') {
            try { ledgerDeliveryEnd({ address, outcome: 'sent', reason: 'forward', sentParts: 1, of: 1, sessionId, callId: exec?.callId }) } catch { /* 第 49 条：记不上只计数*/ }
            status.router.sent += 1
            talkSpoke(address)
            writeStatus()
            return { ok: true, message: fwdSaid }
          }
        }
        const r = await imDeliver({ address, m, channel, text, sessionId, callId: exec?.callId, replyTo: replyTo === '' ? undefined : replyTo, signal: exec?.signal })
        if (r.queued) return r
        // 主人中途按了停：宿主会把照常交回的结果换成一句「aborted」，她就不知道哪几条到了。照它认的样子抛，这句才留得住
        if (exec?.signal?.aborted) throw new DOMException(fwdSaid + r.message, 'AbortError')
        // 第 68 条：发成了就把真发出去的那句交回去（dsh-fish 自己醒的那一轮可以按它记「她说过什么」）；给她看的字只用 message，不变
        return { ok: r.ok, message: fwdSaid + r.message, ...(r.ok === true ? imSentFor(address, r.said) : {}) }
      }
      if (m[1] === 'qq' && channel.outbox && isMainAgent(exec?.agent) && /^(private|group):\d+$/.test(m[2])) {
        return channel.outbox.deliver({ channel, address, text, replyTo, fwdNodes, sessionId, exec }, deliver)
      }
      return deliver(channel)
    },
  }
  /** 第 63 条：im_send 的 forward → onebot sendForward 的节点（{ id } 转已有的消息，{ name, content } 自己写一条）；不对时回一句为什么*/
  const qqForwardNodes = (list) => {
    if (list.length > 100) return 'forward 最多 100 项'
    const out = []
    for (const [i, it] of list.entries()) {
      const id = typeof it?.id === 'string' || typeof it?.id === 'number' ? String(it.id).trim() : ''
      const name = typeof it?.name === 'string' ? it.name.trim() : ''
      const rawSaid = typeof it?.text === 'string' ? it.text.trim() : ''
      const said = stripAcpTags(rawSaid)
      if (rawSaid !== '' && said !== rawSaid) { status.acpStripped = (status.acpStripped ?? 0) + 1; statusDirty = true }
      if (id !== '') {
        if (!/^-?\d{1,20}$/.test(id) || name !== '' || rawSaid !== '') return `forward 第 ${i + 1} 项：转已有的消息只填 id（那条的编号，一串数字）`
        out.push({ id })
      } else {
        if (name === '' || said === '') return `forward 第 ${i + 1} 项：要么只填 id，要么 name 和 text 都填`
        out.push({ name, content: said })
      }
    }
    return out
  }
  // 第 63 条：qq 工具 = onebot 0.11.0-local.1+ 的 qq_napcat_api 换个名字挂到她的会话上。
  const QQ_OPS_TOOL = 'qq'
  let qqOpsBorrowed = null
  const qqOpsDef = async () => {
    const b = groupBridge
    if (b === null || typeof b?.deps?.connection?.call !== 'function') throw new Error('QQ 还没连上，过一会儿再试')
    if (qqOpsBorrowed?.bridge === b) return qqOpsBorrowed.def
    const dir = dirname(ONEBOT_BRIDGE_JS)
    if (!existsSync(join(dir, 'napcat-api.js'))) throw new Error('装着的 onebot 没有 napcat-api.js，这个工具用不了')
    const mod = await import(pathToFileURL(join(dir, 'tools.js')).href)
    let def = null
    const fake = { tools: { register: (t) => { if (t?.name === 'qq_napcat_api') def = t; return () => {} } } }
    mod.registerTools(fake, b, b.deps.connection, { maxImageBytes: 0, maxVoiceBytes: 0, maxFileBytes: 0 }, () => {})
    if (typeof def?.execute !== 'function') throw new Error('onebot 里没找到 qq_napcat_api，这个工具用不了')
    qqOpsBorrowed = { bridge: b, def }
    return def
  }
  const qqOpsTool = {
    name: QQ_OPS_TOOL,
    description: 'QQ 上说话以外的事：查好友、群、群成员、某条消息、群文件，改群名片、群名、头衔，禁言、踢人、设管理员，同意或拒绝加好友 / 加群，' +
      '点赞、撤回、设精华、上传文件、发群公告……action 填 OneBot 的动作名，params 填它的参数（JSON 对象）。' +
      `action 填「list」看现在哪些能用、哪些不给用、本机文件要放在哪些目录。说话、引用回复、合并转发用 ${IM_SEND}。`,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'OneBot 动作名，如 get_group_member_list、set_group_card、delete_msg；填 list 看全部' },
        params: { type: 'object', additionalProperties: true, description: '动作的参数，如 {"group_id": 20001, "user_id": 10001}' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      status.qqOps = status.qqOps ?? { calls: 0, failed: 0 }
      statusDirty = true
      status.qqOps.calls += 1
      try {
        const def = await qqOpsDef()
        const value = await def.execute({ action: args?.action, params: args?.params }, exec)
        return { ok: true, message: value === undefined ? '好了' : JSON.stringify(value) }
      } catch (err) {
        status.qqOps.failed += 1
        return { ok: false, message: `没成：${String(err?.message ?? err)}` }
      }
    },
  }
  const addImSend = (agent) => {
    try {
      regTool(agent, imSend)
      if (telegramAgent !== agent) {
        detachTelegramTool?.()
        detachTelegramTool = undefined
        telegramAgent = agent
      }
      addTelegramTool()
      agent.ctx.on?.('dispose', () => {
        if (telegramAgent === agent) {
          telegramAgent = undefined
          detachTelegramTool = undefined
        }
      })
      if (LB_FEAT.teach) try { regTool(agent, imReview) } catch (err) { warn(`im_review 注册失败：${err?.message ?? err}`) }
      try { regTool(agent, qqOpsTool) } catch (err) { warn(`${QQ_OPS_TOOL} 注册失败：${err?.message ?? err}`) }
      note({ session: String(agent?.session?.id ?? ''), imSend: true })
    } catch (err) {
      warn(`${IM_SEND} 注册失败：${err?.message ?? err}`)
    }
  }

