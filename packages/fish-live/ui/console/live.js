import { h, fill, icon, get, urlOf, toast, clock, hm, day, span, secs, num, big, rate, money, middle, useOf, costOf } from './lib.js'
import { CARDS, AUDIENCE, laneOf, gameOnly, hidden, usage, gist, brief } from './cards.js'

const VIEWS = { audience: '观众视角', backstage: '后台视角', rounds: '决策轨迹' }
const KEEP = 1600 // 页面上最多放这么多条，再多就把最早的收起来
const LINK = { talk: '说话的她收到的、说出去的', game: '动手的她收到的、做的' }

export function livePage(app, params) {
  let shows = []
  let showsAt = 0
  let listing = false
  let filter = 'all'
  let chosen = params.show // 没选就是正在播的（没在播就是最近一场）
  let id // 现在页面上是哪一场
  let entries = [] // 连着的一段，每条带编号 i
  let total = 0
  let title = ''
  let past // 看以前的场次时的统计
  let view = 'backstage'
  let joined = false // 两列合成一列
  let ready = false // 这一场的第一页读到了没有
  let loading = 0 // 第几次换场，旧的回来就不要了
  let sounds = new Set()
  let soundsAt = 0
  let state

  const isLive = () => state?.show?.id === id && id !== undefined
  const atEnd = () => entries.length === 0 || entries.at(-1).i === total - 1

  // ---- 重听 ----
  const audio = new Audio()
  let playing
  let warned = false
  const onward = h('input', { type: 'checkbox' })
  function mark() {
    for (const b of el.querySelectorAll('button.play')) b.textContent = b.dataset.n === playing ? '■ 停' : '▶ 重听'
  }
  function play(n) {
    if (playing === n) { audio.pause(); playing = undefined; return mark() }
    if (['live', 'muted'].includes(state?.phase) && !warned) {
      warned = true
      return toast('正在直播。在开播的这台电脑上重听，OBS 可能会收进去。真要听就再点一次。', true)
    }
    playing = n
    audio.src = urlOf('sound', { show: id, n })
    audio.play().catch(error => {
      if (error.name === 'AbortError' || playing !== n) return // 自己停的、换了一句
      toast('这句放不出来。', true)
      playing = undefined
      mark()
    })
    mark()
  }
  audio.onended = () => {
    const says = entries.filter(e => e.type === 'say' && sounds.has(e.n))
    const next = onward.checked ? says[says.findIndex(e => e.n === playing) + 1] : undefined
    playing = undefined
    if (!next) return mark()
    play(next.n)
    el.querySelector(`[data-n="${next.n}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  const ui = { play: e => e.n !== undefined && h('button.link.play', { type: 'button', 'data-n': e.n, hidden: !sounds.has(e.n), onclick: () => play(e.n) }, playing === e.n ? '■ 停' : '▶ 重听') }
  async function loadSounds() {
    soundsAt = Date.now()
    const mine = id
    const list = await get('sounds', { show: mine }).catch(() => [])
    if (mine !== id) return
    sounds = new Set(list)
    for (const b of el.querySelectorAll('button.play')) b.hidden = !sounds.has(b.dataset.n)
  }

  // ---- 顶上的数 ----
  const pills = h('div.pills')
  const pill = (name, value, tip) => h('span.pill', { title: tip }, h('small', {}, name), value)
  function drawPills() {
    const s = isLive() ? state.show.stats : past?.stats
    if (!s) return fill(pills)
    const u = useOf(s.use)
    const cost = costOf(u, state?.price)
    const talk = s.use.talk
    fill(pills, [
      h('span.cap', {}, '这一场'),
      pill('时长', span((isLive() ? Date.now() + app.offset : Date.parse(s.end)) - Date.parse(s.start))),
      pill('发言', num(s.said)), pill('弹幕', num(s.events.chat - s.fakeChat), s.fakeChat ? `另有 ${s.fakeChat} 条是模拟的` : undefined),
      pill('礼物', money(s.yuan), '付费礼物、醒目留言和上舰'), pill('进场', num(s.enters)), pill('点赞', num(s.likes)),
      h('span.cap', {}, '模型'),
      pill('tokens', big(u.in + u.out), '只算直播那几轮，你和她私聊的不算'), pill('缓存', rate(u.cached, u.in)),
      talk?.window && pill('上下文', rate(talk.peak, talk.window), '说话那条会话最多用到多少'),
      cost !== undefined && pill('花费', money(cost)),
      s.fails + s.lost > 0 && pill('没成', num(s.fails + s.lost), `没答完 ${s.fails} 轮，没念成 ${s.lost} 句`),
    ])
  }

  // ---- 场次列表 ----
  const search = h('input', { type: 'search', placeholder: '搜场次标题', 'aria-label': '搜场次标题', oninput: drawShows })
  const kinds = h('div.seg.small', {}, [['all', '全部'], ['real', '正式'], ['rehearsal', '彩排']].map(([k, text]) => h('button', { type: 'button', 'aria-pressed': String(k === filter), onclick(e) {
    filter = k
    for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget))
    drawShows()
  } }, text)))
  const showList = h('div.shows')
  const startButton = h('button.primary', { type: 'button', onclick: () => dialog.open() }, '开播')
  const wrapButton = h('button', { type: 'button', title: '让她道个别，说完自己收播', onclick: () => app.act('wrap', { on: !state.wrapping }) }, '准备下播')
  const shutList = h('div.actions', { hidden: true })
  let shutKey
  function drawShut(list) {
    const key = JSON.stringify(list)
    if (key === shutKey) return
    shutKey = key
    shutList.hidden = !list.length
    fill(shutList, h('small', {}, '她屏蔽了：'), list.map(p => h('button', { type: 'button', title: (p.reason ? '她说：' + p.reason + '。' : '') + '点一下解除', onclick: () => app.act('unblock', { user: p.user }) }, p.user + (p.silenced ? '（B 站已禁言）' : '') + ' ✕')))
  }
  const stopButton = h('button', { type: 'button', onclick: () => stopTwice() }, '下播')
  let armed
  function stopTwice() {
    if (!armed) {
      stopButton.textContent = '真的下播？'
      stopButton.classList.add('danger')
      armed = setTimeout(disarm, 4000)
      return
    }
    disarm()
    app.act('stop')
  }
  function disarm() { clearTimeout(armed); armed = undefined; stopButton.textContent = '下播'; stopButton.classList.remove('danger') }

  function drawShows() {
    const q = search.value.trim().toLowerCase()
    const list = shows.filter(s => (filter === 'all' || (filter === 'rehearsal') === s.rehearsal) && (!q || s.title.toLowerCase().includes(q)))
    showList.replaceChildren(...list.map(s => h('button.show', { type: 'button', 'aria-current': s.id === id ? 'true' : undefined, onclick: () => choose(s.live ? undefined : s.id) },
      h('strong', {}, s.title), h('span.tags', {}, s.live && h('span.chip.bad', {}, '在播'), s.rehearsal && h('span.chip', {}, '彩排')),
      h('small', {}, `${day(s.start)} ${hm(s.start)} – ${s.live ? '现在' : hm(s.end)}`),
      h('small', {}, `${s.live ? '' : '用时 ' + span(Date.parse(s.end) - Date.parse(s.start)) + ' · '}她说了 ${num(s.said)} 句`))),
    ...list.length ? [] : [h('p.empty', {}, shows.length ? '没有对得上的场次' : '还没播过。点「开播」试一场。')])
  }
  async function loadShows() {
    if (listing) return
    listing = true
    try { shows = await get('shows'); showsAt = Date.now() } catch (err) { toast(err.message, true); showsAt = Date.now() } finally { listing = false }
    drawShows()
    settle()
  }
  function choose(next, time) {
    chosen = next
    settle(time)
  }
  /** 该看哪一场就换到哪一场 */
  function settle(time) {
    const want = chosen ?? state?.show?.id ?? shows[0]?.id
    if (want === id && time === undefined) return
    if (want === undefined) return
    id = want
    past = undefined
    sounds = new Set()
    if (playing) { audio.pause(); playing = undefined }
    clearSearch()
    drawShows()
    load(time === undefined ? {} : { time })
    loadSounds()
  }

  // ---- 场记 ----
  async function load(where = {}) {
    const mine = ++loading
    ready = false
    try {
      const [page, review] = await Promise.all([get('feed', { show: id, ...where }), isLive() ? undefined : past ?? get('review', { show: id })])
      if (mine !== loading) return
      ready = true
      past = review
      entries = page.entries
      total = page.total
      title = review?.title ?? ''
      draw()
      drawPills()
      drawBanner()
      const to = where.around ?? page.around
      if (to === undefined) bottom(); else reveal(to)
    } catch (err) { if (mine === loading) { entries = []; total = 0; draw(); toast(err.message, true) } }
  }
  let fetching = false
  async function more() {
    if (fetching || !ready || !isLive() || !atEnd() || state.show.total <= total) return
    fetching = true
    const mine = loading
    try {
      const page = await get('feed', { show: id, after: total })
      if (mine !== loading) return
      total = page.total
      append(page.entries)
    } catch { /* 下一秒再来 */ } finally { fetching = false }
  }
  async function older() {
    if (!entries.length || entries[0].i === 0) return
    const mine = loading
    const page = await get('feed', { show: id, before: entries[0].i }).catch(err => toast(err.message, true))
    if (!page || mine !== loading) return
    const anchors = columns().map(c => [c.dataset.lane, c.scrollHeight - c.scrollTop])
    entries = [...page.entries, ...entries]
    draw()
    for (const [lane, left] of anchors) { const c = body.querySelector(`.col[data-lane="${lane}"]`); if (c) c.scrollTop = c.scrollHeight - left }
  }
  async function later() {
    const mine = loading
    const page = await get('feed', { show: id, after: entries.at(-1).i + 1 }).catch(err => toast(err.message, true))
    if (!page || mine !== loading) return
    const tops = columns().map(c => [c.dataset.lane, c.scrollTop])
    total = page.total
    entries = [...entries, ...page.entries]
    draw()
    for (const [lane, top] of tops) { const c = body.querySelector(`.col[data-lane="${lane}"]`); if (c) c.scrollTop = top }
  }

  const body = h('div.stage')
  const columns = () => [...body.querySelectorAll('.col')]
  const near = c => c.scrollHeight - c.scrollTop - c.clientHeight < 80
  const bottom = () => { for (const c of columns()) c.scrollTop = c.scrollHeight }
  const twoLanes = () => view === 'backstage' && !joined && Boolean(entries.some(gameOnly) || (past ?? (isLive() ? state.show : undefined))?.stats.use.game)
  const folded = new Set() // 收起来的环节，两列一起收
  let shape = ''

  function visible(e) {
    if (!Object.hasOwn(CARDS, e.type)) return false
    return view === 'audience' ? AUDIENCE.has(e.type) && !(e.type === 'event' && (e.kind === 'mc' || e.shut)) : !hidden(e)
  }
  /** 按流程单的环节分段。没有流程单就是一整段 */
  function sections(list) {
    const out = []
    // 前面的还没加载时，从统计里看这一段算哪个环节
    const known = (past ?? (isLive() ? state.show : undefined))?.stats.segments.findLast(x => x.at <= list[0]?.at)
    for (const e of list) {
      if (e.type === 'segment' || !out.length) out.push({ key: e.type === 'segment' ? e.i : 'first', title: (e.type === 'segment' ? e.title : known?.title) ?? '这一场', from: e.at, list: [] })
      out.at(-1).list.push(e)
      out.at(-1).to = e.at
    }
    return out
  }
  function cardOf(e) {
    const card = CARDS[e.type](e, ui)
    card.dataset.i = e.i
    return card
  }
  function draw() {
    shape = view + twoLanes()
    joinBox.hidden = !joined && !twoLanes()
    if (view === 'rounds') return drawRounds()
    const head = entries[0]?.i > 0 && (() => h('button.more', { type: 'button', onclick: older }, '加载更早'))
    const foot = !atEnd() && (() => h('button.more', { type: 'button', onclick: later }, '加载更晚'))
    const parts = sections(entries.filter(visible))
    const lanes = twoLanes() ? ['talk', 'game'] : ['all']
    body.className = 'stage lanes' + lanes.length + ' ' + view
    fill(body, ...lanes.map(lane => {
      const col = h('div.col', { 'data-lane': lane, tabindex: '0', 'aria-label': LINK[lane] ?? '场记', onscroll: () => { jump.hidden = columns().every(near) && atEnd() } },
        lane !== 'all' && h('p.hint', {}, h('b', {}, LINK[lane]), ' 点一张卡，另一列跳到同一刻'),
        head && head(),
        ...parts.map(p => {
          const mine = p.list.filter(e => e.type !== 'segment' && (lane === 'all' || laneOf(e) === lane))
          const box = h('div.cards', {}, mine.map(cardOf))
          const s = h('section', { 'data-key': p.key, class: folded.has(String(p.key)) ? 'closed' : '' },
            view === 'backstage' && h('button.sechead', { type: 'button', 'aria-expanded': String(!folded.has(String(p.key))), onclick: () => fold(String(p.key)) }, h('strong', {}, p.title), h('span', {}, `${clock(p.from)} – ${clock(p.to)}`), h('span.grow'), h('span.count', {}, `${mine.length} 条`)),
            view === 'audience' && p.list[0].type === 'segment' && cardOf(p.list[0]), box)
          return s
        }),
        foot && foot(),
        !entries.some(visible) && h('p.empty', {}, id ? '这里还没有内容。' : '开播以后，她收到什么、怎么想、说了什么都会出现在这里。'))
      if (lane !== 'all') col.addEventListener('click', align)
      return col
    }))
    jump.hidden = columns().every(near) && atEnd()
  }
  function fold(key) {
    if (!folded.delete(key)) folded.add(key)
    for (const s of body.querySelectorAll('section')) {
      if (s.dataset.key !== key) continue
      s.classList.toggle('closed', folded.has(key))
      s.querySelector('.sechead').setAttribute('aria-expanded', String(!folded.has(key)))
    }
  }
  function append(list) {
    const follow = new Map(columns().map(c => [c.dataset.lane, near(c)]))
    entries = [...entries, ...list]
    const trim = entries.length > KEEP && [...follow.values()].every(Boolean)
    if (trim) entries = entries.slice(-KEEP / 2)
    // 换了环节、多出一列、太长了：整个重排。平常只往后加
    if (trim || view === 'rounds' || shape !== view + twoLanes() || list.some(e => e.type === 'segment') || !body.querySelector('section')) {
      const tops = new Map(columns().map(c => [c.dataset.lane, c.scrollTop]))
      const opened = new Set([...body.querySelectorAll('details[open][data-i]')].map(d => d.dataset.i))
      draw()
      for (const d of body.querySelectorAll('details[data-i]')) if (opened.has(d.dataset.i)) d.open = true
      for (const c of columns()) c.scrollTop = follow.get(c.dataset.lane) ?? true ? c.scrollHeight : tops.get(c.dataset.lane)
      return
    }
    for (const c of columns()) {
      const box = [...c.querySelectorAll('section .cards')].at(-1)
      const mine = list.filter(e => visible(e) && (c.dataset.lane === 'all' || laneOf(e) === c.dataset.lane))
      box.append(...mine.map(cardOf))
      const count = box.parentNode.querySelector('.count')
      if (count) count.textContent = box.childElementCount + ' 条'
      if (follow.get(c.dataset.lane)) c.scrollTop = c.scrollHeight
    }
    jump.hidden = columns().every(near)
  }
  function flash(card) {
    card.classList.add('flash')
    setTimeout(() => card.classList.remove('flash'), 1500)
  }
  /** 在一列里找离第 i 条最近的，滚过去 */
  function to(col, i, smooth) {
    let best
    for (const c of col.querySelectorAll('[data-i]')) if (c.offsetParent && (!best || Math.abs(c.dataset.i - i) < Math.abs(best.dataset.i - i))) best = c
    if (!best) return
    const top = best.getBoundingClientRect().top - col.getBoundingClientRect().top + col.scrollTop
    col.scrollTo({ top: top - col.clientHeight / 2 + best.offsetHeight / 2, behavior: smooth ? 'smooth' : 'auto' })
    flash(best)
  }
  function align(event) {
    const card = event.target.closest('[data-i]')
    if (!card || event.target.closest('button, summary, pre, a') || String(getSelection())) return
    const other = columns().find(c => c !== event.currentTarget)
    if (other) to(other, Number(card.dataset.i), true)
  }
  function reveal(i) {
    folded.clear()
    for (const s of body.querySelectorAll('section.closed')) s.classList.remove('closed')
    for (const c of columns()) to(c, i)
  }

  // ---- 决策轨迹：一次递话是一行 ----
  function rounds() {
    const out = []
    const now = {} // 每一面正在进行的那一轮
    const byTurn = new Map()
    for (const e of entries) {
      if (e.type === 'ask') {
        const r = { i: e.i, at: e.at, lane: e.lane, ask: e, steps: [], tools: [], says: [] }
        out.push(r)
        now[e.lane] = r
        if (e.turn !== undefined) byTurn.set(e.turn, r)
        continue
      }
      const r = byTurn.get(e.turn) ?? (e.lane ? now[e.lane] : undefined)
      if (!r) continue
      if (e.type === 'step') r.steps.push(e)
      else if (e.type === 'tool') r.tools.push(e)
      else if (e.type === 'say') r.says.push(e)
      else if (e.type === 'fail') r.fail = e
    }
    return out
  }
  const opened = new Set()
  function drawRounds() {
    const list = rounds()
    body.className = 'stage rounds'
    const row = r => {
      const use = r.steps.reduce((a, s) => ({ in: a.in + (s.in ?? 0), cached: a.cached + (s.cached ?? 0), out: a.out + (s.out ?? 0), ms: a.ms + (s.ms ?? 0) }), { in: 0, cached: 0, out: 0, ms: 0 })
      const why = brief(r.ask.text)
      const result = r.fail ? '没答完：' + r.fail.text : r.says.length ? r.says.map(s => s.text).join('') : r.tools.length ? r.tools.map(t => t.name).join('、') : r.steps.at(-1)?.text || '—'
      const d = h('details.round', { 'data-i': r.i, open: opened.has(r.i), class: r.fail ? 'bad' : '', ontoggle: () => { d.open ? opened.add(r.i) : opened.delete(r.i) } },
        h('summary', {}, h('time', {}, clock(r.at)), h('span.lane', { class: r.lane }, r.lane === 'game' ? '动手' : '说话'), h('span.why', {}, why), h('span.result', {}, result),
          h('span.n', {}, secs(use.ms)), h('span.n', {}, r.says.length ? secs(Date.parse(r.says[0].at) - Date.parse(r.at)) : '—'), h('span.n', {}, big(use.in + use.out)), h('span.n', {}, rate(use.cached, use.in)), h('span.n', {}, String(r.tools.length))),
        h('div.inside', {}, h('h4', {}, '递给她的'), h('pre', {}, r.ask.text),
          r.steps.length > 0 && h('h4', {}, `想了 ${r.steps.length} 步`), r.steps.map(s => h('div.sub', {}, h('div.head', {}, h('span', {}, secs(s.ms)), usage(s)), s.think && h('pre.think', {}, s.think), s.text && h('pre', {}, s.text))),
          r.tools.length > 0 && h('h4', {}, '调的工具'), r.tools.map(t => h('div.sub', {}, h('div.head', {}, h('code', {}, t.name), h('span', { class: t.ok ? '' : 'badtext' }, t.ok ? '成了' : '没成'), h('span', {}, secs(t.ms)), h('span', {}, gist(t))), h('pre', {}, t.args + '\n→ ' + t.text))),
          r.says.length > 0 && h('h4', {}, '念出来的'), r.says.map(s => h('div.sub', {}, s.text, ui.play(s)))))
      return d
    }
    fill(body, h('div.col', { 'data-lane': 'all', tabindex: '0', 'aria-label': '决策轨迹', onscroll: () => { jump.hidden = columns().every(near) && atEnd() } },
      h('div.roundhead', { 'aria-hidden': 'true' }, ['时间', '哪一面', '递给她的', '结果', '想了', '出声', 'token', '缓存', '工具'].map((x, i) => h('span', { class: i > 3 ? 'n' : '', title: x === '出声' ? '从递给她到念出第一句' : undefined }, x))),
      entries[0]?.i > 0 && h('button.more', { type: 'button', onclick: older }, '加载更早'), list.map(row),
      !atEnd() && h('button.more', { type: 'button', onclick: later }, '加载更晚'),
      !list.length && h('p.empty', {}, entries.length ? '这一段没有决策记录。这个版本以前的场次没有记。' : '还没有。')))
    jump.hidden = columns().every(near) && atEnd()
  }

  // ---- 搜内容 ----
  const query = h('input', { type: 'search', placeholder: '搜这一场：弹幕、发言、工具…（按 / 跳到这里）', 'aria-label': '搜这一场的内容' })
  const hits = h('div.hits', { hidden: true })
  let wait
  let finding = 0
  function clearSearch() { query.value = ''; hits.hidden = true; finding++ }
  query.oninput = () => {
    clearTimeout(wait)
    finding++
    if (!query.value.trim()) { hits.hidden = true; return }
    wait = setTimeout(async () => {
      const mine = ++finding
      const found = await get('find', { show: id, q: query.value }).catch(err => ({ total: 0, hits: [], error: err.message }))
      if (mine !== finding) return
      const WORD = { say: '她', event: '观众', step: '思考', tool: '工具', ask: '递给她', order: '派活', goal: '游戏', game: '游戏', tell: '你' }
      hits.hidden = false
      fill(hits, h('small', {}, found.error ?? (found.total ? `找到 ${found.total} 条${found.total > found.hits.length ? `，列出前 ${found.hits.length} 条` : ''}` : '没找到')),
        ...found.hits.map(x => h('button', { type: 'button', onclick() {
          hits.hidden = true
          // 这个视角里看不到的，换到后台视角
          if (view === 'audience' && !AUDIENCE.has(x.type)) setView('backstage')
          if (chosen === undefined && !atEnd()) chosen = id
          if (entries.some(e => e.i === x.i)) reveal(x.i); else load({ around: x.i })
        } }, h('time', {}, clock(x.at)), h('b', {}, WORD[x.type] ?? '场记'), h('span', {}, x.text))))
    }, 250)
  }
  query.onkeydown = e => { if (e.key === 'Escape') { clearSearch(); query.blur() } }

  // ---- 右边的头 ----
  const heading = h('h2')
  const viewSeg = h('div.seg', { role: 'group', 'aria-label': '视角' }, Object.entries(VIEWS).map(([k, text]) => h('button', { type: 'button', 'data-view': k, 'aria-pressed': String(k === view), onclick: () => setView(k) }, text)))
  function setView(k) {
    view = k
    for (const b of viewSeg.children) b.setAttribute('aria-pressed', String(b.dataset.view === k))
    draw()
    bottom()
  }
  const joinBox = h('label.check', { hidden: true }, h('input', { type: 'checkbox', onchange: e => { joined = e.target.checked; draw(); bottom() } }), '合成一列')
  const rename = h('button.link', { type: 'button', onclick() {
    const input = h('input', { value: title, maxLength: 40, 'aria-label': '这一场的名字' })
    let done = false
    const save = async ok => {
      if (done) return
      done = true
      if (ok && input.value.trim() !== title && await app.act('rename', { show: id, title: input.value })) {
        title = input.value.trim()
        if (past) past.title = title
        loadShows()
      }
      input.replaceWith(heading)
      drawHead()
    }
    input.onkeydown = e => { if (e.key === 'Enter') save(true); if (e.key === 'Escape') save(false) }
    input.onblur = () => save(true)
    heading.replaceWith(input)
    input.focus()
    input.select()
  } }, '改名')
  const back = h('button.primary', { type: 'button', title: '快捷键 F', onclick: () => toLive() }, '回到实时')
  const review = h('button', { type: 'button', onclick: () => app.go('review', { show: id }) }, '复盘')
  const jump = h('button.jump', { type: 'button', hidden: true, onclick() { if (atEnd()) { bottom(); jump.hidden = true } else load() } }, '到最新 ↓')
  function toLive() { chosen = undefined; if (state?.show?.id === id) load(); else settle() }
  function drawHead() {
    if (isLive()) title = state.show.title
    heading.textContent = !id ? '还没有场次' : isLive() ? title : '回看 · ' + title
    back.hidden = isLive() || !state?.show
    rename.hidden = review.hidden = !id
  }

  // ---- 环节 ----
  const banner = h('div.banner', { hidden: true })
  const flow = h('details.timeline', {})
  let bannerKey = ''
  function drawBanner() {
    const r = state?.rundown
    const on = isLive() && r?.at >= 0
    banner.hidden = !on
    if (!on) { bannerKey = ''; return }
    const now = r.running[r.at]
    const spent = Date.now() + app.offset - r.since
    const key = JSON.stringify([r.at, r.since, r.running])
    if (key !== bannerKey) {
      bannerKey = key
      const last = [...entries].reverse().find(e => e.type === 'segment')
      flow.replaceChildren(h('summary', {}, '所有环节'), h('ol', {}, r.running.map((s, i) => h('li', { class: i < r.at ? 'past' : i === r.at ? 'here' : '' }, h('span.grow', {}, s.title), h('small', {}, s.minutes ? s.minutes + ' 分钟' : '不限时'), i !== r.at && h('button.link', { type: 'button', onclick: () => app.act('segment', { to: i }) }, '切到这里')))))
      fill(banner, h('small', {}, '当前环节'), h('strong', {}, `${r.at + 1}. ${now.title}`), last?.by === 'her' && h('span.chip.warm', {}, '她自己换的'), h('span.why', { title: now.note }, now.note), h('span.grow'),
        h('span.spent'), h('span.bar', {}, h('i')), r.at < r.running.length - 1 && h('button', { type: 'button', onclick: () => app.act('segment', { to: 'next' }) }, '下一个'), flow)
    }
    const over = now.minutes && spent > now.minutes * 60_000
    banner.querySelector('.spent').textContent = span(spent) + (now.minutes ? ' / ' + span(now.minutes * 60_000) : '')
    banner.classList.toggle('over', Boolean(over))
    banner.querySelector('.bar').hidden = !now.minutes
    banner.querySelector('.bar i').style.width = Math.min(100, spent / (now.minutes * 600)) + '%'
  }

  // ---- 底下的操作 ----
  const MODES = {
    tell: ['跟她说', '她听到后自己决定怎么讲，比如：夸夸刚才那位观众'], speak: ['替她念', '一字不差地念出来，不经过她想'],
    order: ['派活', '让她在游戏里做，比如：砍几棵树，做一把木镐'], event: ['模拟弹幕', '假装观众发一条，不算进统计'],
  }
  let mode = 'tell'
  const kind = h('select', { 'aria-label': '类型', hidden: true }, [['chat', '弹幕'], ['sc', '醒目留言'], ['guard', '上舰'], ['gift', '礼物']].map(([value, text]) => h('option', { value }, text)))
  const user = h('input.name', { value: '观众甲', maxLength: 20, 'aria-label': '观众名字', hidden: true })
  const words = h('input.grow', { maxLength: 500, placeholder: MODES.tell[1], 'aria-label': '内容' })
  const send = h('button.primary', {}, '发送')
  const demo = h('label.check', { hidden: true }, h('input', { type: 'checkbox', onchange: e => app.act('demo', { on: e.target.checked }) }), '自动刷')
  const modes = h('div.seg', { role: 'group', 'aria-label': '发什么' }, Object.entries(MODES).map(([k, [text]]) => h('button', { type: 'button', 'data-mode': k, 'aria-pressed': String(k === mode), onclick: () => setMode(k) }, text)))
  function setMode(k) {
    mode = k
    for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.mode === k))
    words.placeholder = k === 'speak' && state?.home && !state.attached ? '这场由她自己开口：她认了，会用自己的话说' : MODES[k][1]
    kind.hidden = user.hidden = demo.hidden = k !== 'event'
    if (state) drawDock()
    words.focus()
  }
  const now = h('div.now')
  const which = h('select', { 'aria-label': '玩哪个游戏' })
  const playButton = h('button', { type: 'button', onclick: () => app.act('play', state.game.phase === 'off' ? { on: true, game: which.value } : { on: false }) })
  const dock = h('form.dock', { async onsubmit(e) {
    e.preventDefault()
    const text = words.value
    if (!text.trim() && !(mode === 'event' && ['guard', 'gift'].includes(kind.value))) return
    const done = await app.act(mode, mode === 'event' ? { kind: kind.value, user: user.value, text } : { text })
    if (done?.taken === false) return toast('这条没收：太短，或者碰到了敏感词。', true)
    if (done && words.value === text) words.value = ''
  } }, h('div.now', {}, now, h('span.grow'), which, playButton), h('div.row', {}, modes, kind, user, words, demo, send))
  function drawDock() {
    const g = state.game
    const on = state.phase === 'live'
    dock.hidden = state.phase === 'off' || !isLive()
    send.disabled = words.disabled = !on || mode === 'order' && g.phase !== 'playing'
    demo.querySelector('input').checked = state.demo
    const game = { off: '没在玩', connecting: '正在连游戏…', held: '停着，等你点「恢复说话」', playing: g.world ? `在「${g.world}」里，${g.busy ? '正在想' : g.goals ? '手上有活' : '手上没活'}${g.queued.length ? `，排着 ${g.queued.length} 件` : ''}` : '角色还没进世界' }[g.phase]
    if (which.options.length !== state.games.length) {
      fill(which, state.games.map(x => h('option', { value: x.id }, x.name)))
      which.value = g.kind
    }
    which.hidden = g.phase !== 'off'
    playButton.textContent = g.phase === 'off' ? '让她玩' : '别玩了'
    playButton.disabled = g.phase === 'off' && !on
    fill(now, h('span.dot' + (state.thinking ? '.busy' : '.ok'), {}, state.thinking ? '她正在想' : state.backlog ? `她正在念，还有 ${state.backlog} 句` : '她在等弹幕'), h('span', {}, `攒着 ${state.pending} 条弹幕`), state.tts?.firstMs !== undefined && h('span', { title: '最近一句从送去合成到出声' }, '首音 ' + secs(state.tts.firstMs)),
      h('span.dot' + (g.phase === 'playing' && g.world ? '.ok' : ''), { title: g.queued.length ? '排着：' + g.queued.join('；') : undefined }, `${g.name}：${game}`),
      g.doing && h('span.doing', { title: g.doing }, '刚才：' + g.doing))
  }

  const dialog = startDialog(app, () => { chosen = undefined; showsAt = 0 })
  const el = h('div.console', {},
    h('aside', {}, h('div.actions', {}, startButton, wrapButton, stopButton), shutList, search, kinds, showList),
    h('div.main', {}, pills, banner,
      h('div.panel', {}, h('div.bar1', {}, heading, rename, h('span.grow'), joinBox, viewSeg, review, back),
        h('div.bar2', {}, icon('search'), query, h('label.check', {}, onward, '重听时连着放'), hits), body, jump), dock),
    dialog.el)

  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, dialog')) return
    if (e.key === '/') { e.preventDefault(); query.focus() }
    if (e.key === 'f' && !back.hidden) toLive()
  }
  addEventListener('keydown', keys)
  const outside = e => { if (!e.target.closest('.bar2')) hits.hidden = true; if (!e.target.closest('.timeline')) flow.open = false }
  addEventListener('click', outside)

  return {
    el,
    params(p) { if (p.show) choose(p.show, p.time) },
    update(s) {
      const before = state?.show?.id
      state = s
      startButton.disabled = s.phase !== 'off'
      drawShut(s.phase === 'off' ? [] : s.shut)
      wrapButton.disabled = s.phase !== 'live'
      wrapButton.textContent = s.wrapping ? '先不下播' : '准备下播'
      wrapButton.classList.toggle('on', s.wrapping)
      stopButton.disabled = s.phase === 'off'
      if (s.phase === 'off' && armed) disarm()
      if (before !== s.show?.id) {
        showsAt = 0
        // 播完了就停在这一场，数从统计里来
        if (before && before === id && !s.show) { past = undefined; load() }
      }
      if (Date.now() - showsAt > 15_000) loadShows()
      settle(params.show && params.show === chosen ? params.time : undefined)
      params = {}
      more()
      if (isLive() && Date.now() - soundsAt > 4000) loadSounds()
      drawHead(); drawPills(); drawBanner(); drawDock()
      dialog.update(s)
    },
    close() { removeEventListener('keydown', keys); removeEventListener('click', outside); audio.pause() },
  }
}

/** 开播前看一眼：该连的连上没有，这场叫什么、讲什么 */
function startDialog(app, started) {
  const name = h('input', { maxLength: 40, placeholder: '不写就用要讲的第一句' })
  const handoff = h('textarea', { maxLength: 6000, rows: 6 })
  const help = h('small')
  // 两种播法：在大会话里，或者另开一条、带上她自己写的开播单
  const where = h('select', { onchange: () => paint() }, h('option', { value: 'home' }, '在她平时那条会话里播'), h('option', { value: 'apart' }, '另开一条会话播，带上开播单'))
  const whereBox = h('label', {}, '在哪播', where)
  const sheet = h('textarea', { maxLength: 8000, rows: 10, placeholder: '空着的话，点「开播」时她会现写，要等一会儿', oninput: () => { touched = true; paint() } })
  const edited = () => sheet.value.trim() !== '' && sheet.value.trim() !== last.sheet.text.trim()
  const draft = h('button', { type: 'button', async onclick() {
    // 改过的先别丢：她落笔写成了才换上新的
    const done = await app.act('draft', { handoff: handoff.value, ...edited() && { sheet: sheet.value } })
    if (done) { touched = false; sheet.value = done.sheet.text; paint() }
  } }, '让她现在写')
  const sheetNote = h('small')
  const sheetBox = h('label', {}, '开播单（她自己写的。你可以改，改完由她落笔）', sheet, h('div.row', {}, draft, sheetNote))
  const planned = h('input', { type: 'checkbox', checked: true })
  const plannedBox = h('label.check', {}, planned, h('span'))
  const confirm = h('input', { type: 'checkbox' })
  const confirmBox = h('label.check', {}, confirm, '我看过了，都可以公开讲')
  const checks = h('ul.checks')
  const go = h('button.primary', {}, '开播')
  let filled = false
  let touched = false // 主人改过开播单，别拿她写的盖掉
  let last
  const el = h('dialog', {}, h('form', { method: 'dialog', async onsubmit(e) {
    e.preventDefault()
    go.disabled = true
    if (await app.act('start', { title: name.value, handoff: handoff.value, confirm: confirm.checked, rundown: planned.checked, ...last?.home && { apart: where.value === 'apart', sheet: where.value === 'apart' ? sheet.value : '' } })) { el.close(); name.value = ''; sheet.value = ''; touched = false; started() }
    else go.disabled = false
  } }, h('h2', {}, '开播'), checks, whereBox, h('label', {}, '这场叫什么', name), h('label', {}, '这场要讲什么', handoff), help, sheetBox, plannedBox, confirmBox,
  h('div.row', {}, h('span.grow'), h('button', { type: 'button', onclick: () => el.close() }, '取消'), go)))
  function paint() {
    const apart = last.home && where.value === 'apart'
    confirmBox.hidden = last.home
    whereBox.hidden = !last.home || !last.sealable
    sheetBox.hidden = !apart
    help.textContent = !last.home ? '她在直播里只知道这里写的事。私事别写。'
      : apart ? '可以不写。写了会一起放进开播单里。' : '可以不写。在你平时和她说话的那条会话里播，她记得里面的事。'
    const { writing, error } = last.sheet
    const changed = apart && edited()
    draft.disabled = writing || last.phase !== 'off'
    draft.textContent = changed ? '让她看改动' : '让她现在写'
    sheet.readOnly = writing
    go.disabled = last.phase !== 'off' || changed || apart && writing
    sheetNote.textContent = writing ? '她在写，一般要一两分钟…' : error ?? (changed ? '你改过了。她看过改动、自己落笔以后才能开播。' : '观众都听得到，私事别留在里面。')
  }
  return {
    el,
    open() { el.showModal(); name.focus() },
    update(s) {
      last = s
      if (!filled) { handoff.value = s.handoff; where.value = s.attached ? 'home' : 'apart'; filled = true }
      if (!touched && document.activeElement !== sheet) sheet.value = s.sheet.text
      paint()
      const n = s.rundown.list.length
      plannedBox.hidden = !n
      plannedBox.lastChild.textContent = `按流程单走，一共 ${n} 个环节`
      const off = s.services?.items.filter(i => i.status !== 'up') ?? []
      checks.replaceChildren(...[
        [s.stage, s.stage ? '舞台页已连上' : '舞台页没连上，先在 OBS 里打开它'],
        [s.engine !== 'beep', s.engine === 'beep' ? '声音是嘟嘟声，这场算彩排' : '用真的语音，开播时会先试一下'],
        [s.relay.room || s.bili.status === 'on', s.relay.room || s.bili.status === 'on' ? '已连上直播间' : '还没连直播间，收不到真弹幕'],
        ...off.length ? [[false, '还没开：' + off.map(i => i.name).join('、')]] : [],
      ].map(([ok, text]) => h('li', { class: ok ? 'ok' : 'warn' }, text)))
    },
  }
}
