  // ---- 5（续）. Mem 每轮自动塞进来的回忆：不进她的历史，只在引起它的那一轮跟着那句话 ----
  // nowledge-mem 在 agent/pre-step 里（prepend）等后面都返回之后，把 form: 'recall' 的回忆追加到这一步的消息末尾，
  // 每块几千字的英文「证据」。要拿掉它得排在它外面，所以等第一个 agent 建出来（插件都加载完了）再 prepend 注册。
  // 会话开头那份上下文包（form: 'snapshot'）不动。
  // （第 40 条，但不留历史，群友等别人的话引起的也带）：照样从这一步的消息里拿掉；
  // 是收到的话引起的，就把回忆的字记下、跟这一步最后那句收到的话的 id 绑上，第 9 条在她的请求里把它接在那句话 content 的末尾
  // （只在那一次请求里，会话记录不动）。那条会话 turn/end 时清掉。
  // 第 41 条：
  // - 「收到的话」只认 source.kind 'user'（route 送的 QQ、桌面打字、帮手回话，都是经 sessionController.prompt 进来的）。
  //   rc.2 里 pre-step 的新消息只有从 inbox 认领的那几条和运行时上下文：工具结果走 tool/result，从来不在这里。
  //   会混进来、又是 role user 的：repeat-tool-reminder 的提醒（同一个工具同样的参数连调 3 次，原文有 previous）、dsh-time-context、
  //   换了版的运行时上下文（开头那句有 context）、retry、dsh-fish 的叫醒（fish-wake）。这些都不算收到的话。
  //   0.1.7 的 Mem 拿这一步所有不是它自己的消息的字拼起来当搜索词；0.2.0（第 45 条）只拿 source.kind 'user' 的消息的字，
  //   可那里面也有桥的抬头、onebot 的信封、附来的「群里前面这几句」，所以还要看收到的话自己的字能不能触发（memRecallTriggers，照抄它的词表）：
  //   触发不了，就是别的字引起的，丢掉（memRecallNotHeard）。这一步没有收到的话的也丢：以前单记 memRecallToolDropped，0.2.0 下走不到，
  //   第 47 条把那一支删了，走到了拼出来是空串、触发不了，落进 memRecallNotHeard。
  // - 按会话分开记，每个会话最多 MEM_RECALL_KEEP 块：满了新来的丢掉（memRecallFull），不挤掉旧的，同一轮里已经带着的不会中途掉。
  //   过期从最后一次用到算起（MEM_RECALL_TTL_MS），只防那条会话的 turn/end 一直没来。
  // - rc.2「失败后继续」：失败的那一轮也有 turn/end，回忆在那时清掉，retry 那一轮不再带。
  //   第 42 条改正：retry 那条消息是空的（kind 'retry'），Mem 拿它当搜索词什么也搜不到、不会再翻，所以「继续」那一轮没有回忆；
  //   引起回忆的那句话还在历史里，只是不再带着回忆。
  // - 第 9 条另有一道兜底：她的请求里已经写进历史的 recall（nowledge 重新 apply 以后排到这道过滤外面，就会写进会话记录）一律拿掉。
  let recallFilterOn = false
  const isNowledgeSource = (source) => String(source?.kind ?? '') === 'plugin:nowledge-mem' || (source?.kind === 'plugin' && source?.plugin === 'nowledge-mem')
  const isMemRecall = (m) => isNowledgeSource(m?.source) && m?.source?.form === 'recall'
  const memRecalls = new Map() // 会话 id → [{ id, text, at, used }]，按记下的先后
  // 她工作区里建过 agent 的会话（第 9 条认「她的请求」用：looksLikeHers 要 20 条以上的历史）
  const fishSessionIds = new Set()
  const noteFishSession = (agent) => {
    const id = String(agent?.session?.id ?? '')
    if (id === '' || fishSessionIds.has(id)) return
    fishSessionIds.add(id)
    if (fishSessionIds.size > 200) fishSessionIds.delete(fishSessionIds.values().next().value)
  }
  const memBlockText = (m) => (Array.isArray(m?.content) ? m.content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
  /** 收到的话：经 sessionController.prompt 送进来的（kind 'user'），有字。提醒、时间、运行时上下文、retry、叫醒都不算*/
  const isHeardMessage = (m) => m?.role === 'user' && m?.source?.kind === 'user' && memBlockText(m).trim() !== ''
  const ensureRecallFilter = () => {
    if (recallFilterOn) return
    recallFilterOn = true
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision?.kind !== 'enter' || !Array.isArray(decision.messages) || !inFishWorkspace(payload?.agent)) return decision
      const recalls = decision.messages.filter(isMemRecall)
      if (recalls.length === 0) return decision
      const kept = decision.messages.filter((m) => !isMemRecall(m))
      status.memRecallDropped = (status.memRecallDropped ?? 0) + recalls.length
      const heardAll = kept.filter(isHeardMessage)
      const heard = heardAll.at(-1)
      const text = recalls.map(memBlockText).filter((t) => t.trim() !== '').join('\n\n')
      const session = String(payload?.agent?.session?.id ?? '')
      if (!memRecallTriggers(heardAll.map((m) => memHeardBody(memBlockText(m))).join('\n\n'))) {
        // 收到的话自己的字触发不了：是别的字引起的（0.1.7：同一步里的提醒、运行时上下文……；0.2.0：同一条消息里桥的抬头、信封、附来的几句），不带
        status.memRecallNotHeard = (status.memRecallNotHeard ?? 0) + recalls.length
      } else if (typeof heard.id === 'string' && heard.id !== '' && text !== '' && session !== '') {
        const list = memRecalls.get(session) ?? []
        if (list.length >= MEM_RECALL_KEEP) {
          status.memRecallFull = (status.memRecallFull ?? 0) + 1
        } else {
          const now = Date.now()
          list.push({ id: heard.id, text, at: now, used: now })
          memRecalls.set(session, list)
          status.memRecallKept = (status.memRecallKept ?? 0) + 1
        }
      } else {
        status.memRecallUnbound = (status.memRecallUnbound ?? 0) + 1
      }
      statusDirty = true
      return { ...decision, messages: kept }
    }, { prepend: true })
  }
  // 那条会话这一轮结束：这一轮记着的回忆清掉（第 19 条那个 session/event 的 turn/end 里调；不另挂监听，免得挪动别的监听的先后）。
  // 失败的那一轮也走这里：「失败后继续」那一轮不再带（见上）
  const memRecallTurnEnd = (id) => { memRecalls.delete(id) }
  /** 第 9 条用：这次请求里有绑着回忆的那句话，就在它的 content 前面接上回忆的字（新对象，会话记录不动）。
   * 放前面不放末尾：trillion-context 把一条消息的每块字当成单独一条，折叠时原样留下最后那块；放末尾的话，这一轮里一压缩，留下的是回忆，她收到的原话反而被折掉*/
  const withMemRecall = (messages, sessionId) => {
    if (memRecalls.size === 0) return messages
    const now = Date.now()
    for (const [sid, list] of [...memRecalls]) {
      const live = list.filter((r) => now - r.used <= MEM_RECALL_TTL_MS)
      if (live.length === 0) memRecalls.delete(sid)
      else if (live.length !== list.length) memRecalls.set(sid, live)
    }
    const byId = new Map()
    for (const [sid, list] of memRecalls) {
      // 请求带着会话 id 时只认同一条会话记下的（消息 id 本来就各不相同，这里多核一道）
      if (typeof sessionId === 'string' && sessionId !== '' && sid !== sessionId) continue
      for (const r of list) byId.set(r.id, [...(byId.get(r.id) ?? []), r])
    }
    if (byId.size === 0) return messages
    let added = 0
    const out = messages.map((m) => {
      const recs = byId.get(String(m?.id ?? ''))
      if (recs === undefined || m?.role !== 'user' || !Array.isArray(m.content)) return m
      added += recs.length
      for (const r of recs) r.used = now
      return { ...m, content: [...recs.map((r) => ({ type: 'text', text: r.text })), ...m.content] }
    })
    if (added === 0) return messages
    status.memRecallInjected = (status.memRecallInjected ?? 0) + added
    statusDirty = true
    return out
  }
  // 主人要清的上下文：local-bridge.context-hide.json 的 ids（消息 id），文件没变就不重读（lbStamp 那一套判法）
  let hideCache = { stamp: undefined, ids: new Set() }
  const hideSet = () => {
    const stamp = lbStamp(CONTEXT_HIDE) // 没有就是不藏
    if (!lbStampSame(hideCache.stamp, stamp)) {
      let ids = []
      try { ids = JSON.parse(readFileSync(CONTEXT_HIDE, 'utf8')).ids ?? [] } catch { /* 坏了就当没有*/ }
      hideCache = { stamp, ids: new Set(ids.map(String)) }
    }
    return hideCache.ids
  }
  /**
   * 去掉要藏的消息；工具调用和它的结果成对去掉，免得剩下半截让模型那头报错。没有要藏的就把 messages 原样还回去。
   * 两次回话之间只剩系统提示改动、来信都藏掉了的，留一句占位：DeepSeek 的适配器要求改动前面有来信或工具结果，
   * 没有就当场拒绝，之后每次请求都带着这一段，整条会话就再也发不出去
*/
  const withoutHidden = (messages, hidden) => {
    const callsOf = (m) => (Array.isArray(m?.content) ? m.content : []).filter((b) => b?.type === 'tool-call').map((b) => String(b.id))
    const drop = new Set()
    const dropCalls = new Set()
    messages.forEach((m, i) => {
      if (!hidden.has(String(m?.id ?? ''))) return
      drop.add(i)
      for (const c of callsOf(m)) dropCalls.add(c)
      if (m?.role === 'tool' && m.toolCallId !== undefined) dropCalls.add(String(m.toolCallId))
    })
    messages.forEach((m, i) => {
      if (m?.role === 'tool' && dropCalls.has(String(m.toolCallId))) drop.add(i)
      const calls = callsOf(m)
      if (!calls.some((c) => dropCalls.has(c))) return
      drop.add(i)
      for (const c of calls) dropCalls.add(c)
    })
    if (drop.size === 0) return messages
    const kept = []
    let gap = { update: false, said: false, hid: undefined }
    const closeGap = () => {
      if (gap.update && !gap.said && gap.hid !== undefined) kept.push({ ...gap.hid, content: [{ type: 'text', text: '（这句收起来了）' }] })
      gap = { update: false, said: false, hid: undefined }
    }
    messages.forEach((m, i) => {
      if (drop.has(i)) {
        if (m?.role === 'user') gap.hid ??= m
        return
      }
      if (m?.role === 'assistant') closeGap()
      else if (m?.role === 'system') gap.update = true
      else if (m?.role === 'tool' || (m?.role === 'user' && !isMemRecall(m) && Array.isArray(m.content) && m.content.some((b) => b?.type !== 'text' || b.text))) gap.said = true
      kept.push(m)
    })
    closeGap()
    return kept
  }
  // 第 21 条：收尾假调用。真工具名里没有空格、等号和尖括号，acp_status / acp_cache 不算
  const ACP_ECHO_NAME = /^\s*<?\/?\s*acp(?:[\s=>"]|$)/i
  const argsEmpty = (a) => (typeof a === 'string' ? a : JSON.stringify(a ?? {})).replace(/\s/g, '').length <= 2
  /** 整步都是收尾假调用、结果都报错的 assistant 消息，连同结果去掉；最后一条 assistant 消息留着*/
  // 第 23 条：主人在桌面上直接打的字，别的渠道都有来源，只有这种是光秃秃一句，
  // 她认不出是主人。只改发给模型的请求，DSH 的记录和界面都不动；每次都加，请求是确定的，不影响缓存。
  const withDeskLabel = (messages) => {
    let labeled = 0
    const out = messages.map((m) => {
      if (m?.role !== 'user' || m?.source?.kind !== 'user' || !m?.source?.clientTimeZone || !Array.isArray(m.content)) return m
      const at = m.content.findIndex((b) => b?.type === 'text' && typeof b.text === 'string')
      labeled += 1
      const deskLabel = lbDeskLabelFor(m, FISH_DESK_LABEL) // 第 54 条：照 dsh-fish 认称呼时，同一条消息一直用第一次贴的那份
      if (at < 0) return { ...m, content: [{ type: 'text', text: deskLabel }, ...m.content] }
      return { ...m, content: m.content.map((b, i) => (i === at ? { ...b, text: `${deskLabel}\n${b.text}` } : b)) }
    })
    status.deskLabeled = labeled
    return labeled > 0 ? out : messages
  }
  const withoutJunkTail = (messages) => {
    const results = new Map()
    for (const m of messages) if (m?.role === 'tool' && m.toolCallId !== undefined) results.set(String(m.toolCallId), m)
    const drop = new Set()
    let last = true
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m?.role !== 'assistant') continue
      if (last) { last = false; continue }
      const blocks = Array.isArray(m.content) ? m.content : []
      const calls = blocks.filter((b) => b?.type === 'tool-call')
      if (calls.length === 0) continue
      if (blocks.some((b) => b?.type !== 'tool-call' && b?.type !== 'reasoning' && !(b?.type === 'text' && String(b.text ?? '').trim() === ''))) continue
      const junk = calls.every((b) => results.get(String(b.id))?.isError === true
        && (ACP_ECHO_NAME.test(String(b.name ?? '')) || (b.name === 'compress' && argsEmpty(b.arguments))))
      if (!junk) continue
      drop.add(m)
      for (const b of calls) drop.add(results.get(String(b.id)))
    }
    return drop.size === 0 ? messages : messages.filter((m) => !drop.has(m))
  }
  /** 一次性：把这一步要给模型的消息列成清单（id、角色、来源、字数、开头几十字），给主人看上下文里都有什么*/
  const dumpContext = (messages) => {
    const text = (m) => (Array.isArray(m?.content) ? m.content : []).map((b) => b?.text ?? (b?.type === 'tool-call' ? `[调用 ${b.name}] ${String(b.arguments ?? '').slice(0, 200)}` : `[${b?.type}]`)).join(' ')
    const rows = messages.map((m, i) => {
      const t = text(m)
      return { i, id: m?.id ?? null, role: m?.role, kind: m?.source?.kind ?? null, form: m?.source?.form ?? null, chars: JSON.stringify(m?.content ?? '').length, images: (m?.content ?? []).filter?.((b) => b?.type === 'image').length ?? 0, head: t.replace(/\s+/g, ' ').slice(0, 160) }
    })
    try {
      writeFileSync(CONTEXT_DUMP_OUT, JSON.stringify({ at: new Date().toISOString(), count: rows.length, chars: rows.reduce((a, r) => a + r.chars, 0), rows }, null, 1))
      rmSync(CONTEXT_DUMP_FLAG, { force: true })
    } catch (err) {
      warn(`上下文清单没写出来：${err?.message ?? err}`)
    }
  }

