  // ---- 53. 翻旧话的结果里相对日期加注记（D7）、fish:tools 末尾那段折叠提示按新找法改写（H-4）----
  // 算法是 @mochi-fish/reldate（RELDATE_VERSION 3）：reldate 自己不 import、不碰进程、不取「现在」。版本或形状对不上：D7 整条不开。
  // 只在工具执行时改 her_recall、qq_history 的结果；不碰请求期现贴的字、历史消息、她发出去的话。出任何错只计数（errors），结果原样给。
  const RELDATE_TZ_MIN = -new Date().getTimezoneOffset() // 载入那一刻进程的 UTC 偏移（分钟，只用固定偏移）。两个工具摆的钟点是进程本地时间，每一行另核那一刻的偏移也是它，不是就不标
  const RELDATE_SWITCH = stateFile('local-bridge.reldate.json') // 失败即关：只有 {"tools":true} 才开，每次调用现读
  const relDateLoad = () => {
    try {
      const mod = RELDATE
      if (mod?.RELDATE_VERSION !== '3' || typeof mod.RELDATE_LEGEND !== 'string' || typeof mod.annotateText !== 'function' || typeof mod.annotateWindow !== 'function') return { mod: null, why: 'shape' }
      return { mod, why: 'ok' }
    } catch {
      return { mod: null, why: 'eval' }
    }
  }
  const relDateMod = relDateLoad()
  status.relDates = {
    loaded: relDateMod.mod !== null, why: relDateMod.why, version: relDateMod.mod?.RELDATE_VERSION ?? null,
    on: false, switch: 'unread', // 开关上一次读到的样子：on / off / absent / unreadable / bad（还没读过是 unread）
    recall: { seen: 0, annotated: 0, hits: 0, rows: 0 }, // 开着时她工作区里 her_recall 的结果：看过几份、几份加了注记、一共几处、认得出的行
    qq: { seen: 0, annotated: 0, hits: 0, rows: 0 }, // 同上，qq_history（只算翻到了记录的）
    skips: {}, // 不标的原因：reldate 自己那几类，加桥的 tz（这一刻进程偏移不是 540）、row（行认不出）、voice（读到别人说的）
    imSend: 0, echo: 0, // 她工作区里的 im_send 数过几条、其中有「（=20」的几条：只数，不改她的话
    errors: 0,
  }
  status.fishFoldV2 = { rewritten: 0 } // H-4：fish:tools 末尾那段按新找法改写的次数（按组装次数数）
  const relDateSwitch = () => {
    let raw
    try {
      const st = statSync(RELDATE_SWITCH)
      if (!st.isFile() || st.size > 1024) return 'bad'
      raw = readFileSync(RELDATE_SWITCH, 'utf8')
    } catch (err) {
      return err?.code === 'ENOENT' ? 'absent' : 'unreadable'
    }
    let v
    try { v = JSON.parse(raw.replace(/^﻿/, '')) } catch { return 'unreadable' }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'bad'
    const keys = Object.keys(v)
    if (keys.length !== 1 || keys[0] !== 'tools' || typeof v.tools !== 'boolean') return 'bad'
    return v.tools ? 'on' : 'off'
  }
  /** D7 这一次开不开：嵌的那份载上了，而且开关文件现读是 {"tools":true}*/
  const relDateOn = () => {
    if (relDateMod.mod === null) return false
    let sw
    try { sw = relDateSwitch() } catch { sw = 'unreadable' }
    const on = sw === 'on'
    if (status.relDates.switch !== sw || status.relDates.on !== on) { status.relDates.switch = sw; status.relDates.on = on; statusDirty = true }
    return on
  }
  const relDateTzOk = (ms) => Number.isFinite(ms) && -new Date(ms).getTimezoneOffset() === RELDATE_TZ_MIN
  const relDateSkip = (k) => { status.relDates.skips[k] = (status.relDates.skips[k] ?? 0) + 1 }
  const relDateCount = (skips) => { for (const [k, n] of Object.entries(skips ?? {})) if (Number.isInteger(n) && n > 0) status.relDates.skips[k] = (status.relDates.skips[k] ?? 0) + n }
  /** 一段正文加注记。末尾是「…」（被截过）时，碰到截断处的那一处不标（截掉的字可能就是这个说法的后半）。回 { text, hits, skips }*/
  const relDateBody = (body, anchor) => {
    const opts = { tzOffsetMin: RELDATE_TZ_MIN }
    if (body.length > 1 && body.endsWith('…')) {
      const we = body.length - 2
      const w = relDateMod.mod.annotateWindow(body, 0, we, anchor, opts)
      return { text: w.text + body.slice(we), hits: w.hits.length, skips: w.skips }
    }
    const r = relDateMod.mod.annotateText(body, anchor, opts)
    return { text: r.text, hits: r.hits.length, skips: r.skips }
  }
  // her_recall 的一行（dsh-fish 1.0.2 recall.js renderRecall）：「- 日期 钟点（N 天前）｜」+ 正文 +〔——当时你在说「…」〕〔｜聊天里说的〕〔（改口说明）〕〔（编号）〕
  // +〔来路：1.1.5–1.1.7 一栏「｜亲见」这样；1.2.0 起「｜记法：…」「｜来路：…」两栏，来路后面可能带「（依据）」〕+〔1.3.0 起带词翻找时「｜覆盖 N%」〕。
  // 行尾这几栏认不出就会连着（编号）当成正文交给注记：截过的那一句末尾不再是「…」，截断处的说法会照没截的标
  const RECALL_ROW_RE = /^- (\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?(?:（\d{1,6} 天前）)?｜/
  const RECALL_WHO_RE = lbDynRe(() => String.raw`^(?:(?:${OWNER_ALT()})说：|(?:${OWNER_ALT()})在群里说：|回复：)`, "") // 只拿掉第 48 条核过的「主人」和别人回她的；别的「X说：」开头的连着正文交进去（算转述，不标）
  const RECALL_ID_RE = /（[A-Za-z0-9_.:-]{1,64}）$/
  const RECALL_REVISE_RE = /（(?:推翻了|修正了|仍然成立|改口)[^（）\n]{0,400}那是更早说的）$/
  const RECALL_CHAT_SUFFIX = '｜聊天里说的'
  const RECALL_COVER_RE = /｜覆盖 \d{1,3}%$/ // dsh-fish 1.3.0 起带词翻找时行末的覆盖率（在记法、来路后面，是最后一栏）
  const RECALL_SRC_TAG_RE = /(?:｜(?:亲见|转述|我推的|自记|未验)|｜记法：[^｜\n]*(?:｜来路：[^｜\n]*)?|｜来路：[^｜\n]*)$/ // 第 66 条：dsh-fish 1.1.5 起（编号）后面的来路；1.2.0 起是「｜记法：…｜来路：…」两栏
  const RECALL_EXCERPT_RE = lbDynRe(() => String.raw`（只记了(?:${OWNER_ALT()}|他|她|TA|\{T\})当时那句话的开头这一段）$`, '') // 第 66 条：heard 被截过的说明
  const RECALL_ANCHOR_OPEN = '——当时你在说「'
  /** her_recall 的整份结果：只认列表行，锚点是这一行自己的日期钟点。回 { text, hits }；一处都没标时 text 原样*/
  const relDateRecall = (text) => {
    let hits = 0
    const out = text.split('\n').map((line) => {
      const m = RECALL_ROW_RE.exec(line)
      if (m === null) return line
      const y = Number(m[1])
      const mo = Number(m[2])
      const d = Number(m[3])
      const clock = m[4] !== undefined
      const hh = clock ? Number(m[4]) : 0
      const mi = clock ? Number(m[5]) : 0
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mi > 59) { relDateSkip('row'); return line }
      const lo = Date.UTC(y, mo - 1, d, hh, mi) - RELDATE_TZ_MIN * 60_000
      const day = new Date(lo + RELDATE_TZ_MIN * 60_000)
      if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) { relDateSkip('row'); return line }
      const hi = clock ? lo + 59_999 : lo + 86_399_999
      if (!relDateTzOk(lo) || !relDateTzOk(hi)) { relDateSkip('tz'); return line }
      let rest = line.slice(m[0].length)
      if (rest.startsWith('读到别人说：')) { relDateSkip('voice'); return line }
      status.relDates.recall.rows += 1
      const who = RECALL_WHO_RE.exec(rest)?.[0] ?? ''
      rest = rest.slice(who.length)
      let tail = ''
      const cut = (re) => { const t = re.exec(rest); if (t !== null) { tail = t[0] + tail; rest = rest.slice(0, t.index) } }
      cut(RECALL_COVER_RE) // 1.3.0：覆盖率在最后，先切它
      cut(RECALL_SRC_TAG_RE)
      cut(RECALL_ID_RE)
      cut(RECALL_REVISE_RE)
      cut(RECALL_EXCERPT_RE)
      if (rest.endsWith(RECALL_CHAT_SUFFIX)) { tail = RECALL_CHAT_SUFFIX + tail; rest = rest.slice(0, rest.length - RECALL_CHAT_SUFFIX.length) }
      const at = rest.lastIndexOf(RECALL_ANCHOR_OPEN)
      if (at >= 0 && rest.endsWith('」')) { tail = rest.slice(at) + tail; rest = rest.slice(0, at) }
      const r = relDateBody(rest, { lo, hi })
      relDateCount(r.skips)
      if (r.hits === 0) return line
      hits += r.hits
      return m[0] + who + r.text + tail
    })
    return { text: hits > 0 ? `${out.join('\n')}\n${relDateMod.mod.RELDATE_LEGEND}` : text, hits }
  }
  /** qq_history 的行（qqHistoryText 里的 { r, line, body }）：开着时每一行按那条消息自己的时刻标正文。回 { lines, hits, legend }；关着、一处都没标时 lines 就是原来的行*/
  const relDateQq = (lines) => {
    const plain = { lines: lines.map((x) => x.line), hits: 0, legend: '' }
    try {
      if (!relDateOn()) return plain
      status.relDates.qq.seen += 1
      statusDirty = true
      let hits = 0
      const out = lines.map((x) => {
        const at = x?.r?.at
        if (typeof x?.body !== 'string' || x.body === '' || typeof x.line !== 'string' || !x.line.endsWith(x.body) || !Number.isFinite(at)) { relDateSkip('row'); return x.line }
        if (!relDateTzOk(at)) { relDateSkip('tz'); return x.line }
        const full = typeof x.r.rdFull === 'string' ? x.r.rdFull : x.body
        let r
        if (full === x.body) r = relDateMod.mod.annotateText(full, { at }, { tzOffsetMin: RELDATE_TZ_MIN })
        else {
          // 截到 300 字的那一行：按整句判引号、分句、转述，只插截下来那段里的注记
          const cutAt = x.body.length - 1
          if (!x.body.endsWith('…') || full.slice(0, cutAt) !== x.body.slice(0, cutAt)) { relDateSkip('row'); return x.line }
          const w = relDateMod.mod.annotateWindow(full, 0, cutAt, { at }, { tzOffsetMin: RELDATE_TZ_MIN })
          r = { text: `${w.text}…`, hits: w.hits, skips: w.skips }
        }
        status.relDates.qq.rows += 1
        relDateCount(r.skips)
        if (r.hits.length === 0) return x.line
        hits += r.hits.length
        return x.line.slice(0, x.line.length - x.body.length) + r.text
      })
      if (hits === 0) return plain
      status.relDates.qq.annotated += 1
      status.relDates.qq.hits += hits
      return { lines: out, hits, legend: relDateMod.mod.RELDATE_LEGEND }
    } catch {
      status.relDates.errors += 1
      statusDirty = true
      return plain
    }
  }
  /** 她工作区里的 im_send：数一下她发出去的话里有没有学着写「（=20…）」。只数，不改她的话（那是她的话）*/
  const relDateEcho = (text, exec) => {
    try {
      if (!inFishWorkspace(exec?.agent)) return
      status.relDates.imSend += 1
      if (String(text).includes('（=20')) status.relDates.echo += 1
      statusDirty = true
    } catch { /* 只数，出错不管*/ }
  }
  // her_recall（她工作区里的）：注册在第 48 条那个 post-execute 前面。宿主的 post-execute 是瀑布、先注册的在外层，所以这里拿到的是第 48 条换过「主人说：」的结果。
  // 关着、出错、门挡下的、失败的结果、别的监听者已经换成 content 的：原样交回
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (exec?.name !== 'her_recall' || !inFishWorkspace(exec?.agent)) return next()
    const decision = await next()
    try {
      if (result?.isError === true || decision?.kind !== 'accept' || decision.content !== undefined) return decision
      if (!relDateOn() || gateMadeOf(exec, result)) return decision
      const v = Object.hasOwn(decision, 'value') ? decision.value : result?.value
      if (typeof v?.text !== 'string') return decision
      status.relDates.recall.seen += 1
      statusDirty = true
      const r = relDateRecall(v.text)
      if (r.hits === 0) return decision
      status.relDates.recall.annotated += 1
      status.relDates.recall.hits += r.hits
      return { ...decision, value: { ...v, text: r.text } }
    } catch {
      status.relDates.errors += 1
      statusDirty = true
      return decision
    }
  })
  // H-4：fish 包 0.3.0 的 search_context 说明里才有的半句。她这一轮看得见的说明里有它，就当新找法开着
  const FOLD_V2_SIGN = '或者直接写一句话都行'
  /** 她这一轮 search_context 的说明是不是新找法那份：是就回 { around }（参数里有没有 around），不是、看不见、取不到回 null*/
  const foldV2Of = (agent) => {
    try {
      const def = toolView(ctx.tools, agent).visible.get('search_context')
      if (typeof def?.description !== 'string' || !def.description.includes(FOLD_V2_SIGN)) return null
      const props = def.parameters?.properties
      return { around: props !== null && typeof props === 'object' && Object.hasOwn(props, 'around') }
    } catch {
      return null
    }
  }
  /** fish:tools 末尾那段按新找法改写：第一行照上游原样，第二行起说新找法。old 是上游原来那段（认它写没写 decompress 那一行）*/
  const foldV2Text = (old, v2) => {
    const more = [v2.around && '想看哪一处前后，around 填它的 m 编号', old.includes('\n要读原话，再用 decompress 把那一段取回来') && '要看整块，再用 decompress 取回来'].filter(Boolean)
    return [
      '很久以前的对话太长，会被压成摘要——那时候的原话就不在眼前了。想翻的话：',
      '先用 search_context 找（写几个词，或者直接写一句话都行），它会给出命中的那一小段原话，标着是谁说的、在哪一块；',
      ...(more.length > 0 ? [`${more.join('；')}。`] : []),
      '找不到不等于没发生过：可能那块只是没被压过，也可能词没对上，换个说法再试。',
    ].join('\n')
  }
  // 第 67 条：her_person 回给她的名单表头、第一行和三句回执里指主人的代称（dsh-fish 写成 {T} 时，use.js 执行时按代称填）换成主人的叫法（herPersonOwnerFix）。
  // 执行时改工具结果（交回 value，宿主按 dsh-fish 自己的 render 重画），存进历史以后不再变，不是请求期改写。认不出原样留着
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (exec?.name !== 'her_person' || !inFishWorkspace(exec?.agent)) return next()
    const decision = await next()
    const v = result?.value
    if (result?.isError === true || decision?.kind !== 'accept' || decision.content !== undefined || Object.hasOwn(decision, 'value') || typeof v?.note !== 'string') return decision
    const to = status.toolOwner
    to.personCalls += 1
    statusDirty = true
    const note = herPersonOwnerFix(v.note)
    if (note === v.note) return decision
    to.personFixed += 1
    return { ...decision, value: { ...v, note } }
  })
  // 第 48 条：her_recall 的结果里 dsh-fish 给 heard 写的是按代称填的「她说：」「她在群里说：」（1.0 起 recall.js labelled 的 {T}；0.9.9 写死「他」）。
  // 给她看的字里主人不叫「她」「他」：她工作区里的 her_recall，heard 那几行换成「主人说：」「主人在群里说：」，1.0.2 起 heard 下面的接续行换成
  // 「接的是主人说过的」「主人后来接着说：」（heardRecallRelabel：行尾 id、或上面那条列表行的 id 在事件流里真是 heard 才换）。
  // 执行时改工具结果（交回 value，宿主按 dsh-fish 自己的 render 重画），存进历史以后不再变，不是请求期改写。读不了事件流、对不上就原样留着（recallKept）
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if (exec?.name !== 'her_recall' || !inFishWorkspace(exec?.agent)) return next()
    const decision = await next()
    const v = result?.value
    if (result?.isError === true || decision?.kind !== 'accept' || decision.content !== undefined || Object.hasOwn(decision, 'value') || typeof v?.text !== 'string') return decision
    const hb = status.heardBridge
    hb.recallCalls += 1
    statusDirty = true
    if (!RECALL_HEARD_HINT.test(v.text)) return decision
    let heardIds = null
    try {
      const store = fishHeard?.store ?? fishSeen?.store
      if (store) heardIds = new Set((await store.readEvents(store.rootDir())).events.filter((e) => e?.type === 'heard').map((e) => String(e.id)))
    } catch (err) { hb.lastError = heardError('her_recall 换称呼时读不了事件流：', err) }
    const r = heardRecallRelabel(v.text, (id) => heardIds !== null && heardIds.has(String(id)))
    hb.recallRelabeled += r.changed
    hb.recallKept += r.kept
    hb.recallTally = (hb.recallTally ?? 0) + r.tally // 第 66 条
    return r.changed > 0 || r.tally > 0 ? { ...decision, value: { ...v, text: r.text } } : decision
  })
  /**
   * 第 48 条：系统提示组装时（patchFishIdentity 开头，第 51 条那几处之前，不看 visible）把 fish:identity 里两段按代称填的、指主人的字
   * 换成「主人」（heardIdentityFix：「{T}说过的话，和你的判断」、chat.anchor 的「关于把话说到具体处」）。只在系统提示一侧，不碰历史消息、不碰请求期现贴的字。
   * status.heardBridge.identityFixed / identityMissed 按组装次数数（missed：位置对、行的样子认不出，上游改了字）。出错原样不动
*/
  const heardIdentityPatch = (assembled) => {
    try {
      const i = assembled.sections.findIndex((s) => s?.name === FISH_SECTION)
      if (i < 0) return
      const r = heardIdentityFix(String(assembled.sections[i].text ?? ''))
      if (r.changed > 0) { assembled.sections[i] = { ...assembled.sections[i], text: r.text }; status.heardBridge.identityFixed += 1; statusDirty = true }
      if (r.missed > 0) { status.heardBridge.identityMissed += 1; statusDirty = true }
    } catch { /* 系统提示照原样*/ }
  }
  /**
   * 第 61 条：系统提示组装时（紧跟第 48 条 heardIdentityPatch，不看 visible）把「## 你认识的{T}」和 growth_commit 那句里指主人的字换成主人的叫法（knowIdentityFix）。
   * fish:identity 一段；钩子先后反过来时 fish:beliefs 也看。status.knowFix 按组装次数数：seen 认出标题、fixed 换过、firstDropped 去掉过「第一次说话」（开关 knowFirstDrop 开着时才有这个键）、growthFixed 换过 growth_commit 那句、
   * missed 有认不出原样留着的。出错原样不动
*/
  const knowIdentityPatch = (assembled) => {
    try {
      const kf = status.knowFix
      let seen = false
      let fixed = false
      let first = false
      let growth = false
      let missed = false
      for (const name of [FISH_SECTION, FISH_BELIEFS_SECTION]) {
        const i = assembled.sections.findIndex((s) => s?.name === name)
        if (i < 0) continue
        const was = String(assembled.sections[i].text ?? '')
        const r = knowIdentityFix(was)
        if (r.seen > 0) seen = true
        if (r.firstDropped > 0) first = true
        if (r.growthFixed > 0) growth = true
        if (r.missed > 0) missed = true
        if (r.text !== was) { assembled.sections[i] = { ...assembled.sections[i], text: r.text }; fixed = true }
      }
      if (seen) kf.seen += 1
      if (fixed) kf.fixed += 1
      if (first) kf.firstDropped += 1
      if (growth) kf.growthFixed += 1
      if (missed) kf.missed += 1
      if (seen || fixed || missed) statusDirty = true
    } catch { /* 系统提示照原样*/ }
  }
  const startSeen = () => {
    const ready = loadSeen().catch((err) => {
      seenError(err)
      warn(`「主人来过」没接上 dsh-fish：${err?.message ?? err}`)
      return () => {}
    })
    return () => { void ready.then((release) => release()) }
  }
  if (typeof ctx.effect === 'function') ctx.effect(startSeen, 'local-bridge.seen')
  else ctx.on('dispose', startSeen())

