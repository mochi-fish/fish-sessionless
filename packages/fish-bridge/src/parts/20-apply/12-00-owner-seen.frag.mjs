  // ---- 20. 主人来过 ----
  // 要和 dsh-fish 用同一份模块（同一个 wakewin 计数）：跟 onebot 一样按 node_modules 里的路径导入，Node 会解析成同一个真实路径
  const FISH_LIB = join(peerDir(PEER_FISH), 'lib')
  if (PEER_FISH.filter((n) => existsSync(join(LB_PROFILE_DIR, 'node_modules', ...n.split('/')))).length > 1) tell(`dsh-fish 装了两份（${PEER_FISH.join(' 和 ')}），「主人来过」可能记错，留一份`)
  const SEEN_GAP_MS = 30 * 60_000
  status.seen = { hold: 'off', marked: 0, lastAt: null, lastWhy: '', lastError: '' }
  let fishSeen = null
  let seenChain = Promise.resolve()
  const seenError = (err) => {
    status.seen.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
    statusDirty = true
  }
  // 第 48 条：主人在 QQ 上的话记成 heard（照这一条的做法，用 dsh-fish 自己的 hear / store / derive / settings）。
  // 开关：证据账根里的 heard-switch.json（上线时是 ~/.dsh-fish-ledger/heard-switch.json；第 49 条的路径挡板挡着她、帮手、她托的事，
  // 写者只有上线脚本），每条主人的消息现读（heardSwitchAt）：不在 → 只数、只挑、不写（dry）；{"write": true} → 真写；{"off": true} → 什么都不做；
  // 读出任何错、内容认不出 → off（status.heardBridge.mode 'off-bad-file'）；第 49 条没就绪、
  // 账本目录不在、盐或 meta.json 不对（号码换不成假名）→ off（'off-no-ledger'）。写进事件流的 heard 删不掉，所以拿不准一律不写。
  // 开关是 {"write": true} 也只在 P1 的门这一刻真挡时才真写——
  // 门（第 52 条）那几样只经 heardP1Gate 取（像 heardLedger），取不到（这份桥里没有第 52 条、改了名字）、或者这一刻不是真挡
  // （gate.json 不是 enforce、读不出、自动退回了、自检不 ok、门的根和开关的根不是同一个、status.gate.effective 不是 enforce）：这一条照 dry 走
  // （只挑、只数、账里记 dry），另数 skippedNoGate，mode 写 dry、modeWhy 写 write-no-gate:<为什么>。
  // 同目录 local-bridge.heard.json 只放计数：n 是进数的主人的消息条数，mark 是上次挑中时数到几（照 hearTurn 的 turns / hearAt），dryPicked / written 是累计挑中、
  // 写进去的条数（跨重启；证据账里每次挑中另有一行 op/heard-write）。它在她写得进去的目录里，所以里面以前的 dry / off 键不再起作用：
  // 读到了记进 status.heardBridge.legacyKeys，桥存计数时原样留着（只是不丢别人写的键；旧一代第 48 条的桥 heard.json 里没有 dry 就真写，装回它不安全）。读不出来、坏了：不进数、不挑、不写，桥也不覆盖它
  const HEARD_STATE = stateFile('local-bridge.heard.json')
  const HEARD_SWITCH_NAME = 'heard-switch.json'
  const HEARD_SETTLE_MS = 5000 // 第 49 条的核心还在载入时，最多等这么久再读开关（等不到算 off）
  status.heardBridge = {
    state: 'off', mode: 'off-no-ledger', modeWhy: 'not-read', modeAt: null, counts: 'ok', legacyKeys: [],
    every: null, count: 0, mark: 0, written: 0, dryPicked: 0, writtenTotal: 0, dryPickedTotal: 0,
    skippedSwitchOff: 0, skippedSwitchBad: 0, skippedNoLedger: 0, skippedSwitchChanged: 0, skippedNoGate: 0, skippedCounts: 0, skippedNoPseudo: 0,
    skippedTeach: 0, skippedNoEnvelope: 0, skippedNotOwner: 0, skippedForward: 0, skippedOff: 0, skippedEvery: 0, skippedNoSentence: 0, skippedQuote: 0,
    quoteExact: 0, quoteGuessed: 0, notReady: 0, failed: 0, ledgerNoted: 0, ledgerMissed: 0,
    recallCalls: 0, recallRelabeled: 0, recallKept: 0, recallTally: 0, identityFixed: 0, identityMissed: 0,
    lastAt: null, lastScene: '', lastChars: 0, lastError: '',
  }
  const heardError = (what, err) => `${new Date().toISOString()} ${what}${String(err?.message ?? err).slice(0, 160)}`
  /**
   * 第 49 条（证据账）那几样只经这里取：根、核心、还在不在载入、op 行的写法。这份桥里没有第 49 条（只当测试基准的那一份）、
   * 或者以后改了名字，取的时候就抛 ReferenceError：一律 null，当账本目录不在（off）
*/
  const heardLedger = () => {
    try {
      return { root: ledgerRootDir, core: ledgerCore, starting: ledgerStarting(), derived: ledgerDerived }
    } catch {
      return null
    }
  }
  /**
   * 第 52 条（P1 的门）那一样只经这里取：gateHeardOk(根) 回 null 才算这一刻真挡（它自己现读 gate.json、自动退回、自检、根）。
   * 这份桥里没有第 52 条、或者以后改了名字，取的时候就抛 ReferenceError：一律当门不在。globalThis 上有同名的东西（别处放的）也当门不在：
   * 没有第 52 条时这个名字会落到全局对象上去找。门说行以后还要 status.gate.effective 正好是 enforce（两样都对才算）。
   * 回 null 才许真写；别的回一个短词（进 modeWhy）
*/
  const heardP1Gate = (root) => {
    if (Object.hasOwn(globalThis, 'gateHeardOk')) return 'no-gate'
    let ask
    try { ask = gateHeardOk } catch { return 'no-gate' }
    if (typeof ask !== 'function') return 'no-gate'
    let no
    try { no = ask(root) } catch { return 'gate-error' }
    if (no !== null) return typeof no === 'string' && /^[a-z0-9-]{1,32}$/.test(no) ? no : 'gate-said-no'
    const g = status.gate
    return g !== null && typeof g === 'object' && g.effective === 'enforce' ? null : 'status-not-enforce'
  }
  const heardIo = { stat: (p) => statSync(p), read: (p) => readFileSync(p, 'utf8') }
  /** 现读开关：{ mode, why }；write / dry 时另带 core、key（证据账的盐，号码换假名用）、derived；开关是 write、门不是真挡时回 dry（带 noGate）*/
  const heardGate = () => {
    const L = heardLedger()
    if (L === null) return { mode: 'off-no-ledger', why: 'no-ledger-code' }
    if (L.starting === true) return { mode: 'off-no-ledger', why: 'starting' }
    if (L.core === null || typeof L.root !== 'string' || L.root === '') return { mode: 'off-no-ledger', why: 'no-root' }
    const sw = heardSwitchAt(L.root, join(L.root, HEARD_SWITCH_NAME), heardIo)
    if (sw.mode !== 'write' && sw.mode !== 'dry') return sw
    // 号码换假名要用证据账的盐：和第 49 条一样先核主人的假名和 meta.json 对得上，对不上不写（不写错标签）
    let key = null
    try {
      const k = L.core.loadKey(L.root)
      const meta = L.core.readMeta(L.root)
      if (k !== null && meta !== null && lbLedgerOwnerOk(L.core, k, meta)) key = k
    } catch { key = null }
    if (key === null) return { mode: 'off-no-ledger', why: 'no-key' }
    // 真写只在 P1 的门这一刻真挡时；不然这一条照 dry 走（markHeard 另数 skippedNoGate）
    if (sw.mode === 'write') {
      const no = heardP1Gate(L.root)
      if (no !== null) return { mode: 'dry', why: `write-no-gate:${no}`, noGate: true, core: L.core, key, derived: L.derived }
    }
    return { ...sw, core: L.core, key, derived: L.derived }
  }
  /** 第 49 条的核心还在载入：等它定下来（最多 HEARD_SETTLE_MS）再读开关*/
  const heardGateSettled = async () => {
    for (let waited = 0; waited < HEARD_SETTLE_MS; waited += 50) {
      if (heardLedger()?.starting !== true) break
      await new Promise((r) => setTimeout(r, 50))
    }
    return heardGate()
  }
  const heardSetMode = (g) => {
    Object.assign(status.heardBridge, { mode: g.mode, modeWhy: String(g.why ?? ''), modeAt: new Date().toISOString() })
    statusDirty = true
  }
  const heardCount = { loaded: false, n: 0, mark: 0, dryPicked: 0, written: 0 }
  /** 读计数文件：{ ok, why, n, mark, dryPicked, written, legacy（以前的开关键）, keep（存的时候原样留着的那几个） }。文件不在算 ok、从 0 数*/
  const heardCountsRead = () => {
    let raw
    try { raw = readFileSync(HEARD_STATE, 'utf8') } catch (err) {
      return err?.code === 'ENOENT' ? { ok: true, n: 0, mark: 0, dryPicked: 0, written: 0, legacy: [], keep: {} } : { ok: false, why: heardErrCode(err) }
    }
    let j
    try { j = JSON.parse(raw) } catch { return { ok: false, why: 'not-json' } }
    if (j === null || typeof j !== 'object' || Array.isArray(j)) return { ok: false, why: 'not-object' }
    const total = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0)
    let n = Number(j.n)
    let mark = Number(j.mark)
    if (!(Number.isSafeInteger(n) && n >= 0 && Number.isSafeInteger(mark) && mark >= 0 && mark <= n)) { n = 0; mark = 0 }
    const legacy = ['dry', 'off'].filter((k) => Object.hasOwn(j, k))
    const keep = { ...(j.dry === true ? { dry: true } : {}), ...(j.off === true ? { off: true } : {}) }
    return { ok: true, n, mark, dryPicked: total(j.dryPicked), written: total(j.written), legacy, keep }
  }
  const heardCountsLoad = () => {
    const r = heardCountsRead()
    const hb = status.heardBridge
    if (!r.ok) { hb.counts = `bad:${r.why}`; statusDirty = true; return false }
    Object.assign(heardCount, { loaded: true, n: r.n, mark: r.mark, dryPicked: r.dryPicked, written: r.written })
    Object.assign(hb, { counts: 'ok', legacyKeys: r.legacy, count: r.n, mark: r.mark, dryPickedTotal: r.dryPicked, writtenTotal: r.written })
    statusDirty = true
    return true
  }
  heardCountsLoad()
  /**
   * 存计数（写到旁边再改名），以前的 dry / off 原样留着。文件这时读不出来、坏了：不写、回 false（调用方这一条就不往下走），下一条重读（还读不出来就不进数）。
   * 写盘本身失败只记 lastError、回 true（内存里的数照旧，下一次再存）
*/
  const saveHeardCount = () => {
    const r = heardCountsRead()
    if (!r.ok) { heardCount.loaded = false; status.heardBridge.counts = `bad:${r.why}`; statusDirty = true; return false }
    status.heardBridge.legacyKeys = r.legacy
    try {
      const { n, mark, dryPicked, written } = heardCount
      writeFileSync(`${HEARD_STATE}.tmp`, JSON.stringify({ n, mark, dryPicked, written, ...r.keep }))
      renameSync(`${HEARD_STATE}.tmp`, HEARD_STATE)
    } catch (err) { status.heardBridge.lastError = heardError('计数没存下：', err) }
    return true
  }
  let fishHeard = null // { hear, store, derive, settings }：第 20 条接上 dsh-fish 时一起拿；拿不到就不记 heard
  let heardChain = Promise.resolve()
  const loadHeard = async (load, store, derive, settings) => {
    const hear = await load('hear.js')
    const fns = [hear.pickHearSentence, store.rootDir, store.readEvents, store.appendEvent, derive.envelopeOf, derive.gateStageOf, derive.deriveSelf, settings.loadConfig]
    if (fns.some((f) => typeof f !== 'function')) throw new Error('dsh-fish 的 hear / store / derive / settings 接口对不上')
    fishHeard = { hear, store, derive, settings }
    status.heardBridge.state = 'on'
    // 开关现读一次，DSH 一起来 status 就是对的；之后每条主人的消息现读。不 await：「主人来过」不等这一步
    void heardGateSettled().then((g) => { if (fishHeard !== null) { heardSetMode(g); writeStatus() } }, () => {})
  }
  const loadSeen = async () => {
    const load = (f) => import(pathToFileURL(join(FISH_LIB, f)).href)
    const [wakewin, store, absence, derive, settings] = await Promise.all(['wakewin.js', 'store.js', 'absence.js', 'derive.js', 'settings.js'].map(load))
    const fns = [wakewin.enterWake, wakewin.leaveWake, store.readEvents, store.appendEvent, absence.lastSeenAt, derive.deriveSelf, settings.loadConfig]
    if (fns.some((f) => typeof f !== 'function')) throw new Error('dsh-fish 的 wakewin / store / absence / derive / settings 接口对不上')
    fishSeen = { store, absence, derive, settings }
    // 第 48 条：记主人原话（heard）要的几样。接不上只是不记 heard，「主人来过」照旧
    try { await loadHeard(load, store, derive, settings) } catch (err) {
      status.heardBridge.state = 'no-fish-lib'
      status.heardBridge.lastError = heardError('', err)
      warn(`第 48 条（${OWNER()}的原话记成 heard）没接上 dsh-fish：${err?.message ?? err}`)
    }
    // 她写话（growth_commit）时 capture.js 只看这个：开着就不记「主人来过」
    wakewin.enterWake()
    status.seen.hold = 'on'
    writeStatus()
    return () => {
      wakewin.leaveWake()
      fishSeen = null
      fishHeard = null
      status.heardBridge.state = 'off'
      status.seen.hold = 'off'
    }
  }
  /** 主人的话送到她那里了：记一条 seen:（和 dsh-fish 的 say.js 一样由 system 写），离上一条不到 30 分钟就不记*/
  const markSeen = (why, now = Date.now()) => {
    if (fishSeen === null) return
    const { store, absence, derive, settings } = fishSeen
    seenChain = seenChain.then(async () => {
      const { events } = await store.readEvents()
      if (now - absence.lastSeenAt(events) < SEEN_GAP_MS) return
      const { config } = await settings.loadConfig()
      const model = derive.deriveSelf(events, { growthDays: config.growthDays })
      await store.appendEvent(
        { type: 'meta', text: `seen:${new Date(now).toISOString()}` },
        { day: model.day, stage: model.stage, source: 'system' },
      )
      Object.assign(status.seen, { marked: status.seen.marked + 1, lastAt: new Date(now).toISOString(), lastWhy: why })
      writeStatus()
    }).catch(seenError)
  }
  const HEARD_RPC_RE = /^[0-9A-Za-z_.:-]{1,128}$/ // 和第 49 条认的编号一样
  const HEARD_EVENT_RE = /^ev_[0-9A-Z]{26}$/ // dsh-fish 事件的 id（schema.js validateEvent）
  /**
   * 第 48 条：证据账 op/heard-write：每次挑中记一行，dry 的 status 是 dry、written 的带 dsh-fish 那条事件的 id，
   * derivedFrom 连着 route 记的那一行 utterance；ref 里另有渠道和聊天编号（chat 照第 49 条换成加盐的假名，不写号码）。
   * dsh-fish 1.0.2 的 validateEvent 只留认得的字段，渠道和聊天编号放不进 heard 事件本身，靠这一行的 fishEventId 对上。记不上只计数（ledgerMissed）
*/
  const heardNote = (sw, x) => {
    const hb = status.heardBridge
    try {
      const r = sw.derived({
        action: 'heard-write', from: x.ledgerIn?.id ?? null,
        ref: { rpcId: HEARD_RPC_RE.test(x.requestId) ? x.requestId : null, fishEventId: HEARD_EVENT_RE.test(String(x.fishEventId ?? '')) ? x.fishEventId : null, channel: x.channel, chat: x.chat },
        data: { dry: x.dry },
      })
      if (r !== null && r !== undefined) hb.ledgerNoted += 1
      else hb.ledgerMissed += 1
    } catch {
      hb.ledgerMissed += 1
    }
  }
  /**
   * 第 48 条：主人的话（requestId 末尾 -a）送进她主会话以后，记一条 heard（和 dsh-fish 的 hearTurn 一样由 system 写，群里的带 scene: 'group'）。
   * 不抛、不等（route 不 await 它）：出什么事都只记在 status.heardBridge 里，消息照常送到。按到的先后一条一条记（heardChain）。
   * ledgerIn 是第 49 条在 route 里记的那一行（{ id, rpcId }，没有是 null）
*/
  const markHeard = ({ requestId, channel = 'qq', chat, label, text, quotes, sessionId, ledgerIn = null, own = undefined, at = undefined }) => {
    // 第 55 条：攒成一轮送的，每条给 own（它单独送时会有的记号），只认 own 是 a 的；没给 own 的照原来看 requestId
    if (own === undefined ? !String(requestId ?? '').endsWith('-a') : own !== 'a') return
    const hb = status.heardBridge
    heardChain = heardChain.then(async () => {
      if (fishHeard === null) { hb.notReady += 1; return }
      const sw = await heardGateSettled()
      heardSetMode(sw)
      if (sw.mode === 'off') { hb.skippedSwitchOff += 1; return }
      if (sw.mode === 'off-bad-file') { hb.skippedSwitchBad += 1; return }
      if (sw.mode !== 'write' && sw.mode !== 'dry') { hb.skippedNoLedger += 1; return }
      if (!heardCount.loaded && !heardCountsLoad()) { hb.skippedCounts += 1; return }
      const picked = heardBodyOf(label, text, quotes)
      if (picked.skip === 'teach') { hb.skippedTeach += 1; return }
      if (picked.skip === 'no-envelope') { hb.skippedNoEnvelope += 1; return }
      if (picked.skip === 'not-owner') { hb.skippedNotOwner += 1; return }
      // 进数的是主人的消息：有信封、信封上是主人的号、不是教学模式
      heardCount.n += 1
      // 计数文件这时读不出来、坏了：这一条不算（不挑、不写），等它好了从文件里的数接着数
      if (!saveHeardCount()) { heardCount.n -= 1; hb.skippedCounts += 1; return }
      hb.count = heardCount.n
      if (picked.skip === 'forward') { hb.skippedForward += 1; return }
      if (picked.quote === 'exact') hb.quoteExact += 1
      else if (picked.quote === 'guess') hb.quoteGuessed += 1
      const { hear, store, derive, settings } = fishHeard
      const root = store.rootDir()
      const loaded = await settings.loadConfig(root)
      if (loaded === null || typeof loaded !== 'object' || !Object.hasOwn(loaded, 'config')) throw new Error('dsh-fish 的 loadConfig 没回 { config }（升级改了形状？）')
      const config = loaded.config
      const every = Number(config?.memory?.hearEvery ?? hear.HEAR_EVERY ?? 3)
      hb.every = every
      if (!(every > 0)) { hb.skippedOff += 1; return }
      if (heardCount.n - heardCount.mark < every) { hb.skippedEvery += 1; return }
      const sentence = hear.pickHearSentence(picked.text)
      if (!sentence) {
        if (picked.quote === 'none') hb.skippedNoSentence += 1
        else hb.skippedQuote += 1
        return
      }
      // 信封上的 day / stage 照 dsh-fish capture.js：按时间算的天数，阶段压到上次派生看到的门上；进程里还没派生过就派生一次（不往 dsh-fish 里记）。
      // 形状对不上（升级改了名）就不记：stageGate 拿不到时阶段不压到门上，正是 issue #128 那个「曾到第 N 阶段」
      const read = await store.readEvents(root)
      if (!Array.isArray(read?.events)) throw new Error('dsh-fish 的 readEvents 没回 { events }（升级改了形状？）')
      const { events } = read
      let gate = derive.gateStageOf(root)
      if (gate === null || gate === undefined) {
        const sg = derive.deriveSelf(events, { growthDays: config?.growthDays })?.stageGate
        if (sg === null || typeof sg !== 'object') throw new Error('dsh-fish 的 deriveSelf 没有 stageGate 了（升级改了名？），阶段会记错，这条不记')
        const g = Number(sg.gateStage)
        gate = Number.isFinite(g) && g >= 1 ? g : null
      }
      const stamp = derive.envelopeOf(events, { growthDays: config?.growthDays, gateStage: gate, ...(at === undefined ? {} : { now: at }) })
      if (!Number.isInteger(stamp?.day) || !Number.isInteger(stamp?.stage)) throw new Error('dsh-fish 的 envelopeOf 没回 { day, stage }（升级改了形状？）')
      const scene = String(chat ?? '').startsWith('group:') ? 'group' : 'private'
      // 渠道和聊天编号（证据账那一行用）：号码换成加盐的假名；换不成就不记（dry 也一样不算挑中，dry 的数才和真写时对得上）
      const where = { channel: /^[a-z][a-z0-9-]{0,15}$/.test(String(channel)) ? String(channel) : null, chat: sw.core.pseudoChat(sw.key, String(channel), String(chat ?? '')) }
      if (where.channel === null || typeof where.chat !== 'string' || where.chat === '') { hb.skippedNoPseudo += 1; return }
      const dry = sw.mode === 'dry'
      let ev = null
      if (dry) {
        // 只看量：照常挑、照常往前数，不写（开关是 write、P1 的门不是真挡时也走这里，另数 skippedNoGate）
        hb.dryPicked += 1
        heardCount.dryPicked += 1
        if (sw.noGate === true) hb.skippedNoGate += 1
      } else {
        // 写之前再现读一次开关和 P1 的门：不再是 write 就这一条不写、不往前数
        const again = heardGate()
        if (again.mode !== 'write') { heardSetMode(again); if (again.noGate === true) hb.skippedNoGate += 1; else hb.skippedSwitchChanged += 1; return }
        // 第 72 条：没开着的时候说的，记发的那会儿。记成现在，「明天」就错了一天，也会当成主人刚来过
        ev = await store.appendEvent({ type: 'heard', ...(at === undefined ? {} : { ts: new Date(at).toISOString() }), text: sentence, scene, sessionId: String(sessionId ?? ''), who: { id: 'owner', name: '' } }, { day: stamp.day, stage: stamp.stage, source: 'system' }, root) // 第 66 条：dsh-fish 1.1.4 起私聊的 heard 要带 who
        hb.written += 1
        heardCount.written += 1
      }
      heardCount.mark = heardCount.n
      saveHeardCount()
      Object.assign(hb, { mark: heardCount.mark, dryPickedTotal: heardCount.dryPicked, writtenTotal: heardCount.written, lastAt: new Date().toISOString(), lastScene: scene, lastChars: sentence.length })
      heardNote(sw, { requestId: String(requestId), ledgerIn, fishEventId: ev?.id ?? null, channel: where.channel, chat: where.chat, dry })
    }).catch((err) => {
      hb.failed += 1
      hb.lastError = heardError('', err)
      warn(`${OWNER()}的原话没记成 heard（消息照常送到了）：${err?.message ?? err}`)
    }).finally(() => {
      statusDirty = true
      writeStatus()
    })
  }
