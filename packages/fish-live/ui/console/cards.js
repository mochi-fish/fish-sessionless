import { h, clock, big, rate, secs, money, statusOf, good } from './lib.js'

// 一条场记长什么样。每种只管自己那一张，放在哪一列由 live.js 定。

const KIND = { chat: '弹幕', gift: '礼物', guard: '上舰', sc: '醒目留言', mc: '游戏公屏' }
const BY = { start: '开播', her: '她自己换的', owner: '你切的' }
const time = e => h('time', { datetime: e.at }, clock(e.at))
const chip = (text, tone, title) => h('span.chip' + (tone ? '.' + tone : ''), { title }, text)

/** 太长就先收着 */
export function long(text, max = 160, cls = '') {
  const el = h('div.text', { class: cls }, text)
  if ([...text].length <= max && text.split('\n').length <= 4) return el
  el.classList.add('folded')
  const more = h('button.link', { type: 'button', onclick() {
    more.textContent = el.classList.toggle('folded') ? '展开' : '收起'
  } }, '展开')
  return [el, more]
}

export const usage = e => e.in === undefined ? [] : [
  chip('缓存 ' + rate(e.cached, e.in), 'good', `命中 ${big(e.cached)}，一共 ${big(e.in)}`),
  chip(`${big(e.in)} / ${big(e.out)}`, 'info', '进去和出来的 token'),
  e.window && chip('上下文 ' + rate(e.in, e.window), '', `最多 ${big(e.window)}`),
]

/** 工具参数：一项一行，比一长串 JSON 好读 */
function args(raw) {
  let value
  try { value = JSON.parse(raw) } catch { return raw }
  if (!value || typeof value !== 'object') return raw
  const line = (v, depth) => typeof v !== 'object' || v === null ? String(v) : depth > 1 ? JSON.stringify(v) : Object.entries(v).map(([k, x]) => `${k}：${line(x, depth + 1)}`).join(depth ? '，' : '\n')
  return line(value, 0)
}
/** 工具结果是 JSON 就排开 */
function pretty(text) {
  try { return JSON.stringify(JSON.parse(text), null, 1).replace(/^[{}\]],?\n?|^ /gm, '').trim() || text } catch { return text }
}
/** 一行能看懂的结果 */
export function gist(e) {
  try {
    const { ok, data, error } = JSON.parse(e.text)
    if (ok === false) return error?.message ?? '没成'
    const words = data?.summary ?? data?.message ?? (data?.queued ? `排在第 ${data.queued} 件` : data?.goal_id ? `目标 ${data.goal_id} ${data.state === 'running' ? '开始了' : data.state ?? ''}` : undefined)
    if (typeof words === 'string') return words
  } catch { /* 不是 JSON，或者截断了 */ }
  return e.text.slice(0, 120)
}

/** 递给她的话，压成一行；抬头是给门认的，不用看 */
export const brief = text => text.replace(/^（直播 · live:danmaku）\n/, '').replace(/\s+/g, ' ')

const note = (e, tone, ...text) => h('div.note', { class: tone }, time(e), h('span', {}, ...text))

export const CARDS = {
  start: e => note(e, 'mark', '开播了'),
  stop: e => note(e, 'mark', '收播了'),
  mute: e => note(e, 'bad', '你按了闭嘴'),
  resume: e => note(e, 'mark', '恢复说话'),
  wrap: e => note(e, 'mark', '准备下播：让她道个别'),
  unwrap: e => note(e, 'mark', '先不下播了'),
  shut: e => note(e, 'mark', `她屏蔽了 ${e.user}` + (e.text && '：' + e.text)),
  unshut: e => note(e, 'mark', `${e.by === 'owner' ? '你' : '她'}解除了对 ${e.user} 的屏蔽`),
  silence: e => e.text ? note(e, 'bad', `B 站没禁言 ${e.user}：${e.text}`) : note(e, 'mark', `B 站也禁言了 ${e.user}，到这场结束`),
  leave: e => note(e, 'mark', '她决定下播：' + e.text),
  lost: e => note(e, 'bad', '没念成：' + (e.text ?? '')),
  blocked: e => note(e, 'bad', '有一句碰到敏感词，没念'),
  fail: e => note(e, 'bad', '这一轮没答完：' + e.text),
  crowd: e => note(e, '', [e.enters && `进房 ${e.enters} 人`, e.likes && `点赞 ${e.likes} 次`].filter(Boolean).join('，')),
  segment: e => h('div.segment', {}, h('strong', {}, e.title), chip(BY[e.by] ?? ''), h('span.grow', {}, e.note), time(e)),
  event: e => h('div.card.event', { class: e.kind }, h('div.head', {}, h('b', {}, e.user), chip(KIND[e.kind] ?? e.kind, e.kind === 'chat' || e.kind === 'mc' ? '' : 'warm'), e.yuan && chip(money(e.yuan), 'warm'), e.fake && chip('模拟'), e.shut && chip('已屏蔽', 'bad', '她和舞台页都看不到这条'), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  say: (e, ui) => h('div.card.say', { 'data-n': e.n }, h('div.head', {}, h('b', {}, e.by ? '替她念' : '她'), (e.cues ?? []).map(c => chip(c, 'cue')), ui?.play(e), h('span.grow'), e.firstMs !== undefined && h('small', { title: '从送去合成到出第一块声音' }, '首音 ' + secs(e.firstMs)), time(e)), h('div.text', {}, e.text)),
  tell: e => h('div.card.owner', {}, h('div.head', {}, h('b', {}, '你跟她说'), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  order: e => h('div.card.order', {}, h('div.head', {}, h('b', {}, '派活'), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  typed: e => h('div.card.order', {}, h('div.head', {}, h('b', {}, '在游戏里打字'), h('small', {}, e.answer), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  game: e => h('div.card.news', {}, h('div.head', {}, h('b', {}, '游戏里的情况'), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  goal: e => h('div.card.goal', { class: good(e.status) ? 'ok' : e.status === 'cancelled' ? '' : 'bad' }, h('div.head', {}, h('b', {}, statusOf(e.status)), h('code', {}, e.ability.replace(/^maicraft:/, '')), h('span.grow'), time(e)), h('div.text', {}, e.text)),
  death: e => note(e, 'bad', '死了：' + e.text),
  ask: e => h('details.quiet', {}, h('summary', {}, time(e), h('span', {}, '递给她：' + brief(e.text).slice(0, 120))), h('pre', {}, e.text)),
  step: e => h('div.card.step', {}, h('div.head', {}, h('b', {}, '想了 ' + secs(e.ms)), usage(e), e.model && chip(e.model), h('span.grow'), time(e)),
    e.think && h('details', {}, h('summary', {}, '她的思考'), h('pre', {}, e.think)), e.text && long(e.text)),
  tool: e => h('div.card.tool', { class: e.ok ? '' : 'bad' },
    h('div.head', {}, h('code', {}, e.name), chip((e.ok ? '成了' : '没成') + ' · ' + secs(e.ms), e.ok ? 'good' : 'bad'), h('span.grow'), time(e)),
    e.args && e.args !== '{}' && h('div.args', {}, args(e.args).slice(0, 400)),
    h('details', {}, h('summary', {}, gist(e)), h('pre', {}, pretty(e.text) + (e.cut ? `\n（太长，只记了前面一段，原来 ${e.cut} 字）` : '')))),
}

/** 观众看得到、听得到的 */
export const AUDIENCE = new Set(['say', 'event', 'start', 'stop', 'segment', 'crowd'])
/** 这一条归哪一列 */
export function laneOf(e) {
  if (e.lane) return e.lane
  if (['goal', 'death', 'order', 'typed'].includes(e.type) || e.type === 'event' && e.kind === 'mc') return 'game'
  return 'talk'
}
/** 动手那面自己的东西。一条都没有，就只有一列：可能没在玩，也可能说话和玩游戏在同一条会话里 */
export const gameOnly = e => e.lane === 'game'
/** 念出来的话已经有自己的卡，不再放一张调工具的 */
export const hidden = e => e.type === 'tool' && e.name === 'live_say' && e.ok
