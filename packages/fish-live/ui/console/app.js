import { h, icon, get, post, toast, span } from './lib.js'
import { livePage } from './live.js'
import { rundownPage, reviewPage, viewersPage, usagePage } from './pages.js'
import { stagePage, danmakuPage, servicesPage } from './setup.js'

const PAGES = {
  live: ['直播控制台', 'live', livePage], rundown: ['流程单', 'list', rundownPage],
  review: ['场次复盘', 'chart', reviewPage], viewers: ['观众', 'people', viewersPage], usage: ['用量', 'coin', usagePage],
  stage: ['舞台和形象', 'stage', stagePage], danmaku: ['弹幕来源', 'chat', danmakuPage], services: ['要开着的东西', 'plug', servicesPage],
}
const GROUPS = [['直播中', ['live', 'rundown']], ['回头看', ['review', 'viewers', 'usage']], ['设置', ['stage', 'danmaku', 'services']]]
const PHASE = { off: '没在播', starting: '正在开播', live: '直播中', muted: '已闭嘴' }

/** 各页共用的：app.state 是最近一次状态，app.act 调一个操作再刷新 */
const app = {
  state: undefined,
  offset: 0, // 两边的钟差多少
  async act(action, body) {
    try { const out = await post(action, body); await refresh(); return out ?? true } catch (err) { toast(err.message, true) }
  },
  go(name, query) { location.hash = name + (query ? '?' + new URLSearchParams(query) : '') },
}

const $ = id => document.getElementById(id)
const links = {}
for (const [title, names] of GROUPS) {
  $('nav').append(h('div.group', {}, title), ...names.map(n => links[n] = h('a', { href: '#' + n, title: PAGES[n][0], 'aria-label': PAGES[n][0] }, icon(PAGES[n][1]), h('span', {}, PAGES[n][0]))))
}

const THEMES = { auto: 'light dark', light: 'light', dark: 'dark' }
let theme = 'auto'
try { theme = localStorage.getItem('fish-live-theme') ?? 'auto' } catch { /* 存不了就每次跟系统 */ }
const paint = () => { document.documentElement.style.colorScheme = THEMES[theme] ?? THEMES.auto }
paint()
const themeButton = h('button.ghost', { type: 'button', title: '浅色 / 深色', 'aria-label': '浅色、深色切换', onclick() {
  const dark = getComputedStyle(document.documentElement).colorScheme === 'dark' || theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches
  theme = dark ? 'light' : 'dark'
  try { localStorage.setItem('fish-live-theme', theme) } catch { /* 同上 */ }
  paint()
} }, icon('moon'))

const light = h('span.phase')
const flow = h('span.flow')
const mute = h('button.danger', { type: 'button', onclick: () => app.act(app.state?.phase === 'muted' ? 'resume' : 'mute') }, '闭嘴')
const errorBar = h('div.errorbar', { role: 'alert', hidden: true })
$('top').append(h('strong.brand', {}, h('span.fish', { 'aria-hidden': 'true' }, '🐟'), '大肥鱼直播台'), light, flow, h('span.grow'), mute, themeButton)
$('page').before(errorBar)

let page
let current
function open() {
  const [name, query] = location.hash.slice(1).split('?')
  const wanted = Object.hasOwn(PAGES, name) ? name : 'live'
  const params = Object.fromEntries(new URLSearchParams(query))
  for (const [n, a] of Object.entries(links)) n === wanted ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  document.title = PAGES[wanted][0] + ' · 大肥鱼直播台'
  if (current === wanted && page?.params) return page.params(params)
  page?.close?.()
  current = wanted
  page = PAGES[wanted][2](app, params)
  $('page').className = 'page-' + wanted
  $('page').replaceChildren(page.el)
  if (app.state) page.update?.(app.state)
}

function draw(s) {
  light.className = 'phase ' + s.phase
  light.textContent = PHASE[s.phase] + (s.show && s.phase !== 'off' ? ' ' + span(Date.now() + app.offset - Date.parse(s.show.stats.start)) : '')
  flow.replaceChildren(...[
    [s.stage, s.stage ? '舞台页已连上' : '舞台页没连上'],
    [!s.tts?.error, s.engine === 'beep' ? '声音：嘟嘟声' : s.tts?.error ? '语音出错' : '真语音'],
    [s.relay.room || s.bili.status === 'on', s.relay.room || s.bili.status === 'on' ? '直播间已连上' : '直播间没连'],
  ].map(([ok, text]) => h('span.dot' + (ok ? '.ok' : ''), { title: text }, text)))
  mute.textContent = s.phase === 'muted' ? '恢复说话' : '闭嘴'
  mute.classList.toggle('on', s.phase === 'muted')
  mute.disabled = !['live', 'muted'].includes(s.phase)
  const wrong = [s.error, s.tts?.error, s.game.error, s.bili.error, s.model.error].filter(Boolean)
  errorBar.hidden = !wrong.length
  errorBar.textContent = [...new Set(wrong)].join('　')
}

async function refresh() {
  try {
    const s = await get('state')
    app.offset = Date.parse(s.now) - Date.now()
    app.state = s
    draw(s)
    page?.update?.(s)
  } catch (err) {
    light.className = 'phase lost'
    light.textContent = '断开了'
    errorBar.hidden = false
    errorBar.textContent = err.message + ' 会自己重连。'
  }
}
addEventListener('hashchange', open)
open()
;(async () => { for (;;) { await refresh(); await new Promise(r => setTimeout(r, 1000)) } })()
