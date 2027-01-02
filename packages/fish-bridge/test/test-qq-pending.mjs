// 只有确定还没交给 QQ 的那一段才等重连。这里能把连接断在任意两段之间。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pseudoId } from '@mochi-fish/ledger-core'
import { done, GROUP, identity, mount, ok, OWNER, scratch, until } from './_harness.mjs'

const tmp = scratch('qq-pending')
const ledger = join(tmp, 'ledger')
const key = Buffer.alloc(32, 7)
mkdirSync(ledger)
writeFileSync(join(ledger, 'salt'), key.toString('hex'))
writeFileSync(join(ledger, 'meta.json'), JSON.stringify({ schema: 1, epoch: 1, tzOffsetMin: 0, owner: { qqPrivate: pseudoId(key, 'qq:private', OWNER) } }))
const m = await mount({ tmp, identity: await identity(), env: { FISH_LEDGER_DIR: ledger } })
const Bridge = await m.ChatBridge()
await until(() => Bridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
const owner = `private:${OWNER}`
const group = `group:${GROUP}`
const sent = []
const statuses = []
const onStatus = (up) => statuses.push(up)
const qq = new Bridge({ admins: [OWNER], groups: [GROUP] })
const link = Object.assign(qq.deps.connection, { connected: false, onStatus })
const status = (up) => { link.connected = up; link.onStatus(up) }
const offline = (message = 'OneBot WebSocket not connected') => Object.assign(new Error(message), { name: 'OneBotNotConnectedError' })
let before = () => {}
qq.sendToChat = async (chat, text, opts) => {
  if (!link.connected) throw offline()
  await before(text, chat)
  sent.push({ chat, text, quote: opts?.replyTo })
  return [sent.length]
}
qq.sendForward = async (chat, nodes) => {
  if (!link.connected) throw offline()
  sent.push({ chat, nodes })
}
qq.onSessionEvent()
const send = (text, args, exec) => m.registered.get('im_send').execute({ chat: owner, text, ...args }, { agent: m.mainAgent, ...exec })
const tick = () => new Promise((resolve) => setImmediate(resolve))

{
  const [a, dup] = await Promise.all([
    send('收到', { reply_to: 11 }, { callId: 'original' }),
    send('收到', { chat: `qq:${owner}`, reply_to: '11' }, { callId: 'duplicate' }),
  ])
  ok(!a.ok && a.queued && !a.said && !dup.ok && dup.queued && sent.length === 0, '并发提交相同内容和引用，两个调用都回待发，只排一份')
  await send('收到', { reply_to: 12 })
  await send('收到', { chat: group })
  const hold = Promise.withResolvers()
  before = (_, chat) => chat === owner ? hold.promise : undefined
  status(true)
  status(true)
  await tick()
  ok(sent.length === 1 && sent[0].chat === group, '一个聊天正等回音，不耽误别的聊天')
  hold.resolve()
  await tick()
  ok(sent.filter((s) => s.chat === owner).map((s) => s.quote).join() === '11,12' && sent.filter((s) => s.chat === group).length === 1, '不同引用和不同聊天各发一次，重连通知重复也不重发')
  ok(statuses.join() === 'true,true', 'OneBot 原来的连接回调照常收到通知')
  const again = await send('收到', { reply_to: 11 })
  ok(again.ok && again.said === '收到' && sent.length === 4, '上一条送到以后，仍能再说同一句')
}

{
  sent.length = 0
  const forward = qq.sendForward
  qq.sendForward = async () => { throw offline() }
  const both = await Promise.all([22, '22'].map((id) => send('', { forward: [{ id }] })))
  status(false)
  qq.sendForward = forward
  status(true)
  await tick()
  ok(both.every((r) => !r.ok && r.queued) && sent.length === 1 && sent[0].nodes[0].id === '22', '两个合并转发都在写入前报错，恢复后只发一份')
}

{
  sent.length = 0
  before = (text) => { if (text === '前一句。') status(false) }
  const a = await send('前一句。\n后一句。', { forward: [{ id: 22 }], reply_to: 21 })
  ok(a.queued && !a.said && sent.length === 2 && sent[0].nodes[0].id === '22' && sent[1].quote === '21', '转发、带引用的首段已经到了，第二段离线才暂存')
  await send('最后一句。')
  status(true)
  await tick()
  ok(sent.length === 4 && sent[2].text === '后一句。' && !sent[2].quote && sent[3].text === '最后一句。', '只接着发剩下的段，不重放转发、首段或引用')
}

{
  sent.length = 0
  status(false)
  await send('第一条')
  await send('第二条')
  let tries = 0
  before = () => {
    if (++tries === 1) { status(false); throw offline() }
    if (tries === 2) throw offline('OneBot WS closed (code 1006)')
  }
  status(true)
  await tick()
  ok(tries === 1 && !sent.length, '补发时写入前又断开，仍从同一处等')
  status(true)
  await tick()
  status(false)
  status(true)
  await tick()
  ok(tries === 3 && sent.length === 1 && sent[0].text === '第二条', '补发时在途断线不再试，也不堵住后一条')
  before = () => { before = () => {}; status(false); status(true); throw offline() }
  await send('已经连回来了')
  await tick()
  ok(sent.length === 2 && sent[1].text === '已经连回来了', '断线报错传回前就重连，不漏掉这次通知')
}

{
  sent.length = 0
  const errors = [offline('OneBot WS closed (code 1006)'), offline('OneBot transport stopped'), new Error('timed out'), new Error('retcode 100'), new Error('OneBot WebSocket not connected')]
  let calls = 0
  for (const err of errors) {
    before = () => { calls += 1; throw err }
    const r = await send('等回执')
    ok(!r.ok && !r.queued, '在途断线、停机、超时、拒绝或同名普通错误不暂存')
  }
  before = () => { calls += 1; throw offline() }
  const f = await send('[[qq_forward]]可能已经发过一部分[[/qq_forward]]')
  qq.deps.config = { textImageThreshold: 3 }
  const card = await send('可能已经发成图片')
  qq.deps.config.textImageThreshold = 0
  status(false)
  status(true)
  await tick()
  ok(!f.queued && !card.queued && calls === 7 && !sent.length, '内嵌转发或文字图卡片可能已发出，重连也不再试')
}

{
  before = () => {}
  status(false)
  const other = await send('别的会话', {}, { agent: { session: { id: 'other' } } })
  ok(!other.queued && !(await send('地址不对', { chat: 'qq:private:x' })).queued, '只收主会话和有效的 QQ 地址')
  const stop = new AbortController()
  await send('这轮停了', {}, { signal: stop.signal })
  stop.abort()
  await send('不要引用', { reply_to: 31 })
  await send('', { forward: [{ id: 31 }] })
  mkdirSync(process.env.FISH_TOMBSTONES_DIR, { recursive: true })
  writeFileSync(join(process.env.FISH_TOMBSTONES_DIR, 'test.jsonl'), '{"msgId":"31"}\n')
  await send('还能发')
  status(true)
  await tick()
  ok(sent.length === 1 && sent[0].text === '还能发', '跳过按停的一轮、撤回的引用和转发，后面的照发')
}

{
  sent.length = 0
  status(false)
  for (let i = 0; i < 20; i++) await send(`等一等${i}`)
  const full = await send('装不下了')
  ok(!full.ok && !full.queued && full.message.includes('已满'), '待发至多 20 条，满了明确说没发')
  const now = Date.now
  Date.now = () => now() + 15 * 60_000
  status(true)
  await tick()
  Date.now = now
  ok(!sent.length && (await send('装不下了')).ok, '15 分钟到期不再发，位置还给新消息')
  status(false)
  await send('换了会话')
  const home = join(m.fishRoot, 'home.json')
  writeFileSync(home, '{"sessionId":"another-session"}')
  status(true)
  await tick()
  ok(sent.length === 1, '主会话换了不发旧会话的消息')
  writeFileSync(home, JSON.stringify({ sessionId: m.mainAgent.session.id }))
  status(false)
  await send('退出时清空')
  m.unload()
  status(true)
  await tick()
  ok(link.onStatus === onStatus && sent.length === 1, '卸载桥时清空待发并还原 OneBot 的回调')
}
const rows = readdirSync(ledger, { recursive: true }).filter((f) => /ledger-.*\.jsonl$/.test(f))
  .flatMap((f) => readFileSync(join(ledger, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)))
const orig = rows.filter((r) => r.ref?.callId === 'original')
const dup = rows.filter((r) => r.ref?.callId === 'duplicate')
ok(orig.map((r) => r.status).join() === 'queued,sent,sent' && orig[1].ref.platformIds.join() === '2' && orig[2].data.sentParts === 1, '先记待发，收到平台编号才记一条送达和一个最终结果')
ok(dup.length === 1 && dup[0].status === 'queued' && dup[0].data.reason === 'qq-duplicate', '重复提交不多记送达')
done(m.tmp)
