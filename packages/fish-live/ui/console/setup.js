import { h, post, toast, clock } from './lib.js'

const page = (title, note, ...kids) => h('div.sheet', {}, h('header', {}, h('h1', {}, title), h('p', {}, note)), ...kids)
const box = (title, ...kids) => h('section.box', {}, h('h2', {}, title), ...kids)
/** 带钥匙的网址：平时遮着，免得直播时被看见 */
function secret(label) {
  let value = ''
  let open = false
  const code = h('code.grow')
  const draw = () => { code.textContent = open ? value : value.replace(/[\w-]{20,}/, '••••••••') }
  return {
    el: h('div.row', {}, code, h('button', { type: 'button', 'aria-label': '显示' + label, onclick() { open = !open; draw() } }, '显示'), h('button', { type: 'button', 'aria-label': '复制' + label, onclick: () => navigator.clipboard.writeText(value).then(() => toast('复制好了。'), () => toast('没复制成，点「显示」自己选。', true)) }, '复制')),
    set(v) { if (v !== value) { value = v; draw() } },
  }
}

export function stagePage(app) {
  const url = secret('舞台页网址')
  const cues = h('div.row')
  const cueBox = box('表情和动作', h('p.hint', {}, '她会自己用，也可以在这里点着试。'), cues)
  const sliders = []
  let sending = false
  let again = false
  async function arrange() {
    // 拖得快时只送最新的一份
    if (sending) { again = true; return }
    sending = true
    do {
      again = false
      const layout = {}
      for (const { part, key, input } of sliders) (layout[part] ??= {})[key] = Number(input.value)
      try { await post('layout', layout) } catch (err) { toast(err.message, true) }
    } while (again)
    sending = false
  }
  const rows = [['model', '她'], ['chat', '弹幕'], ['caption', '字幕']].map(([part, title]) => h('div.sliders', {}, h('b', {}, title), [['x', '左右', -100, 100, 0.5], ['y', '上下', -100, 100, 0.5], ['size', '大小', 0.2, 3, 0.05]].map(([key, text, min, max, step]) => {
    const input = h('input', { type: 'range', min, max, step, 'aria-label': title + text, oninput: arrange })
    sliders.push({ part, key, input })
    return h('label', {}, text, input)
  })))
  const el = page('舞台和形象', '观众在画面上看到的：她、弹幕、字幕。',
    box('舞台页', h('p.hint', {}, '在 OBS 里加「浏览器」来源，1920×1080，填这个网址。别贴给别人。'), url.el),
    box('位置和大小', h('p.hint', {}, '拖动时 OBS 里马上跟着变，自动存好。'), rows, h('button', { type: 'button', onclick: () => app.act('layout', { model: {}, chat: {}, caption: {} }) }, '都放回原位')), cueBox)
  return { el, update(s) {
    url.set(`${location.origin}/fish-live/stage/${s.key}/`)
    if (!sending) for (const { part, key, input } of sliders) if (!input.matches(':active')) input.value = s.layout[part][key]
    const names = s.model.cues.length ? [...s.model.cues, '平常'] : []
    cueBox.hidden = !names.length
    if (cues.childElementCount !== names.length) cues.replaceChildren(...names.map(name => h('button', { type: 'button', onclick: () => app.act('cue', { name }) }, name)))
  } }
}

export function danmakuPage(app) {
  const url = secret('转发地址')
  const relay = h('p')
  const bili = h('p')
  const wrong = h('p.badtext', { role: 'alert' })
  const field = (name, text, type = 'password') => h('label', {}, text, h('input', { name, type, autocomplete: 'new-password' }))
  const keys = h('form', { autocomplete: 'off', async onsubmit(e) {
    e.preventDefault()
    if (await app.act('bili-save', Object.fromEntries(new FormData(keys)))) { keys.reset(); toast('存好了。') }
  } }, h('div.fields2', {}, field('code', '身份码'), field('appId', '项目 ID', 'text'), field('keyId', 'access key ID'), field('keySecret', 'access key secret')))
  const connect = h('button', { type: 'button', onclick: () => app.act('bili-connect') }, '连上 B 站')
  const disconnect = h('button', { type: 'button', onclick: () => app.act('bili-disconnect') }, '断开')
  const forget = h('button', { type: 'button', onclick: () => app.act('bili-clear') }, '清空已存的')
  keys.append(h('div.row', {}, h('button', {}, '保存'), forget, h('span.grow'), connect, disconnect))
  const who = h('p')
  const code = h('img', { alt: '登录二维码', width: 220, height: 220, hidden: true })
  const scan = h('button', { type: 'button', onclick: () => app.act('silencer-scan') }, '扫码登录')
  const unscan = h('button', { type: 'button', onclick: () => app.act('silencer-cancel') }, '不扫了')
  const logout = h('button', { type: 'button', onclick: () => app.act('silencer-forget') }, '删掉登录信息')
  const el = page('弹幕来源', '两条路选一条。都开着也不会重复。',
    box('用弹幕姬转', relay, h('p.hint', {}, '在弹幕姬的「大肥鱼直播」插件上点「管理」，贴这个转发地址。别贴给别人。'), url.el),
    box('直接连 B 站', h('p.hint', {}, '要自己在直播开放平台申请钥匙。钥匙只存在这台电脑上，存好以后这里也不再显示。只改一样的话，别的空着就行。'), bili, wrong, keys),
    box('真正的禁言', h('p.hint', {}, '登录主播号以后，她屏蔽谁，B 站直播间里也会把谁禁言到这场结束。登录信息能动整个账号，只存在这台电脑上，只发给 B 站。别在直播画面里露出二维码。'), who, code, h('div.row', {}, scan, unscan, logout)))
  return { el, update(s) {
    const { relay: r, bili: b, silencer: q } = s
    who.textContent = q.scan ? (q.scan.status === 'scanned' ? '扫到了，在手机上点确认。' : '用主播号的 B 站 App 扫这个码，三分钟内有效。')
      : [q.name ? `已登录 ${q.name}，直播间 ${q.room}。已对上 ${q.known} 个观众的 uid。` : '没登录，她只能在自己这边屏蔽。', q.error].filter(Boolean).join('')
    const src = q.scan?.svg ? 'data:image/svg+xml,' + encodeURIComponent(q.scan.svg) : ''
    if (src && code.src !== src) code.src = src
    code.hidden = !src
    scan.hidden = Boolean(q.scan)
    unscan.hidden = !q.scan
    logout.disabled = !q.name
    const later = s.phase === 'live' ? '' : '开播以后才会递给她。'
    url.set(`${location.origin}/fish-live/relay/${s.relayKey}`)
    relay.textContent = !r.at ? '弹幕姬还没连过来。' : `弹幕姬${r.room ? '已连上直播间 ' + r.room : '连着这里，还没连直播间'}，收到 ${r.received} 条，最近一次 ${clock(r.at)}。${later}`
    const ready = Object.values(b.saved).every(Boolean)
    bili.textContent = { off: ready ? '没连。' : '还没填好身份码和钥匙。', connecting: '正在连…', waiting: '等一下再连…', on: `已连上直播间 ${b.room ?? ''}，收到 ${b.received} 条。${later}` }[b.status]
    wrong.textContent = b.error ?? ''
    connect.disabled = !ready || b.status !== 'off'
    disconnect.disabled = b.status === 'off'
    forget.disabled = b.status !== 'off' || !Object.values(b.saved).some(Boolean)
    for (const [k, has] of Object.entries(b.saved)) keys.elements[k].placeholder = has ? '已存' : ''
  } }
}

const SERVICE = { up: '开着', slow: '没答话，可能在忙', starting: '正在开…', retry: '没开成，过会儿再试', down: '没开', checking: '正在看…' }
export function servicesPage(app) {
  const list = h('div.services')
  const all = h('button.primary', { type: 'button', onclick: () => app.act('service-all') }, '全部打开')
  let shown = ''
  const el = page('要开着的东西', '语音、OBS、弹幕姬、游戏。写在插件配置的 services 里，写法见 README。', list, h('div.row', {}, all))
  return { el, update({ services }) {
    const now = JSON.stringify(services ?? {})
    if (now === shown) return
    shown = now
    const items = services?.items ?? []
    all.hidden = !items.length
    all.disabled = !items.some(i => i.status === 'down')
    list.replaceChildren(...services?.error ? [h('p.badtext', { role: 'alert' }, services.error)] : [], ...items.map(i => h('div.service', {},
      h('span.dot' + (i.status === 'up' ? '.ok' : ['starting', 'slow', 'checking'].includes(i.status) ? '.busy' : '')), h('b', {}, i.name), h('span', {}, (SERVICE[i.status] ?? `等「${i.needs}」先开`) + (i.keep ? '，断了会自动重开' : '')), h('span.grow.badtext', {}, i.error),
      i.status === 'down' ? h('button', { type: 'button', 'aria-label': '打开' + i.name, onclick: () => app.act('service-start', { id: i.id }) }, '打开') : i.keep && i.status !== 'checking' && h('button', { type: 'button', 'aria-label': '关掉' + i.name, onclick: () => app.act('service-stop', { id: i.id }) }, '关掉'))),
    ...items.length || services?.error ? [] : [h('p.empty', {}, '还没配。')])
  } }
}
