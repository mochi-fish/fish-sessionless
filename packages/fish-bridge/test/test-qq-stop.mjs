// QQ 上一句话拆成几条、她正一条一条发的时候主人按了停：正发着的那条收不回来，后面的不再发，到了哪儿照实告诉她。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { done, GROUP, identity, mount, ok, OWNER, scratch, sleep, until } from './_harness.mjs'

const story = '第一句先说。\n第二句接着。\n第三句说完。'
const tmp = scratch('qq-stop')
const teachFile = join(tmp, 'bridge', 'local-bridge.teach.json')
mkdirSync(join(tmp, 'bridge'), { recursive: true })
writeFileSync(teachFile, JSON.stringify({ on: false, notes: [], items: ['t-1110-0959', 't-1110-1000'].map((id) => ({ id, at: Date.now(), address: `qq:private:${OWNER}`, text: '原来那句', suggestion: story, state: 'asked' })) }))
const m = await mount({ tmp, identity: await identity({ features: { teach: true } }) })
const Bridge = await m.ChatBridge()
await until(() => Bridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
const qq = new Bridge({ admins: [OWNER], groups: [GROUP] })
let sent = []
let during = () => {} // 每一条正发着的时候做什么
qq.sendToChat = async (chat, text) => { sent.push(text); await during(text); return [900 + sent.length] }
qq.onSessionEvent()
const realTimeout = globalThis.setTimeout
let waits = []
globalThis.setTimeout = (fn, ms = 0, ...a) => { if (ms >= 400) waits.push(ms); return realTimeout(fn, ms, ...a) }

const call = async (name, args, stop) => {
  sent = []
  waits = []
  const t0 = Date.now()
  const r = await m.registered.get(name).execute(args, { agent: m.mainAgent, name, signal: stop.signal }).catch((err) => err)
  return { name: r.name, message: r.message, ms: Date.now() - t0 }
}
const say = (text, stop) => call('im_send', { chat: `qq:private:${OWNER}`, text }, stop)

{
  const stop = new AbortController()
  during = () => { realTimeout(() => stop.abort(), 50) } // 第一条到了，正歇着
  const r = await say(story, stop)
  ok(sent.join('|') === '第一句先说。', `a) 两条之间按停：后面的不发（发了 ${sent.length} 条）`)
  ok(r.name === 'AbortError' && r.message === '只发出去前 1 条，后面没发出去：这一轮被停下了。没发的从「第二句接着。」开始。', `b) 到了哪儿、没发的从哪一句开始，都告诉她（${r.message}）`)
  ok(waits.length === 1 && r.ms < waits[0], `c) 不把那段停顿等完才停（要歇 ${Math.round(waits[0])} 毫秒，${r.ms} 毫秒就停了）`)
}
{
  const stop = new AbortController()
  during = async (text) => { if (text.startsWith('第二')) { stop.abort(); await sleep(20) } }
  const r = await say(story, stop)
  ok(sent.length === 2 && r.message.startsWith('只发出去前 2 条，后面没发出去：') && r.message.includes('「第三句说完。」'), 'd) 第二条已经交出去了才按停：那条算发了，第三条不发')
  ok(r.ms < waits[0] + waits[1], 'd2) 停的时候第二条还没回来：回来了也不再歇')
}
{
  const stop = new AbortController()
  during = (text) => { if (text.startsWith('第三')) stop.abort() }
  const r = await say(story, stop)
  ok(sent.length === 3 && r.name === 'AbortError' && r.message.startsWith(`已发到 qq:private:${OWNER}。分成 3 条发的`), 'e) 最后一条发着才按停：全都到了，不说成没发完')
}
{
  const stop = new AbortController()
  stop.abort()
  during = () => {}
  const r = await say('在呢。', stop)
  ok(sent.length === 0 && r.name === 'AbortError' && r.message.startsWith('没发出去：这一轮被停下了'), 'f) 还没轮到发就停了：一条也不发')
}
{
  const r = await say(story, new AbortController())
  ok(sent.length === 3 && r.name === undefined && r.message.startsWith('已发到'), 'g) 没人按停：照旧三条都发完')
}

// 教学模式里照主人那句发的，也一样
const stateOf = (id) => JSON.parse(readFileSync(teachFile, 'utf8')).items.find((it) => it.id === id).state
{
  const stop = new AbortController()
  during = () => stop.abort()
  const r = await call('im_review', { id: 't-1110-0959', pick: 'cat' }, stop)
  ok(sent.length === 1 && r.name === 'AbortError' && r.message.startsWith('只发出去前 1 条') && stateOf('t-1110-0959') === 'done', `h) im_review 发到一半按停：也停在那儿，也告诉她（${r.message}）`)
}
{
  const stop = new AbortController()
  stop.abort()
  const r = await call('im_review', { id: 't-1110-1000', pick: 'cat' }, stop)
  ok(sent.length === 0 && r.name === 'AbortError' && r.message.endsWith('还等你选') && stateOf('t-1110-1000') === 'asked', 'i) 一条都没发就停了：还等她选')
}
done(m.tmp)
