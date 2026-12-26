import { h, fill, post, toast } from './lib.js'

// 在舞台画面上直接拖、拉角缩放。画面是真的舞台页（?preview=edit），框是盖在上面的。

const [W, H] = [1920, 1080]
const NAMES = { model: '她', chat: '弹幕', caption: '字幕', window: '游戏画面' }
const SCENES = { talk: ['聊天', '她占整个画面，弹幕在左边，字幕在下面。'], game: ['玩游戏', '左上留一块 16:9 给游戏，她和弹幕在右边，字幕在下面。'] }
const RESET = { x: 0, y: 0, size: 1 }
const CORNERS = [['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]]
const SNAP = 10 // 离得这么近就吸过去
const EDGE = 32
const KEEP = 60 // 至少留这么多在画面里，免得拖丢了找不回来
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const round = n => Math.round(n * 1000) / 1000

/** 返回 { el, update(state), close() } */
export function layoutBoard(app) {
  let layout
  let scene // 正在改的是哪套，不一定是 OBS 正在用的
  let picked = 'model'
  let gesture // 正在拖
  let sending = false
  const dirty = new Set() // 哪几套改了还没存
  let past = [] // 撤销用：{ scene, spots }
  let lastKey

  const frame = h('iframe', { tabIndex: -1, title: '舞台画面', 'aria-hidden': 'true', onload: () => { show(); if (stage()) frame.classList.add('ready') } })
  const guides = h('div.guides')
  const boxes = h('div.boxes')
  const board = h('div.board', {}, frame, boxes, guides)
  const stage = () => { try { return frame.contentWindow?.stage?.arrange && frame.contentWindow.stage } catch { /* 还没打开 */ } }
  const scaleOf = () => board.clientWidth / W || 1
  const fit = new ResizeObserver(() => { frame.style.transform = `scale(${scaleOf()})`; draw() })
  fit.observe(board)
  // 模型加载好、弹幕多了一条，框都会变
  const timer = setInterval(() => { if (!gesture) draw() }, 300)

  const spots = () => layout[scene]
  function show() {
    if (layout) stage()?.arrange({ ...layout, scene })
    draw()
  }

  // ---- 存 ----
  async function save() {
    // 拖得快时只送最新的一份
    dirty.add(scene)
    if (sending) return
    sending = true
    for (const at of dirty) { // 存着的时候又加进来的，也会轮到
      dirty.delete(at)
      try { await post('layout', { [at]: layout[at] }) } catch (err) { toast('没存上：' + err.message, true) }
    }
    sending = false
  }
  function remember(key) {
    // 连着按同一个键算一步
    if (key && key === lastKey?.key && Date.now() - lastKey.at < 1000) { lastKey.at = Date.now(); return }
    lastKey = key && { key, at: Date.now() }
    past = [...past, { scene, spots: structuredClone(spots()) }].slice(-50)
    undoButton.disabled = false
  }
  function undo() {
    const step = past.pop()
    if (!step) return
    lastKey = undefined
    undoButton.disabled = !past.length
    scene = step.scene
    layout[scene] = step.spots
    change()
  }
  function change() { show(); drawBar(); save() }

  // ---- 挪和缩放 ----
  const boxOf = part => stage()?.boxes()[part]
  /** 只看画面里的那一截 */
  function seen(b) {
    const [x, y] = [clamp(b.x, 0, W), clamp(b.y, 0, H)]
    return { x, y, w: clamp(b.x + b.w, 0, W) - x, h: clamp(b.y + b.h, 0, H) - y }
  }
  function put(part, spot) {
    spots()[part] = { x: round(clamp(spot.x, -100, 100)), y: round(clamp(spot.y, -100, 100)), size: round(clamp(spot.size, 0.2, 3)) }
    stage()?.arrange({ ...layout, scene })
  }
  /** 挪完要是快出画面了，拉回来。游戏画面整块都要在里面 */
  function rescue(part) {
    const b = boxOf(part)
    if (!b) return
    const [kx, ky] = part === 'window' ? [b.w, b.h] : [Math.min(KEEP, b.w), Math.min(KEEP, b.h)]
    const dx = clamp(b.x, kx - b.w, W - kx) - b.x
    const dy = clamp(b.y, ky - b.h, H - ky) - b.y
    if (dx || dy) { const s = spots()[part]; put(part, { ...s, x: s.x + dx / 19.2, y: s.y + dy / 10.8 }) }
  }
  /** 改大小，画面上 (px, py) 那一点不动 */
  function resize(part, size, px, py) {
    if (part === 'window') size = Math.min(size, W / 1440)
    const a = boxOf(part)
    if (!a) return
    const [fx, fy] = [(px - a.x) / (a.w || 1), (py - a.y) / (a.h || 1)]
    put(part, { ...spots()[part], size })
    const b = boxOf(part)
    const s = spots()[part]
    put(part, { ...s, x: s.x + (px - b.x - fx * b.w) / 19.2, y: s.y + (py - b.y - fy * b.h) / 10.8 })
    rescue(part)
  }
  function zoom(part, by) {
    const b = boxOf(part)
    if (!b) return
    const v = seen(b)
    remember('zoom' + part)
    resize(part, clamp(spots()[part].size * by, 0.2, 3), v.x + v.w / 2, v.y + v.h / 2)
    change()
  }

  /** 吸到画面边、留白、正中，玩游戏时还有游戏画面的边 */
  function snap(part, b) {
    const lines = { x: [0, EDGE, W / 2, W - EDGE, W], y: [0, EDGE, H / 2, H - EDGE, H] }
    const hole = part !== 'window' && scene === 'game' && boxOf('window')
    if (hole) { lines.x.push(hole.x, hole.x + hole.w, hole.x + hole.w + EDGE); lines.y.push(hole.y, hole.y + hole.h, hole.y + hole.h + EDGE) }
    const near = (from, long, at) => {
      let best
      for (const line of at) for (const edge of [from, from + long / 2, from + long]) {
        // 正中只跟正中对，不然到处都吸
        if ((line === W / 2 && at === lines.x || line === H / 2 && at === lines.y) !== (edge === from + long / 2)) continue
        if (Math.abs(line - edge) <= SNAP && (!best || Math.abs(line - edge) < Math.abs(best.by))) best = { by: line - edge, line }
      }
      return best
    }
    return { x: near(b.x, b.w, lines.x), y: near(b.y, b.h, lines.y) }
  }

  function down(event, part, corner) {
    if (event.button !== 0 || !stage()) return
    event.preventDefault()
    event.stopPropagation()
    pick(part)
    const box = boxOf(part)
    const target = event.currentTarget.closest('.part')
    target.focus({ preventScroll: true })
    target.setPointerCapture(event.pointerId)
    const v = seen(box)
    gesture = { part, corner, box, from: spots()[part], at: point(event), id: event.pointerId, moved: false }
    if (corner) {
      const [, cx, cy] = corner
      gesture.fixed = [v.x + v.w * (1 - cx), v.y + v.h * (1 - cy)]
      gesture.start = spots()[part]
    }
  }
  function point(event) {
    const r = board.getBoundingClientRect()
    return [(event.clientX - r.x) / scaleOf(), (event.clientY - r.y) / scaleOf()]
  }
  function move(event) {
    if (!gesture || event.pointerId !== gesture.id) return
    const { part, corner, from, at, box, fixed } = gesture
    const [x, y] = point(event)
    if (!gesture.moved) {
      if (Math.hypot(x - at[0], y - at[1]) * scaleOf() < 3) return // 只是点一下
      remember()
      gesture.moved = true
    }
    if (corner) {
      // 沿着对角线拉多远，就放大多少
      const [dx, dy] = [at[0] - fixed[0], at[1] - fixed[1]]
      const by = ((x - fixed[0]) * dx + (y - fixed[1]) * dy) / (dx * dx + dy * dy || 1)
      put(part, from)
      resize(part, clamp(from.size * by, 0.2, 3), ...fixed)
      guide()
    } else {
      const b = { ...box, x: box.x + x - at[0], y: box.y + y - at[1] }
      const near = event.altKey ? {} : snap(part, b)
      put(part, { ...from, x: from.x + (x - at[0] + (near.x?.by ?? 0)) / 19.2, y: from.y + (y - at[1] + (near.y?.by ?? 0)) / 10.8 })
      rescue(part)
      guide(near)
    }
    draw()
    drawBar()
    save()
  }
  function up(event) {
    if (!gesture || event.pointerId !== gesture.id) return
    gesture = undefined
    guide()
    draw()
  }
  function guide({ x, y } = {}) {
    fill(guides, x && h('i.v', { style: `left:${x.line / W * 100}%` }), y && h('i.h', { style: `top:${y.line / H * 100}%` }))
  }
  function keys(event, part) {
    const step = event.shiftKey ? 20 : 2
    const go = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
    if (go && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      remember('move' + part)
      const s = spots()[part]
      put(part, { ...s, x: s.x + go[0] / 19.2, y: s.y + go[1] / 10.8 })
      rescue(part)
      change()
    } else if ((event.key === '+' || event.key === '=' || event.key === '-') && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      zoom(part, event.key === '-' ? 1 / 1.05 : 1.05)
    }
  }
  const undoKey = event => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !event.target.closest?.('input, textarea')) { event.preventDefault(); undo() }
  }
  addEventListener('keydown', undoKey)

  // ---- 画 ----
  const made = {}
  function partOf(part) {
    return made[part] ??= h('div.part', {
      tabIndex: 0, role: 'group', 'data-part': part, 'aria-label': `${NAMES[part]}：拖动移动，方向键微调，加减号缩放`, onfocus: () => pick(part),
      onpointerdown: e => down(e, part), onpointermove: move, onpointerup: up, onpointercancel: up, onkeydown: e => keys(e, part),
    }, h('span.tag', {}, NAMES[part]), CORNERS.map(c => h('i.corner.' + c[0], { onpointerdown: e => down(e, part, c) })))
  }
  function draw() {
    const all = layout && stage()?.boxes()
    if (!all) return
    const list = Object.keys(all).map(part => ({ part, ...seen(all[part]) }))
    // 小的盖在大的上面，都点得到
    const order = [...list].sort((a, b) => b.w * b.h - a.w * a.h)
    for (const { part, x, y, w, h: tall } of list) {
      const el = partOf(part)
      el.style.cssText = `left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${tall / H * 100}%;z-index:${order.findIndex(o => o.part === part) + 1}`
      el.classList.toggle('picked', part === picked)
      if (!el.isConnected) boxes.append(el)
    }
    for (const [part, el] of Object.entries(made)) if (!all[part]) el.remove()
    drawNumbers(all)
  }
  function pick(part) {
    if (part === picked) return
    picked = part
    draw()
    drawBar()
  }

  const tabs = h('div.seg', { role: 'group', 'aria-label': '布局' }, Object.entries(SCENES).map(([k, [text]]) => h('button', { type: 'button', 'data-scene': k, onclick: () => turn(k) }, text)))
  const using = h('span.chip.good', {}, 'OBS 正在用这套')
  const use = h('button.primary', { type: 'button', onclick: () => app.act('layout', { scene }) }, 'OBS 换成这套')
  const about = h('span.grow.about')
  const sky = h('input', { type: 'checkbox', onchange: () => {
    layout.backdrop[scene] = sky.checked
    show()
    app.act('layout', { backdrop: { [scene]: sky.checked } })
  } })
  const undoButton = h('button', { type: 'button', disabled: true, title: 'Ctrl+Z', onclick: undo }, '撤销')
  const parts = h('div.seg', { role: 'group', 'aria-label': '选中哪一样' }, Object.entries(NAMES).map(([k, text]) => h('button', { type: 'button', 'data-part': k, onclick: () => pick(k) }, text)))
  const size = h('output.size')
  const smaller = h('button', { type: 'button', 'aria-label': '缩小', onclick: () => zoom(picked, 1 / 1.05) }, '−')
  const bigger = h('button', { type: 'button', 'aria-label': '放大', onclick: () => zoom(picked, 1.05) }, '＋')
  const home = h('button', { type: 'button', onclick: () => { remember(); spots()[picked] = { ...RESET }; change() } })
  const homeAll = h('button', { type: 'button', onclick: () => { remember(); for (const k of Object.keys(spots())) spots()[k] = { ...RESET }; change() } }, '全部放回原位')
  const numbers = h('p.numbers')

  function turn(k) {
    scene = k
    if (!Object.hasOwn(spots(), picked)) picked = 'model'
    show()
    drawBar()
  }
  function drawBar() {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.scene === scene))
    for (const b of parts.children) { b.setAttribute('aria-pressed', String(b.dataset.part === picked)); b.hidden = !Object.hasOwn(spots(), b.dataset.part) }
    using.hidden = layout.scene !== scene
    use.hidden = !using.hidden
    about.textContent = SCENES[scene][1]
    sky.checked = layout.backdrop[scene]
    size.textContent = Math.round(spots()[picked].size * 100) + '%'
    home.textContent = NAMES[picked] + '放回原位'
  }
  function drawNumbers({ window: hole }) {
    numbers.hidden = !hole
    if (hole) numbers.textContent = `OBS 里把游戏画面放在舞台页下面，右键「变换 → 编辑变换」填：位置 ${Math.round(hole.x)}、${Math.round(hole.y)}，大小 ${Math.round(hole.w)} × ${Math.round(hole.h)}。`
  }

  const el = h('section.box.layout', {},
    h('div.row', {}, tabs, using, use, about, h('label.check', {}, sky, '显示背景')),
    board, numbers,
    h('div.row', {}, parts, smaller, size, bigger, home, h('span.grow'), undoButton, homeAll),
    h('p.hint', {}, '拖动移动，拉四角缩放，方向键微调（按住 Shift 走大步）。靠近边和正中会吸住，按住 Alt 不吸。OBS 正在用的那套，改了马上生效，自动存好。'))

  return {
    el,
    update(s) {
      const src = `${location.origin}/fish-live/stage/${s.key}/?preview=edit`
      if (frame.src !== src) { frame.classList.remove('ready'); frame.src = src }
      // 自己正在改的时候，别被一秒前的旧样子盖回去
      if (gesture || sending || JSON.stringify(s.layout) === JSON.stringify(layout)) return
      layout = structuredClone(s.layout)
      scene ??= layout.scene
      show()
      drawBar()
    },
    close() { clearInterval(timer); fit.disconnect(); removeEventListener('keydown', undoKey) },
  }
}
