import { h, get, post, toast, clock, hm, day, span, secs, num, big, rate, money, middle, useOf, costOf, statusOf, good } from './lib.js'
import { bars } from './chart.js'

const page = (title, note, ...kids) => h('div.sheet', {}, h('header', {}, h('h1', {}, title), h('p', {}, note)), ...kids)
const table = (heads, rows, empty) => rows.length ? h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, heads.map(x => h('th', { class: x.startsWith('#') ? 'n' : '' }, x.replace('#', ''))))), h('tbody', {}, rows.map(r => h('tr', {}, r.map((c, i) => h('td', { class: heads[i].startsWith('#') ? 'n' : '' }, c))))))) : h('p.empty', {}, empty)
const box = (title, ...kids) => h('section.box', {}, h('h2', {}, title), ...kids)

export function rundownPage(app) {
  let list
  const rows = h('ol.plan')
  const total = h('span')
  const save = h('button.primary', { type: 'button', disabled: true, async onclick() {
    if (await app.act('rundown', { list })) { save.disabled = true; toast('存好了' + (app.state.phase === 'off' ? '，下次开播就用它。' : '。这一场还按原来的走，下一场才换。')) }
  } }, '保存')
  const changed = () => { save.disabled = false; sum() }
  const sum = () => { total.textContent = list.length ? `${list.length} 个环节，一共大约 ${list.reduce((n, s) => n + (Number(s.minutes) || 0), 0)} 分钟` : '' }
  function draw() {
    rows.replaceChildren(...list.map((s, i) => {
      const move = by => { list.splice(i + by, 0, ...list.splice(i, 1)); changed(); draw() }
      return h('li', {}, h('div.fields', {},
        h('input', { value: s.title, maxLength: 40, placeholder: '叫什么，比如：开场', 'aria-label': `第 ${i + 1} 个环节的名字`, oninput: e => { s.title = e.target.value; changed() } }),
        h('label', {}, h('input.minutes', { type: 'number', min: 0, max: 600, value: s.minutes || '', placeholder: '不限', 'aria-label': `第 ${i + 1} 个环节几分钟`, oninput: e => { s.minutes = e.target.value; changed() } }), '分钟'),
        h('button', { type: 'button', disabled: i === 0, 'aria-label': '往上挪', onclick: () => move(-1) }, '↑'), h('button', { type: 'button', disabled: i === list.length - 1, 'aria-label': '往下挪', onclick: () => move(1) }, '↓'),
        h('button', { type: 'button', onclick: () => { list.splice(i, 1); changed(); draw() } }, '删掉')),
      h('textarea', { value: s.note, maxLength: 300, rows: 2, placeholder: '要讲什么、做什么（可以不写）', 'aria-label': `第 ${i + 1} 个环节讲什么`, oninput: e => { s.note = e.target.value; changed() } }))
    }))
    if (!list.length) rows.replaceChildren(h('p.empty', {}, '还没有环节。不写也能播，她自己找话说。'))
    sum()
  }
  const el = page('流程单', '这场分几段、每段讲什么。开播时从第一段开始，她讲够了会自己进下一段，到点会提醒她收尾，你也能在控制台上随时切。', rows,
    h('div.row', {}, h('button', { type: 'button', onclick: () => { list.push({ title: '', note: '', minutes: 0 }); changed(); draw(); rows.lastChild.querySelector('input').focus() } }, '加一个环节'), total, h('span.grow'), save))
  return { el, update(s) { if (!list) { list = structuredClone(s.rundown.list); draw() } } }
}

export function reviewPage(app, params) {
  const pick = h('select', { 'aria-label': '哪一场', onchange: () => load(pick.value) })
  const main = h('div')
  const el = page('场次复盘', '一场播完回头看：节奏、开口快慢、游戏里做成了什么、花了多少。', h('div.row', {}, pick, h('button', { type: 'button', onclick: () => app.go('live', { show: pick.value }) }, '看场记')), main)
  let shows = []
  get('shows').then(list => {
    shows = list
    if (!list.length) return main.replaceChildren(h('p.empty', {}, '还没播过。'))
    pick.replaceChildren(...list.map(s => h('option', { value: s.id }, `${day(s.start)} ${hm(s.start)}　${s.title}${s.live ? '（在播）' : s.rehearsal ? '（彩排）' : ''}`)))
    load(params.show ?? list[0].id)
  }, err => toast(err.message, true))
  let turn = 0
  async function load(id) {
    pick.value = id
    const mine = ++turn
    try { const r = await get('review', { show: id }); if (mine === turn) draw(r) } catch (err) { toast(err.message, true) }
  }
  const jump = (id, at) => h('button.link', { type: 'button', onclick: () => app.go('live', { show: id, time: at }) }, clock(at))

  function draw({ id, live, stats: s, previous }) {
    const p = previous?.stats
    const long = x => Date.parse(x.end) - Date.parse(x.start)
    const goals = x => x.goals.filter(g => g.status !== 'cancelled')
    const done = x => goals(x).filter(g => good(g.status)).length
    const u = useOf(s.use)
    const v = p && useOf(p.use)
    const cost = costOf(u, app.state?.price)
    // 比上一场多了少了多少。less：少了才好
    const tile = (name, value, now, before, less) => {
      const diff = before && !live ? Math.round((now - before) / before * 100) : undefined
      return h('div.tile', {}, h('small', {}, name), h('strong', {}, value), diff !== undefined && Number.isFinite(diff) && diff !== 0 && h('span.diff', { class: less === undefined ? '' : (diff < 0) === less ? 'up' : 'down', title: '和上一场「' + previous.title + '」比' }, (diff > 0 ? '+' : '') + diff + '%'))
    }
    const [reply, slow, first] = [middle(s.reply), middle(s.reply, 0.9), middle(s.first)]
    const chat = s.events.chat + s.events.sc + s.events.guard + s.events.gift - s.fake
    const chatOf = x => x.events.chat + x.events.sc + x.events.guard + x.events.gift - x.fake
    const finds = [
      s.silences[0]?.ms >= 60_000 && ['最长的一次冷场有 ' + span(s.silences[0].ms) + '，从', jump(id, s.silences[0].at), '开始'],
      slow > 20_000 && [`有一成的回复要等 ${secs(slow)} 以上才出声`],
      s.lost > 0 && [`${s.lost} 句没念成`], s.fails > 0 && [`${s.fails} 轮没答完`], s.blocked > 0 && [`${s.blocked} 句碰到敏感词没念`],
      goals(s).length >= 5 && done(s) / goals(s).length < 0.5 && [`游戏里的事做成的不到一半（${done(s)} / ${goals(s).length}）`],
      u.in > 0 && u.cached / u.in < 0.5 && [`缓存只命中 ${rate(u.cached, u.in)}，比较费钱`],
      s.use.talk?.window && s.use.talk.peak / s.use.talk.window > 0.8 && [`说话那条会话用到了上下文的 ${rate(s.use.talk.peak, s.use.talk.window)}`],
      s.deaths > 0 && [`死了 ${s.deaths} 次`],
    ].filter(Boolean)

    const minutes = Math.floor(long(s) / 60_000) + 1
    const step = [1, 2, 5, 10, 30].find(n => minutes / n <= 90) ?? 60
    const points = i => Array.from({ length: Math.ceil(minutes / step) }, (_, k) => {
      let n = 0
      for (let m = k * step; m < (k + 1) * step; m++) n += s.minutes[m]?.[i] ?? 0
      const at = new Date(Date.parse(s.start) + k * step * 60_000).toISOString()
      return { label: hm(at), head: hm(at) + (step > 1 ? ` 起 ${step} 分钟` : ''), values: [n], onclick: () => app.go('live', { show: id, time: at }) }
    })
    const people = Object.entries(s.people).sort(([, a], [, b]) => b.chat - a.chat || b.yuan - a.yuan)
    main.replaceChildren(
      h('div.tiles', {},
        tile('时长', span(long(s)), long(s), p && long(p)), tile('她说了几句', num(s.said), s.said, p?.said), tile('观众发言', num(chat), chat, p && chatOf(p)), tile('来说话的人', num(people.length), people.length, p && Object.keys(p.people).length),
        tile('礼物', money(s.yuan), s.yuan, p?.yuan), tile('开口要等（中位）', secs(reply), reply, p && middle(p.reply), true), tile('首音（中位）', secs(first), first, p && middle(p.first), true),
        tile('游戏里做成', goals(s).length ? `${done(s)} / ${goals(s).length}` : '—', done(s), p && done(p)), tile('tokens', big(u.in + u.out), u.in + u.out, v && v.in + v.out), tile('缓存', rate(u.cached, u.in)), cost !== undefined && tile('花费', money(cost))),
      h('div.finds', { class: finds.length ? '' : 'fine' }, h('b', {}, finds.length ? '要看一眼的' : '没发现明显的问题'), finds.map(f => h('span', {}, f))),
      box('节奏', h('p.hint', {}, '点一根柱子，跳到那时候的场记。'), bars({ title: step > 1 ? `每 ${step} 分钟她说了几句` : '每分钟她说了几句', points: points(0), series: [{ name: '句', tone: 't1' }] }), bars({ title: '同一段时间观众发了几条', points: points(1), series: [{ name: '条', tone: 't2' }] })),
      h('div.two', {},
        box('游戏里做的事', table(['时间', '结果', '说明'], s.goals.slice().reverse().map(g => [jump(id, g.at), h('span', { class: good(g.status) ? 'oktext' : g.status === 'cancelled' ? '' : 'badtext' }, statusOf(g.status)), g.text]), '这场没有游戏记录。')),
        box('用了哪些工具', table(['工具', '#几次', '#没成', '#平均', '#最久'], Object.entries(s.tools).sort(([, a], [, b]) => b.n - a.n).map(([name, t]) => [h('code', {}, name), num(t.n), t.failed ? h('span.badtext', {}, num(t.failed)) : '0', secs(t.ms / t.n), secs(t.max)]), '这场没有工具记录。')),
        box('环节', table(['环节', '进来', '怎么来的', '#用了', '#打算'], s.segments.map((x, i) => [x.title, jump(id, x.at), { start: '开播', her: '她自己换的', owner: '你切的' }[x.by], span(Date.parse(s.segments[i + 1]?.at ?? s.end) - Date.parse(x.at)), x.minutes ? x.minutes + ' 分钟' : '不限']), '这场没用流程单。')),
        box('观众', table(['名字', '#发言', '#礼物'], people.slice(0, 15).map(([name, x]) => [name, num(x.chat), x.yuan ? money(x.yuan) : '']), '这场没有真的观众发言。')),
        box('模型', table(['哪一面', '#次数', '#进去', '#命中缓存', '#出来', '#平均想', '#最大一次'], Object.entries(s.use).filter(([, x]) => x).map(([lane, x]) => [lane === 'game' ? '动手的' : '说话的', num(x.n), big(x.in), rate(x.cached, x.in), big(x.out), secs(x.ms / x.n), big(x.peak)]), '这场没有用量记录。')),
        box('冷场最久的几次', table(['从什么时候', '#多久'], s.silences.map(x => [jump(id, x.at), span(x.ms)]), '没有超过半分钟的冷场。'))))
  }
  return { el, params(p) { if (p.show) load(p.show) } }
}

export function viewersPage() {
  let people = []
  const main = h('div')
  const search = h('input', { type: 'search', placeholder: '搜名字', 'aria-label': '搜名字', oninput: draw })
  const sort = h('select', { 'aria-label': '怎么排', onchange: draw }, [['chat', '说话最多'], ['shows', '来得最勤'], ['yuan', '礼物最多'], ['last', '最近来过']].map(([value, text]) => h('option', { value }, text)))
  function draw() {
    const q = search.value.trim().toLowerCase()
    const by = sort.value
    const list = people.filter(p => p.name.toLowerCase().includes(q)).sort((a, b) => by === 'last' ? (a.last < b.last ? 1 : -1) : b[by] - a[by])
    main.replaceChildren(table(['名字', '#来过几场', '#发言', '#礼物', '第一次', '最近一次'], list.map(p => [p.name, num(p.shows), num(p.chat), p.yuan ? money(p.yuan) : '', day(p.first), day(p.last)]), people.length ? '没有这个名字。' : '还没有真的观众说过话。'))
  }
  get('viewers').then(list => { people = list; draw() }, err => toast(err.message, true))
  return { el: page('观众', '在直播间说过话、送过礼物的人，各场合在一起。只按名字认，改了名字会算成两个人；没说话的不在里面。', h('div.row', {}, search, sort), main) }
}

export function usagePage(app) {
  const main = h('div')
  const fields = Object.fromEntries([['in', '没命中缓存的'], ['cached', '命中缓存的'], ['out', '出来的']].map(([k, text]) => [k, h('input', { type: 'number', min: 0, step: 'any', 'aria-label': text })]))
  const form = h('form.row', { async onsubmit(e) {
    e.preventDefault()
    if (await app.act('price', Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.value])))) { toast('存好了。'); draw() }
  } }, h('span', {}, '每百万 token 几元：'), h('label', {}, '没命中缓存', fields.in), h('label', {}, '命中缓存', fields.cached), h('label', {}, '出来', fields.out), h('button', {}, '保存'))
  let list = []
  let filled = false
  function draw() {
    const shows = list.filter(s => useOf(s.use).n)
    if (!shows.length) return main.replaceChildren(h('p.empty', {}, '还没有用量。这个版本以前的场次没有记。'))
    const price = app.state?.price
    main.replaceChildren(
      box('每场用了多少', bars({ title: 'tokens', format: big, height: 150, points: shows.slice(0, 40).reverse().map(s => { const u = useOf(s.use); return { label: day(s.start), head: `${day(s.start)} ${s.title}`, values: [u.cached, u.in - u.cached, u.out], onclick: () => app.go('review', { show: s.id }) } }), series: [{ name: '命中缓存', tone: 't1' }, { name: '没命中', tone: 't2' }, { name: '出来的', tone: 't3' }] })),
      box('明细', table(['时间', '场次', '#次数', '#进去', '#命中缓存', '#出来', '#花费'], shows.map(s => { const u = useOf(s.use); const c = costOf(u, price); return [`${day(s.start)} ${hm(s.start)}`, s.title, num(u.n), big(u.in), rate(u.cached, u.in), big(u.out), c === undefined ? '没填价格' : money(c)] }), '')))
  }
  get('usage').then(x => { list = x; draw() }, err => toast(err.message, true))
  return {
    el: page('用量', '只算直播那几轮。你和她私聊、压缩上下文、记忆这些不在里面，所以比账单少。', form, main),
    update(s) { if (filled) return; filled = true; for (const [k, f] of Object.entries(fields)) f.value = s.price?.[k] || ''; if (list.length) draw() },
  }
}
