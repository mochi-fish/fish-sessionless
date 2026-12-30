  // ---- 12. 帮手 ----
  // 电脑上的活交给另一个会话做：她只交代一句、收一段结果，过程不进她的对话
  const helper = (() => {
    try {
      const saved = JSON.parse(readFileSync(HELPER_STATE, 'utf8'))
      return { wsId: saved.wsId ?? null, sessionId: saved.sessionId ?? null, createdAt: saved.createdAt ?? null, model: saved.model ?? null, last: saved.last === 'her' || saved.last === 'owner' ? saved.last : saved.last === 'cat' ? 'owner' : '' }
    } catch { return { wsId: null, sessionId: null, createdAt: null, model: null, last: '' } }
  })()
  /** 帮手的会话换成 HELPER_MODEL。selectModel 会顺手把 DSH 的全局默认也改掉，所以先记下原来的默认、选完再存回去*/
  const pickHelperModel = async (sessionId) => {
    if (HELPER_MODEL === null) return // 第 54 条
    if (helper.model === `${HELPER_MODEL.provider}/${HELPER_MODEL.model}`) return
    const sc = ctx.get?.('sessionController')
    if (typeof sc?.selectModel !== 'function') return
    const defaults = ctx.get?.('agentDefaultModel')
    const before = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : undefined
    try {
      await sc.selectModel({ sessionId, ...HELPER_MODEL })
      helper.model = `${HELPER_MODEL.provider}/${HELPER_MODEL.model}`
      saveHelper()
    } catch (err) {
      status.helper.lastError = `${new Date().toISOString()} 换模型失败：${String(err?.message ?? err).slice(0, 140)}`
    } finally {
      if (before !== undefined && typeof defaults?.saveSelection === 'function') await defaults.saveSelection(before).catch(() => {})
    }
  }
  const helperRun = { mine: false, text: '' } // 帮手这一轮是不是她交代的事引起的；它这一轮最后说的话
  let helperPrevMine = false // 第 40 条：帮手上一轮是不是她托的（rc.2「失败后继续」那一轮接上）
  // 这一刻算不算她托的事：这一轮是她的话引起的，或者上一个在帮手会话里开口的是她（之后没有人开口、自己起来的轮，和轮与轮之间）。
  // 她那一轮中间主人插话不改这个记号：那一轮剩下的、之后自己起来的轮都还算她的，直到主人另起一轮
  const helperHers = () => helperRun.mine || helper.last === 'her'
  const helperLast = (who) => { if (helper.last !== who) { helper.last = who; saveHelper() } }
  const isHelperAgent = (agent) => helper.sessionId !== null && String(agent?.session?.id ?? '') === helper.sessionId
  // 第 41 条：帮手那边——~/.dsh/helper 工作区里的会话，和帮手会话开的子代理（顺着会话头里的 parentSession 往上找，同第 36 条）。
  // 第 1 条的 guard 用它：decompress 的 toFile 在帮手那边也不开（不管这一轮是谁托的）
  helperSide = (agent) => {
    try {
      const cwd = agentCwd(agent)
      if (typeof cwd === 'string' && cwd !== '' && (samePath(cwd, HELPER_DIR) || isInside(resolve(cwd) + sep, HELPER_DIR))) return true // 目录是链接时宿主记的是真地址，和 inFishWorkspace 一样补上分隔符再比
      if (helper.sessionId === null) return false
      let id = String(agent?.session?.id ?? '')
      let up = agent?.session?.header?.parentSession
      for (let i = 0; i < 8 && id !== ''; i += 1) {
        if (id === helper.sessionId) return true
        id = typeof up === 'string' ? up : (watchParents.get(id) ?? '')
        up = undefined
      }
      return false
    } catch { return false }
  }
  const saveHelper = () => {
    try { writeFileSync(HELPER_STATE, JSON.stringify(helper, null, 2)) } catch { /* 下次重建一个*/ }
  }
  /** 帮手的会话还在就接着用（主人归档了、删了就重建一个）*/
  const ensureHelper = async () => {
    const sc = ctx.get?.('sessionController')
    const reg = ctx.get?.('workspaceRegistry')
    if (typeof sc?.create !== 'function' || typeof reg?.create !== 'function') throw new Error('宿主没有建会话的服务')
    if (helper.sessionId !== null) {
      let alive = true
      try {
        const ws = reg.get?.(helper.wsId)
        const archived = Array.isArray(reg.archivedSessionIds) ? reg.archivedSessionIds : []
        const listed = Array.isArray(ws?.sessionIds) ? ws.sessionIds.includes(helper.sessionId) : true
        const fresh = Date.now() - Date.parse(helper.createdAt ?? '') < HELPER_GRACE_MS
        alive = !archived.includes(helper.sessionId) && (listed || fresh)
      } catch { /* 查不了就当它还在*/ }
      if (alive) return helper.sessionId
    }
    mkdirSync(HELPER_DIR, { recursive: true })
    const ws = await reg.create(HELPER_DIR, '帮手')
    const wsId = String(ws?.id ?? ws?.workspaceId ?? '')
    if (wsId === '') throw new Error('建工作区没拿到 id')
    const created = await sc.create({ workspaceId: wsId })
    const sessionId = String(created?.sessionId ?? created?.id ?? '')
    if (sessionId === '') throw new Error('建会话没拿到 id')
    if (typeof sc.rename === 'function') await sc.rename({ sessionId, title: HELPER_TITLE }).catch(() => {})
    Object.assign(helper, { wsId, sessionId, createdAt: new Date().toISOString(), model: null, last: '' })
    saveHelper()
    status.helper.created += 1
    return sessionId
  }
  const helperTool = {
    name: HELPER_TOOL,
    description: ('找帮手办电脑上的活：装软件和游戏、连服务器、查报错、改配置这些。task 写清楚要办什么、是' + OWNER() + '要的还是你自己想要的。帮手在另一个对话里办，办完把结果送回这里；你不用等，也不用自己动手。要补充或改主意，再交代一次就行。DSH 插件（包括 dsh-fish）的装、卸、升级帮手不办，交过去也会被挡下：这要' + OWNER() + '点头，由 Claude 在 DSH 停着的时候换，想升级就在 claude:desk 上说一声。'),
    parameters: {
      type: 'object',
      properties: { task: { type: 'string', description: '要办的事，说清楚就行' } },
      required: ['task'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args) {
      const task = typeof args?.task === 'string' ? args.task.trim() : ''
      if (task === '') return { ok: false, message: 'task 是空的' }
      // 帮手手里是整台电脑：只替主人办事。群友、游戏里的人让做的，先问主人
      if (foreignRead) {
        status.helper.refused += 1
        writeStatus()
        return { ok: false, message: '这一轮读了 QQ 空间里别人写的东西，帮手先不接。下一轮再叫它。' }
      }
      if (mainTriggerRole !== 'admin') {
        status.helper.refused += 1
        writeStatus()
        // 第 46 条：这一轮读到了 dsh-fish 递来的便条（B 站的 @、回复……）：照实说是便条
        if (mainNoteOthers) return { ok: false, message: FISH_NOTE_WHY + ('，帮手先不接。是' + OWNER() + '要的，就跟' + OWNER() + '说一声，这一轮先停下；' + OWNER() + '下一句来的时候是新的一轮，那时再交给帮手。') }
        if (mainRetryBlind || (mainRetryOwner && !mainOtherLines)) return { ok: false, message: RETRY_BLIND_WHY + '，帮手先不接。' + retryAsk() }
        if (mainTurnRoles.has('admin')) return { ok: false, message: ('这一轮里除了' + OWNER() + '，还有别人的话插进来，分不清是谁要办的，帮手先不接。是' + OWNER() + '要的，就跟' + OWNER() + '说一声，这一轮先停下；' + OWNER() + '下一句来的时候是新的一轮，那时再交给帮手。') }
        return { ok: false, message: ('这件事不是' + OWNER() + '让你办的。帮手只替' + OWNER() + '办事；别人想在电脑上做点什么，先问问' + OWNER() + '。') }
      }
      try {
        const sessionId = await ensureHelper()
        await pickHelperModel(sessionId)
        const sc = ctx.get?.('sessionController')
        await sc.prompt(
          { requestId: `sys-helper-${Date.now()}${gateOwnMark()}`, sessionId, mode: 'queue', content: [{ type: 'text', text: `（${SELF_NAME()}托你办的事）\n${task}` }] },
          AbortSignal.timeout(60_000),
        )
        status.helper.asked += 1
        note({ helperAsked: [...task].length })
        writeStatus()
        return { ok: true, message: '交给帮手了，它办完会回话。' }
      } catch (err) {
        status.helper.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        writeStatus()
        return { ok: false, message: `没交出去：${err?.message ?? err}` }
      }
    },
  }
  const addHelperTool = (agent) => {
    try { regTool(agent, helperTool) } catch (err) { warn(`${HELPER_TOOL} 注册失败：${err?.message ?? err}`) }
  }
  /** 帮手这一轮结束：把它最后那段话送进她的对话*/
  const helperReply = async (reason) => {
    const sc = ctx.get?.('sessionController')
    const main = mainSessionId()
    if (typeof sc?.prompt !== 'function' || main === null) return
    let text = helperRun.text.trim()
    if (text === '') text = '（它办完了，但没说结果。）'
    if ([...text].length > HELPER_REPLY_CHARS) text = [...text].slice(0, HELPER_REPLY_CHARS).join('') + '…'
    if (reason !== undefined && reason !== 'completed') text = `（帮手那边没办完就停了：${reason}）\n${text}`
    await sc.prompt(
      { requestId: `sys-helper-reply-${Date.now()}${gateReplyMark()}`, sessionId: main, mode: 'queue', content: [{ type: 'text', text: `${HELPER_REPLY_HEAD}\n${text}` }] },
      AbortSignal.timeout(60_000),
    )
    status.helper.replied += 1
    note({ helperReplied: text.length })
    writeStatus()
  }
  // 第 46 条：读到 dsh-fish 递来的便条的那一轮按别人的话算
  const noteOthersApply = () => {
    mainTurnRoles.add('member')
    mainTriggerRole = 'member'
    if (!mainNoteOthers) status.fishNotes.turns += 1
    mainNoteOthers = true
    // 和第 41 条一样：真有别人的话进来了，拒绝的话不再说「分不清」（这里照实说是便条）
    mainRetryBlind = false
    mainRetryOwner = false
    statusDirty = true
  }
  /** 第 46 条：mainNotePending 变了：写进状态和存档（先写临时文件再改名；改名不行就直接写，再不行只记一句）*/
  const notePendingSave = () => {
    status.fishNotes.pending = mainNotePending.fresh || mainNotePending.sent
    statusDirty = true
    const body = JSON.stringify({ session: mainNotePending.session, fresh: mainNotePending.fresh, sent: mainNotePending.sent, at: new Date().toISOString() })
    try {
      writeFileSync(`${FISH_NOTE_STATE}.tmp`, body)
      renameSync(`${FISH_NOTE_STATE}.tmp`, FISH_NOTE_STATE)
    } catch {
      try { writeFileSync(FISH_NOTE_STATE, body) } catch (err) { warn(`便条的记号写不进存档（重启以后那一轮会不算）：${err?.message ?? err}`) }
    }
  }
  /** 第 46 条：主会话里来了一条 dsh-fish 的便条。不是它自己写的交接句的，读到它的那一轮按别人的话算*/
  const fishNoteSeen = (data, sessionId) => {
    const text = (Array.isArray(data?.content) ? data.content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trimStart()
    status.fishNotes.notes += 1
    statusDirty = true
    if (FISH_NOTE_OWN.test(text)) return
    status.fishNotes.others += 1
    if (FISH_NOTE_BILI.test(text)) status.fishNotes.bili += 1
    // 落在一轮里：这一轮就算（这一步的工具调用可能已经看过它）。落在哪儿都先记成 fresh：模型带着它答完一步才算读过，没答完就带到下一轮
    if (mainTurnOpen) noteOthersApply()
    if (mainNotePending.session !== sessionId) Object.assign(mainNotePending, { session: sessionId, sent: false })
    mainNotePending.fresh = true
    notePendingSave()
  }
  ctx.on('session/event', (session, event) => {
    const id = String(session?.id ?? '')
    if (id === '') return
    if (id === mainSessionId() && event?.type === 'turn/start') {
      mainTurnRoles.clear()
      mainTriggerRole = 'admin'
      foreignRead = false
      mainOtherLines = false
      mainRetryBlind = false
      mainRetryOwner = false
      // 第 46 条：还没被带着答过一次的便条（两轮之间落进来的、上一轮请求失败或没起步的、重启前留下的），这一轮照样算
      mainNoteOthers = false
      mainTurnOpen = true
      telegramTurnPost = undefined
      mainTurnStartAt = Date.now() // 第 51 条
      if (mainNotePending.fresh || mainNotePending.sent) {
        if (mainNotePending.session === '' || mainNotePending.session === id) noteOthersApply()
        else { Object.assign(mainNotePending, { session: '', fresh: false, sent: false }); notePendingSave() } // 主会话换了：旧会话里的便条这里没有
      }
      return
    }
    // 第 46 条：这一轮又起了一步：这一步之前落进来的便条在这一步的请求里（fresh 升成 sent），等模型答完这一步才算读过
    if (id === mainSessionId() && event?.type === 'step/start') {
      if (mainTurnOpen && mainNotePending.fresh) { mainNotePending.fresh = false; mainNotePending.sent = true; notePendingSave() }
      return
    }
    // 第 46 条：模型答完了一步（请求失败只有 assistant/attempt，到不了这里）：带着便条的那一步读过了；这一步开始以后才落进来的（fresh）不算。
    // 流到一半被取消的那一步不算答完：宿主（rc.2 agent-loop）取消时已有半截内容就发 data.interrupted 为 true 的 assistant/message，sent 留着，下一轮照样算
    if (id === mainSessionId() && event?.type === 'assistant/message') {
      if (mainTurnOpen && mainNotePending.sent && event.data?.interrupted !== true) { mainNotePending.sent = false; notePendingSave() }
      return
    }
    // 第 40 条：DSH rc.2 的「失败后继续」——一轮因为限流、断流这些失败了，主人点继续，会在同一段历史上开一轮，
    // 头一条是内容为空、source.kind 'retry' 的 user/message。它不是 user，以前这一轮就被算成主人的（群友那一轮失败、主人点继续，帮手、说说、眼耳嘴都开着了）。
    // 每轮结束存一份这一轮的角色和标记，retry 时恢复；没有存档（中间重启过、dsh-fish 换过会话）不知道失败的那一轮是谁的，按别人的算
    if (id === mainSessionId() && event?.type === 'turn/end') {
      mainTurnSnap = { session: id, roles: [...mainTurnRoles], foreignRead, mainOtherLines, blind: mainRetryBlind, owner: mainRetryOwner, note: mainNoteOthers }
      mainTurnOpen = false
      // 第 51 条：她这一轮做完的时刻（「你刚醒。」那一行用）：存进 router.json，重启以后还在
      routerState.lastTurnAt = Date.now()
      saveRouter()
      return
    }
    if (id === mainSessionId() && event?.type === 'user/message' && event.data?.source?.kind === 'retry') {
      status.retry = status.retry ?? { turns: 0, noSnap: 0 }
      status.retry.turns += 1
      if (mainTurnSnap === null || mainTurnSnap.session !== id) {
        mainTurnRoles.add('member')
        mainRetryBlind = true // 第 41 条：拒绝的话照实说分不清
        status.retry.noSnap += 1
      } else {
        for (const r of mainTurnSnap.roles) mainTurnRoles.add(r)
        if (mainTurnSnap.foreignRead) foreignRead = true
        if (mainTurnSnap.mainOtherLines) mainOtherLines = true
        if (mainTurnSnap.blind) mainRetryBlind = true
        if (mainTurnSnap.owner) mainRetryOwner = true
        if (mainTurnSnap.note) mainNoteOthers = true // 第 46 条
      }
      mainTriggerRole = mainTurnRoles.has('member') ? 'member' : 'admin'
      statusDirty = true
      return
    }
    if (id === mainSessionId() && event?.type === 'user/message') {
      if (event.data?.source?.kind === 'fish-wake') { lastFishWakeAt = Date.now(); status.fishWakes = (status.fishWakes ?? 0) + 1; statusDirty = true }
      // 这一轮是谁引起的：开头那句和插进来的都算，有一句是群友的就不算主人的。
      // 不在表里的 user（主人在桌面上打的字、dsh-fish 叫醒她）算主人的；时间提示这类不是人说的不算
      const source = event.data?.source ?? {}
      const rpcId = String(source.rpcId ?? '')
      // im- 是桥自己路由的消息，末尾带记号（a 主人、x 主人但带着群里别人的话、m 别人）：排着队跨过重启、表里查不到也认得出。没记号的当别人
      // 桥送的 id 前面带 sys-（第 8 条），先去掉再认；重启前排着队的老 id 没有 sys-，照样认
      const rpcBare = rpcId.replace(/^sys-/, '')
      const imMark = rpcBare.startsWith('im-') ? /-([amx])$/.exec(rpcBare)?.[1] ?? 'm' : null
      // 第 46 条：dsh-fish 直接追加的便条（id fish-note-…、kind user、没有 rpcId、没有时区）不是谁对她说的话：不记 admin，也不算「主人的话进来了」（第 42 条）。
      // 不是 dsh-fish 自己写的交接句的，读到它的那一轮按别人的话算（fishNoteSeen）
      const fishNote = rpcId === '' && source.kind === 'user' && !source.clientTimeZone && FISH_NOTE_ID.test(String(event.data?.id ?? ''))
      const role = fishNote ? null : triggerRoles.get(rpcId) ?? (source.kind === 'user' ? (imMark === null ? 'admin' : imMark === 'm' ? 'member' : 'admin') : null)
      if (fishNote) fishNoteSeen(event.data, id)
      if (imMark === 'x') mainOtherLines = true
      // 只认桥实际投递的本人来信。合并其他发言、重放旧轮或伪造正文都不能授权删除。
      if (role !== null) telegramTurnPost = telegramTurnPost === undefined ? telegramOwnerPosts.get(rpcId) ?? null : null
      telegramOwnerPosts.delete(rpcId)
      triggerRoles.delete(rpcId)
      if (role !== null) mainTurnRoles.add(role)
      if (role === 'member') { mainRetryBlind = false; mainRetryOwner = false } // 第 41 条：真有别人的话进来了，照「有别人的话」说
      else if (role === 'admin' && mainRetryBlind) { mainRetryBlind = false; mainRetryOwner = true } // 第 42 条：主人的话进来了
      mainTriggerRole = mainTurnRoles.has('member') ? 'member' : 'admin'
      // 主人在桌面上直接打的字带 clientTimeZone；插件送进来的（QQ、叫醒、dsh-fish 设置页）都不带
      if (event.data?.source?.kind === 'user' && event.data?.source?.clientTimeZone) markSeen('desk')
      return
    }
    if (helper.sessionId === null || id !== helper.sessionId) return
    if (event?.type === 'turn/start') Object.assign(helperRun, { text: '', mine: false })
    else if (event?.type === 'user/message') {
      // 她交代的事（主人直接在帮手那边说话的那些轮不转给她）
      const src = event.data?.source ?? {}
      if (/^(?:sys-)?helper-/.test(String(src.rpcId ?? ''))) { helperRun.mine = true; helperLast('her') }
      // 主人自己在帮手会话里打的字（带 clientTimeZone）。作业、定时、goal、子代理的消息都不带，落到「跟上一个开口的人」
      else if (src.kind === 'user' && Boolean(src.clientTimeZone) && !helperRun.mine) helperLast('owner')
      // 第 40 条：rc.2「失败后继续」：上一轮是她托的，这一轮接着算她的，结果照样转给她
      else if (src.kind === 'retry' && helperPrevMine && !helperRun.mine) { helperRun.mine = true; status.helper.retried = (status.helper.retried ?? 0) + 1 }
    } else if (event?.type === 'assistant/message') {
      const said = (event.data?.message?.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('').trim()
      if (said !== '') helperRun.text = said
    }
    if (event?.type === 'turn/end') helperPrevMine = helperRun.mine
    if (event?.type === 'turn/end' && helperRun.mine) {
      helperRun.mine = false
      void helperReply(event.data?.reason?.kind).catch((err) => {
        status.helper.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
        warn(`帮手的回话没送到她那里：${err?.message ?? err}`)
      })
    }
  })

  const patchFishIdentity = (assembled, agent) => {
    const companionAt = assembled.sections.findIndex((s) => s?.name === 'dsh-expression:companion' && [FISH_COMPANION_DEFAULT, FISH_COMPANION_DEFAULT_081].includes(String(s.text ?? '')))
    if (companionAt >= 0) assembled.sections[companionAt] = { ...assembled.sections[companionAt], text: FISH_COMPANION }
    const wakeAt = assembled.sections.findIndex((s) => s?.name === FISH_WAKE_SECTION)
    // 第 66 条：dsh-fish 1.1.3 起处境在 context fish:wake-now 里，fish:wake 段只剩那句不变的说明（FISH_WAKE_HINT）
    const wakeNowAt = Array.isArray(assembled.contexts) ? assembled.contexts.findIndex((c) => c?.name === FISH_WAKE_NOW_CONTEXT) : -1
    // 第 44 条：叫醒里「又翻到了」那一行的最后一句要按她这一轮真实可见的工具说，所以先取 visible；取不到也先把 fish:wake 改完再走
    let visible
    try { visible = new Set(toolView(ctx.tools, agent).visible.keys()) } catch { visible = undefined }
    /** 第 25、44、46、51、65 条对处境的改写。第 66 条起 fish:wake 段、fish:wake-now 两条路共用；keepLead：B 站那一行的开头不换（1.1.4 起上游照实写） */
    const wakeRewrite = (raw, keepLead) => {
      // 第 51 条：「你刚醒。」先按桥自己记的她最后一轮判（fishWakeFresh），再走第 25、44 条
      const freshAt = mainTurnOpen ? mainTurnStartAt : Date.now()
      const fresh = fishWakeFresh(String(raw ?? ''), herActivityBefore(freshAt), freshAt)
      if (fresh.kind !== '') { status.wakeFresh[fresh.kind] += 1; statusDirty = true }
      const digest = fishWakeDigest(fishWakeTrue(fresh.text.replace(FISH_WAKE_SELF, FISH_WAKE_TRUE)), visible, keepLead)
      if (digest.kind !== '') { status.wakeDigest[digest.kind] += 1; statusDirty = true }
      const wakeText0 = digest.text
      const wakeNudge = wakeText0.trim() !== '' ? directoryWakeCompressLine() : ''
      const wakeText = wakeNudge !== '' ? `${wakeText0}\n${wakeNudge}` : wakeText0
      // 没叫醒时这一段是空的，空的不标
      return wakeText.trim() === '' ? wakeText : `${wakeText}\n\n${FISH_CARD_LABEL}${FISH_NOTE_MARK.test(wakeText) ? FISH_NOTE_LABEL : ''}${FISH_APPOINT_MARK.test(wakeText) ? FISH_APPOINT_LABEL : ''}`
    }
    // 第 66 条：在原名上改字，宿主发请求前按名字从 dsh-fish 的 provider 重取（refreshContext）会盖回去：换成桥自己名下的那一条，同一位置
    if (wakeNowAt >= 0) {
      const wakeNow = assembled.contexts[wakeNowAt]
      if (typeof wakeNow?.text !== 'string') { status.wakeCtx.dropped += 1; statusDirty = true }
      else if (wakeNow.text.trim() !== '') {
        assembled.contexts[wakeNowAt] = { ...wakeNow, name: FISH_WAKE_NOW_OWN, interpolate: false, text: wakeRewrite(wakeNow.text, true) }
        status.wakeCtx.ctx += 1
        statusDirty = true
      }
    }
    if (wakeAt >= 0) {
      const wakeRaw = String(assembled.sections[wakeAt].text ?? '')
      // 第 66 条：有 fish:wake-now（或这一段正好是那句不变的说明）时 fish:wake 段原样留着：再挂卡片说明、催压那行，它就又会变
      if (wakeNowAt >= 0 || wakeRaw === FISH_WAKE_HINT) { status.wakeCtx.hint += 1; statusDirty = true }
      else {
        if (wakeRaw.trim() !== '') { status.wakeCtx.section += 1; statusDirty = true }
        assembled.sections[wakeAt] = { ...assembled.sections[wakeAt], text: wakeRewrite(wakeRaw, false) }
      }
    }
    // 第 48 条：身份段里 dsh-fish 1.0 按代称填的两段（冲突那段、chat.anchor 那段）指主人的字换成「主人」（不看 visible；heardIdentityFix）
    heardIdentityPatch(assembled)
    // 第 61 条：「## 你认识的{T}」、growth_commit 那句换成主人的叫法（不看 visible；knowIdentityFix）
    knowIdentityPatch(assembled)
    if (visible === undefined) return
    const humanism = [...visible].filter((n) => n.startsWith('bili_humanism_'))

    let bridgeFold = false // 第 51 条：这一轮身份段 Mem 那段写没写 search_context
    const index = assembled.sections.findIndex((s) => s?.name === FISH_SECTION)
    if (index >= 0) {
      let text = String(assembled.sections[index].text ?? '')
      const hasVisual = visible.has('bili_humanism_frames') || visible.has('bili_humanism_visual')
      // 第 41 条：her_leave 那两行连着认得出就整行换；认不出照旧只换半句
      // 第 46 条：三处都按这段里真出现的代称认（主人 / 她 / TA），换上去的照旧是主人的那几句
      const leaveLines = fishSeenAs(FISH_LEAVE_LINES_SEEN, text)
      if (text.split(leaveLines).length === 2) text = text.replace(leaveLines, () => FISH_LEAVE_LINES_TRUE)
      text = text.replaceAll(fishSeenAs(FISH_LEAVE_SEEN, text), FISH_LEAVE_TRUE)
      // 第 42 条：第三行也认得出（正好一处）就整句换
      const leaveLine3 = fishSeenAs(FISH_LEAVE_LINE3_SEEN, text)
      if (text.split(leaveLine3).length === 2) text = text.replace(leaveLine3, () => FISH_LEAVE_LINE3_TRUE)
      text = text.replace(FISH_SAY_BRIEF, '')
      if (!visible.has('bili_watch')) text = text.replace(FISH_WATCH_LINE, hasVisual ? FISH_VISUAL_LINE + '\n' : '') // 她看得到 bili_watch（biliHumanismOnly 关着）时原样
      // 第 51 条：dsh-fish 1.0 新加的 bili_sub 那一行，她看不到 bili_sub 时去掉
      if (!visible.has('bili_sub')) text = text.replace(FISH_SUB_LINE, '')
      // 第 44 条：her_recall 说明里拿 bili_watch 举例，她看不到它
      if (!visible.has('bili_watch')) text = text.replace(FISH_RECALL_WATCH, () => FISH_RECALL_WATCH_TRUE)
      text = text.replace(FISH_LOOK_BRIEF, () => { const t = lookBrief(visible); return t === '' ? '' : t + '\n' })
      if (!visible.has('bili_speak')) text = text.replace(FISH_SPEAK_UNDER, '')

      const match = text.match(FISH_ALLOW_LINE)
      const listed = match ? match[1].split('、').map((s) => s.trim()).filter(Boolean) : []
      const names = [...new Set([...listed, ...humanism])].filter((n) => visible.has(n))
      const line = names.length > 0 ? `另外，${OWNER()}还放行了这几样：${names.join('、')}。它们也在你手边。` : ''
      if (match) text = text.replace(FISH_ALLOW_LINE, line)
      // 第 47 条：以前接在「屋里只有这几样…」（FISH_ROOM_LINE）后面，0.9.9 的身份段没有这一句，一直落到末尾：现在直接接在末尾
      else if (line !== '') text = text + '\n' + line

      const split = memorySplitParagraph(visible, humanism.length > 0, memSwitches)
      bridgeFold = split.includes('search_context')
      if (split !== '') {
        text = line !== '' && text.includes(line) ? text.replace(line, () => line + '\n' + split) : text + '\n' + split
      }

      assembled.sections[index] = { ...assembled.sections[index], text }
      status.lastFishTools = names
      status.lastFishMemTools = [...visible].filter((n) => n.startsWith(MEM_PREFIX)).map((n) => n.slice(MEM_PREFIX.length))
    }
    // 第 51 条：dsh-fish 1.0 起 fish:tools 末尾接一段「很久以前的对话太长，会被压成摘要…」（restrict.js foldedRecallNote）。
    // 这一轮身份段 Mem 那段已经指了 search_context（第 47 条）：上游那段整段去掉，不说两遍；Mem 那段没写（Mem 没连上、看不见 search_context）就留着上游的。
    // 逐字认、只认段尾那一整段（FISH_FOLD_NOTE），认不出不动
    const toolsAt = assembled.sections.findIndex((s) => s?.name === FISH_TOOLS_SECTION)
    if (toolsAt >= 0) {
      const toolsText = String(assembled.sections[toolsAt].text ?? '')
      if (FISH_FOLD_NOTE.test(toolsText)) {
        // 第 53 条（H-4）：她这一轮看得见的 search_context 说明是 fish 包 0.3.0 那份（新找法）时，这段按新找法改写，不看 Mem 那段写没写；
        // 不是（0.2.0、看不见 search_context、取不到说明）照第 51 条
        const v2 = foldV2Of(agent)
        if (v2 !== null) {
          const fv2Base = foldV2Text(toolsText.match(FISH_FOLD_NOTE)?.[0] ?? '', v2)
          const fv2Unified = directorySwitchOn()
            ? fv2Base.replace('要看整块，再用 decompress 取回来', '要看大块，用 decompress 先看子块目录或传 offset / limit 分页取回原话')
            : fv2Base
          assembled.sections[toolsAt] = { ...assembled.sections[toolsAt], text: toolsText.replace(FISH_FOLD_NOTE, (m) => (m.startsWith('\n\n') ? '\n\n' : '') + fv2Unified) }
          status.fishFoldV2.rewritten += 1
          statusDirty = true
        } else if (bridgeFold) {
          assembled.sections[toolsAt] = { ...assembled.sections[toolsAt], text: toolsText.replace(FISH_FOLD_NOTE, '') }
          status.fishFold.dropped += 1
        } else status.fishFold.kept += 1
      }
    }
    // 第 51 条：fish:catalog 那一句（见 FISH_CATALOG_TAIL）：她这一轮看得见 qq_history 才换。status.fishCatalog = { fixed, kept }，按组装次数数
    const catalogAt = assembled.sections.findIndex((s) => s?.name === FISH_CATALOG_SECTION)
    if (catalogAt >= 0) {
      const catalogText = String(assembled.sections[catalogAt].text ?? '')
      if (catalogText.includes(FISH_CATALOG_TAIL)) {
        if (visible.has(QQ_HISTORY_TOOL)) {
          const catTail = directorySwitchOn() && visible.has('search_context')
            ? '想不起哪件事，经历和判断用 her_recall 翻，日记用 her_diary 翻，待办看 her_note；这个对话里早先折起的和近期的原话用 search_context 找，QQ 上的聊天原话用 qq_history 翻；都翻不到就照实说想不起来，别猜。'
            : FISH_CATALOG_TAIL_TRUE
          if (catTail !== FISH_CATALOG_TAIL_TRUE) status.directory.unifiedGuidance += 1
          assembled.sections[catalogAt] = { ...assembled.sections[catalogAt], text: catalogText.replace(FISH_CATALOG_TAIL, () => catTail) }
          status.fishCatalog.fixed += 1
        } else status.fishCatalog.kept += 1
      }
    }
    // 第 51 条：钩子先后反过来时桥看到的 fish:beliefs（见 fishBeliefsFix）。真宿主里这一段这时还不在，这里什么都不做
    const beliefsAt = assembled.sections.findIndex((s) => s?.name === FISH_BELIEFS_SECTION)
    if (beliefsAt >= 0) {
      const beliefsText = String(assembled.sections[beliefsAt].text ?? '')
      const beliefsFixed = fishBeliefsFix(beliefsText, visible)
      if (beliefsFixed !== beliefsText) {
        assembled.sections[beliefsAt] = { ...assembled.sections[beliefsAt], text: beliefsFixed }
        status.fishBeliefs.fixed += 1
      }
    }
    try {
      const dirText = directorySectionText()
      if (dirText !== null && !assembled.sections.some((s) => s?.name === DIRECTORY_SECTION_NAME)) {
        const catIdx = assembled.sections.findIndex((s) => s?.name === FISH_CATALOG_SECTION)
        const baseOrder = catIdx >= 0 && Number.isFinite(assembled.sections[catIdx]?.order) ? assembled.sections[catIdx].order + 0.5 : 450
        const sec = { name: DIRECTORY_SECTION_NAME, order: baseOrder, text: dirText }
        if (catIdx >= 0) assembled.sections.splice(catIdx + 1, 0, sec)
        else assembled.sections.push(sec)
      }
    } catch (err) {
      warn(`拼时间目录段失败：${err?.message ?? err}`)
    }
    try {
      const seen = scrollSeenSection(visible)
      if (seen !== '') pushOwn(assembled, 'local-bridge:bili-scroll-seen', seen)
    } catch (err) {
      warn(`读 bili-scroll 刷过的视频失败：${err?.message ?? err}`)
    }
    status.fishPromptPatched += 1
    statusDirty = true
  }

  const dropHarnessPersona = (assembled, agent) => {
    const before = assembled.sections.length
    // 派活的工具放出来了，讲它怎么用的那段也留下
    const free = peerReleased(String(agent?.session?.id ?? ''))
    const keep = (n) => /^tool:subagent(?::|$)/.test(n) && free.has('subagent')
    assembled.sections = assembled.sections.filter((s) => !FISH_DROP_SECTIONS.has(s?.name) || keep(s.name))
    if (Array.isArray(assembled.contexts)) assembled.contexts = assembled.contexts.filter((c) => !FISH_DROP_CONTEXTS.has(c?.name) || keep(c.name))
    if (assembled.sections.length !== before) {
      status.harnessPersonaDropped += 1
      statusDirty = true
    }
  }

  // 她最近一次看到的系统提示分段与工具数（只记名字和字数，便于核对）
  const snapshotFishPrompt = (assembled, agent) => {
    status.lastFishPrompt = {
      session: String(agent?.session?.id ?? ''),
      sections: assembled.sections.map((s) => `${s?.name}:${String(s?.text ?? '').length}`),
      contexts: (assembled.contexts ?? []).map((c) => c?.name),
      tools: Array.isArray(assembled.tools) ? assembled.tools.length : null,
    }
    statusDirty = true
  }

  /**
   * 第 73 条：桥自己的段各有固定的位置，少变的在前。DSH 0.2.3 起按段比对，文字没变、order 变了也把那一段整段重发一遍；
   * 以前照「现有最大的加一」现编，前面多插一段（去找主人那一轮、有刷过的视频），后面的 im、life 就跟着挪号，几千字原样再进一次历史。
   * 20000 起：排在 dsh-fish 和别的插件（都在 11000 以下）后面
*/
  const OWN_SECTION_ORDER = new Map([
    ['local-bridge:group-privacy', 20000],
    ['local-bridge:helper', 20010],
    ['local-bridge:qq-meme', 20020],
    ['local-bridge:im', 20030],
    ['local-bridge:life', 20040],
    ['local-bridge:sts', 20050],
    ['local-bridge:group-digest', 20060],
    ['local-bridge:bili-scroll-seen', 20070],
    ['local-bridge:qq-reach', 20080],
    ['local-bridge:night', 20090],
  ])
  // 视频标题、群里的原话都可能带 {{…}}：不让宿主当变量去换（认不出的变量会让这一轮整个装不起来）
  const pushOwn = (assembled, name, text) => assembled.sections.push({ name, order: OWN_SECTION_ORDER.get(name), text, interpolate: false })
  /**
   * 第 73 条：只管一阵子的段，这一轮不用时推一份空的。段是在这里现推的，不是登记在宿主那儿的：哪一轮不推了，DSH 什么也不说，
   * 以前那份就一直算数（「这一轮没人找你，现在是 20:49」到第二天还在）。推空的，DSH 才会补一句下面的话把它撤掉；
   * 从来没推过正文的，空的那份 DSH 不记，历史里一个字都不多
*/
  const PASSING_SECTIONS = new Map([
    // 这两句会和新一次叫醒的处境挨着（夜里那轮之后紧接着去找主人；有的线路还把它排在来信后面），所以要说清是哪一次、别把眼前这份也说没了
    ['local-bridge:qq-reach', '以前叫你去找人说话的那一轮，写的处境已经过去了；这一轮要是另写了处境，照这一轮的看。'],
    ['local-bridge:night', '以前夜里叫醒你的那一轮，写的处境已经过去了；这一轮要是另写了处境，照这一轮的看。'],
    ['local-bridge:sts', '杀戮尖塔这会儿没在打，前面讲怎么打的那段先不算。'],
    ['local-bridge:group-digest', '前面摘的群里的话已经过时，不用再看。'],
    ['local-bridge:bili-scroll-seen', '前面列的 bili-scroll 刷过的视频已经过时，不用再看。'],
  ])
  // 这两段只挂在主会话上：路由关了、换了房，旧会话里那份也要撤，不然它一直教她用一个已经没有的 im_send
  const HOME_SECTIONS = new Map([
    ['local-bridge:im', '消息不再都送到这条对话，前面讲怎么用 im_send 回话的那段不算了。'],
    ['local-bridge:life', '前面讲「以前的日子」去哪儿翻的那段不算了。'],
  ])
  const withdrawPassed = (assembled, home) => {
    const there = new Set(assembled.sections.map((sec) => sec?.name))
    for (const [name, replacement] of home ? [...PASSING_SECTIONS, ...HOME_SECTIONS] : PASSING_SECTIONS) {
      if (!there.has(name)) assembled.sections.push({ name, order: OWN_SECTION_ORDER.get(name), text: '', replacement })
    }
  }
  // 第 58 条：别的插件没写 order 的段，第一次见到时给一个号，以后一直用它（桥重挂才重编），排在最后
  const strangerOrder = new Map()
  const orderOfStranger = (name) => {
    if (!strangerOrder.has(name)) strangerOrder.set(name, 30000 + strangerOrder.size)
    return strangerOrder.get(name)
  }

  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    if (LB_LABEL_DERIVE) await lbOwnerRefreshCapped(1500) // 第 54 条：照 dsh-fish 认出的称呼，组装前最多等 1.5 秒
    const assembled = await next()
    const agent = context?.agent
    if (agent === undefined || !Array.isArray(assembled?.sections)) return assembled
    try {
      if (inFishWorkspace(agent)) dropHarnessPersona(assembled, agent)
      if (isFishAgent(agent)) patchFishIdentity(assembled, agent)
      if (inFishWorkspace(agent)) snapshotFishPrompt(assembled, agent)
      if (isOnebotAgent(agent)) pushOwn(assembled, 'local-bridge:qq-meme', ONEBOT_MEME_HINT)
      if (isHelperAgent(agent)) pushOwn(assembled, 'local-bridge:helper', HELPER_SECTION)
      const reach = reaching.get(String(agent?.session?.id ?? ''))
      if (reach?.section !== undefined) pushOwn(assembled, reach.kind === 'night' ? 'local-bridge:night' : 'local-bridge:qq-reach', reach.section)
      const main = routerOn && isMainAgent(agent)
      if (main) {
        // 回复器、拆句、戳一戳这些用法写在 im_send 自己的说明里，不进这一段
        replierConfig()
        pushOwn(assembled, 'local-bridge:im', routerSection(places, channels.has('telegram')))
        if (LB_FEAT.life) pushOwn(assembled, 'local-bridge:life', lifeSection()) // 第 54 条
        if (sts.playing) pushOwn(assembled, 'local-bridge:sts', STS_SECTION)
      }
      if (isOnebotGroupAgent(agent)) {
        pushOwn(assembled, 'local-bridge:group-privacy', GROUP_PRIVACY_HINT)
      } else if (!main && (isOnebotAgent(agent) || isFishAgent(agent))) {
        const digest = groupDigestSection()
        if (digest !== '') pushOwn(assembled, 'local-bridge:group-digest', digest)
        statusDirty = true
      }
      // home.json 一时读不到（主会话是谁不知道）时先不撤 im、life：读回来又要整段重发一遍
      if (main || isOnebotAgent(agent) || isFishAgent(agent)) withdrawPassed(assembled, !isOnebotAgent(agent) && (main || !routerOn || mainSessionId() !== null))
    } catch (err) {
      warn(`系统提示修正失败：${err?.message ?? err}`)
    }
    // 第 58 条：没有 order 的段补一个，排在最后、先后不变（DSH 把 order 记进 system/message，undefined 整条被拒）
    try {
      const names = []
      assembled.sections = assembled.sections.map((sec) => {
        if (sec === null || typeof sec !== 'object' || Number.isFinite(sec.order)) return sec
        const name = String(sec.name ?? '')
        names.push(name)
        return { ...sec, order: orderOfStranger(name) }
      })
      if (names.length > 0) {
        status.sectionOrder.fixed += names.length
        status.sectionOrder.lastNames = names.slice(0, 20)
        statusDirty = true
      }
    } catch (err) {
      warn(`补段的 order 失败：${err?.message ?? err}`)
    }
    if (statusDirty) writeStatus()
    return assembled
  })

  // 第 52 条：门的轮次表（最后挂，不挪别的 session/event 监听的先后）
  gateListen()
  // 桥挂上时已经在的会话（桥重挂过、或者装上时 DSH 开着）：agent/created 早过了，补走一遍
  for (const agent of ctx.get?.('agents')?.list?.() ?? []) {
    try { onAgent({ agent }); agentsReplayed.add(agent) } catch (err) { warn(`已经开着的会话没接上：${err?.message ?? err}`) }
  }

  writeStatus()
}
