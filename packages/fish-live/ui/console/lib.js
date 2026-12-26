// 控制台各页共用的：拼页面、调接口、把数写成人看的样子。
// 弹幕、名字、工具结果都是别人写的字，只用文本节点放进页面，不拼 HTML。

export function h(tag, props, ...kids) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false || v === null) continue
    if (k === 'class') el.className += ' ' + v
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k in el && !['list', 'style'].includes(k)) el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...real(kids))
  return el
}
const real = kids => kids.flat(Infinity).filter(k => k !== undefined && k !== null && k !== false && k !== '')
/** 换掉里面的全部内容，空的跳过 */
export const fill = (el, ...kids) => el.replaceChildren(...real(kids))

const ICONS = {
  live: 'M3 6h11v12H3zM14 10l7-4v12l-7-4', list: 'M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11', chart: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.500c2 .8 3.500 2.500 3.500 5.500',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v10M9 10h6M9 14h6', stage: 'M3 5h18v11H3zM8 21h8M12 16v5', chat: 'M4 5h16v11H9l-5 4z',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l5 5',
}
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  return svg
}

const base = location.pathname.replace(/\/?$/, '/')
export const urlOf = (action, query) => base + action + (query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined)) : '')
async function read(res) {
  const data = await res.json().catch(() => ({ error: '控制台连不上 DSH。' }))
  if (!res.ok) throw new Error(data.error)
  return data
}
const offline = () => { throw new Error('控制台连不上 DSH。') }
export const get = (action, query) => fetch(urlOf(action, query)).then(read, offline)
export const post = (action, body = {}) => fetch(urlOf(action), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(read, offline)

export function toast(text, bad) {
  const el = h('div.toast' + (bad ? '.bad' : ''), {}, text)
  document.getElementById('toasts').append(el)
  setTimeout(() => el.remove(), bad ? 7000 : 3500)
}

const two = n => String(n).padStart(2, '0')
export const clock = at => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` }
export const hm = at => clock(at).slice(0, 5)
export const day = at => { const d = new Date(at); return `${two(d.getMonth() + 1)}-${two(d.getDate())}` }
export function span(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(s / 3600)
  return (hours ? hours + ':' + two(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + two(s % 60)
}
export const secs = ms => ms === undefined ? '—' : ms < 1000 ? Math.round(ms) + ' 毫秒' : (ms / 1000).toFixed(ms < 10_000 ? 1 : 0) + ' 秒'
export const num = n => (n ?? 0).toLocaleString('zh-CN')
export const big = n => n >= 1e8 ? (n / 1e8).toFixed(2) + ' 亿' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + ' 万' : num(n)
export const rate = (part, all) => all ? Math.round(part / all * 100) + '%' : '—'
export const money = n => '¥' + (n ?? 0).toFixed(2)
export const middle = (list, p = 0.5) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] : undefined

/** 两面加起来的用量 */
export function useOf(use) {
  const all = { n: 0, in: 0, cached: 0, out: 0 }
  for (const u of Object.values(use ?? {})) if (u) for (const k of Object.keys(all)) all[k] += u[k]
  return all
}
/** 花了多少钱。没填价格就没有 */
export const costOf = (u, price) => price && (price.in || price.cached || price.out)
  ? ((u.in - u.cached) * price.in + u.cached * price.cached + u.out * price.out) / 1e6 : undefined

export const STATUS = { done: '做成了', failed: '没做成', cancelled: '取消了', partial: '做了一半', blocked: '被挡住' }
export const statusOf = s => STATUS[s] ?? s ?? '结束了'
export const good = s => s === 'done'
