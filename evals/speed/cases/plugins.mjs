// 几个小件：相对日期（reldate）、Telegram（fish-telegram）、她自己写的技能（fish-skills）、OneBot 录制器（recorder）。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { listen } from '../../../packages/fish-telegram/index.mjs'
import { annotateText } from '../../../packages/reldate/reldate.mjs'
import { start } from '../../../recorder/recorder.mjs'
import { GROUP, GUEST, NOW, SELF, rng, sentence } from '../data.mjs'
import { time } from '../lib.mjs'

const TMP = process.env.FISH_SPEED_TMP

export default async function (b) {
  if (b.wants('reldate.cases')) {
    // 用例和怎么判都在它自己的测试里，这里只数过了几条
    const file = fileURLToPath(new URL('../../../packages/reldate/test-reldate.mjs', import.meta.url))
    const out = spawnSync(process.execPath, [file, '--no-children', '--no-perf'], { encoding: 'utf8' }).stdout
    const [, pass, fail] = /pass (\d+) fail (\d+)/.exec(out).map(Number)
    b.quality('reldate.cases', '「下周三」换成日期，换对的', { value: (pass / (pass + fail)) * 100, n: pass + fail, floor: 100 })
  }

  if (b.wants('reldate.day')) {
    const r = rng(3)
    const words = ['昨天', '下周三', '三天后', '上个月', '今晚', '明年三月']
    let day = ''
    while (day.length < 50_000) day += r.pick(words) + sentence(r).text + (r.next() < 0.3 ? '\n' : '')
    b.speed('reldate.day', '给五万字聊天里的相对日期加上日期', await time(b.size(2, 40), () => annotateText(day, { at: NOW }, { tzOffsetMin: 540, maxHits: 1e6 }), { warm: b.size(1, 5) }))
  }

  if (b.wants('telegram.receive', 'telegram.long')) await telegram(b)
  if (b.wants('skills.use', 'skills.page')) await skills(b)
  if (b.wants('recorder.burst', 'recorder.kept')) await record(b)
}

/** 真的收信循环，对面是假的 Bot API：交一批就回一批，不等 */
async function telegram(b) {
  const dir = join(TMP, 'telegram')
  mkdirSync(dir, { recursive: true })
  const [bot, owner, group] = [10001, 10002, -10003]
  writeFileSync(join(dir, 'groups.json'), JSON.stringify({ bot, ids: [group] }))
  const stop = new AbortController()
  const count = b.size(20, 150)
  const r = rng(5)
  const updates = Array.from({ length: count }, (_, i) => {
    const said = i % 3 === 2
      ? { chat: { type: 'supergroup', id: group }, from: { id: 10004, first_name: '甲' }, text: `@TestBot ${sentence(r).text}`, entities: [{ type: 'mention', offset: 0, length: 8 }] }
      : { chat: { type: 'private', id: owner }, from: { id: owner }, text: sentence(r).text, ...(i % 3 === 1 ? { reply_to_message: { from: { id: bot }, message_id: 7, text: '上一句' } } : {}) }
    return { update_id: i + 1, message: { ...said, message_id: i + 1 } }
  })
  let adapter
  const at = []
  const delivered = []
  const call = async (method, body) => {
    if (method === 'getMe') return { id: bot, is_bot: true, username: 'TestBot' }
    if (method === 'getUpdates') {
      if (body.offset <= count) { at.push(performance.now()); return updates.slice(body.offset - 1) }
      stop.abort()
      return []
    }
    // 对面和真的一样：一条最多 4096 个字，多了拒收
    if ([...body.text].length > 4096) throw Object.assign(new Error('Bad Request: message is too long'), { code: 400 })
    delivered.push(body.text)
    return { message_id: delivered.length, chat: { id: body.chat_id } }
  }
  let got = 0
  await listen({ bot, owner, offset: 1, guests: [] }, call, (a) => {
    adapter = a
    return { ready: () => true, close() {}, receive: async () => { got += 1; at.push(performance.now()); return true } }
  }, stop.signal, dir)
  if (got !== count) throw new Error(`Telegram 交来 ${count} 条，只收下 ${got} 条`)
  b.speed('telegram.receive', 'Telegram 一口气来很多条，每条要多久收下', at.slice(1).map((t, i) => t - at[i]))

  // 她说得长的时候，对方收到了几句。拆条和桥一样：先请插件拆好，再一条条发
  let whole = 0
  const lengths = [200, 1500, 4096, 4500, 9000]
  for (const n of lengths) {
    const text = '长'.repeat(n)
    delivered.length = 0
    try { for (const part of adapter.split(text)) await adapter.send('owner', part) } catch { /* 拒了就是没送到 */ }
    if (delivered.join('') === text) whole += 1
  }
  b.quality('telegram.long', '她回得很长（到 9000 字），对方收全了的', { value: (whole / lengths.length) * 100, n: lengths.length, floor: 100 })
}

/** 五十个点过头的技能，外加二十份改过、等着再看的草稿 */
async function skills(b) {
  const root = join(TMP, 'skills')
  Object.assign(process.env, { DSH_HOME: join(root, 'dsh'), DSH_FISH_HOME: join(root, 'fish') })
  const drafts = join(root, 'fish', 'home', 'skill-drafts')
  const { openStore } = await import('../../../packages/fish-skills/store.mjs')
  const { apply } = await import('../../../packages/fish-skills/index.mjs')
  const r = rng(9)
  const steps = (n) => Array.from({ length: n }, (_, i) => `${i + 1}. ${sentence(r).text}`)
  const store = openStore({ drafts, book: join(root, 'dsh', 'fish-skills'), copies: join(root, 'dsh', 'fish-approved') })
  const total = b.size(5, 50)
  for (let i = 0; i < total; i++) {
    const lines = steps(b.size(20, 300))
    const file = (body) => `---\ndescription: 编的技能 ${i}\n---\n${body.join('\n')}\n`
    store.approve(`skill-${i}`, [['SKILL.md', file(lines)], ['scripts/a.mjs', `console.log(${i})\n`]])
    if (i % 5 < 2) writeFileSync(join(drafts, `skill-${i}`, 'SKILL.md'), file(lines.map((x, k) => (k % 10 === 0 ? sentence(r).text : x))))
  }

  let provider, page
  const agent = { status: 'idle', session: { id: 's', header: { cwd: root } } }
  const ctx = {
    skills: { listLayerCandidates: async () => ({ entries: [] }), get: async () => undefined, layers: { global: {}, chainLayers: () => [] }, registerProvider: (make) => { provider = make({ invalidate() {} }) } },
    agents: { list: () => [agent] }, tools: { guard() {} }, webServer: { register: (x) => { page = x.handler } },
    on() {}, effect: (f) => f(), inject: (_, f) => f(ctx),
  }
  apply(ctx)
  const params = { 技能: total }
  let k = 0
  b.speed('skills.use', '她翻技能清单、打开一个来用', await time(b.size(2, 60), async () => {
    const list = await provider.list()
    await provider.get(list[1 + (k++ % total)])
  }, { warm: b.size(1, 5) }), params)
  b.speed('skills.page', '主人点开「她写的技能」那一页（有五分之二改过，要逐行比）', await time(b.size(1, 10), async () => {
    let code
    const req = Object.assign(Readable.from([]), { url: '/fish-skills/state', method: 'GET', headers: {} })
    await page(req, { writeHead: (c) => { code = c }, end() {} }, { signal: { aborted: false }, principal: { kind: 'owner' } })
    if (code !== 200) throw new Error(`技能那一页打不开：${code}`)
  }), params)
}

/** 真的录制器连一个假的 OneBot（本机的 WebSocket），群里一下子刷出一大片 */
async function record(b) {
  const count = b.size(200, 5000)
  const r = rng(13)
  const sent = Array.from({ length: count }, (_, i) => JSON.stringify({
    time: 1_700_000_000 + i, self_id: Number(SELF), post_type: 'message', message_type: 'group', sub_type: 'normal',
    message_id: i + 1, group_id: Number(GROUP), user_id: Number(GUEST), message: [{ type: 'text', data: { text: sentence(r).text } }],
  }))
  const frame = (op, body) => {
    const head = body.length < 126 ? Buffer.from([0x80 | op, body.length]) : Buffer.from([0x80 | op, 126, body.length >> 8, body.length & 255])
    return Buffer.concat([head, body])
  }
  let t0
  const server = createServer()
  server.on('upgrade', (req, sock) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    sock.on('data', (d) => { if ((d[0] & 15) === 8) sock.end(frame(8, Buffer.from([3, 232]))) })
    t0 = performance.now()
    sock.write(Buffer.concat(sent.map((x) => frame(1, Buffer.from(x)))))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))

  const samples = []
  let kept = 0
  const rounds = b.size(1, 5)
  for (let i = 0; i < rounds; i++) {
    const dataDir = join(TMP, `recorder-${i}`)
    const rec = await start({
      url: `ws://127.0.0.1:${server.address().port}`, accessToken: '', dataDir, quiet: true, statusEveryMin: 0,
      snapshot: { onConnect: false, everyHours: 0 }, expand: { replied: false, forward: false }, media: { enabled: false },
    })
    const end = Date.now() + 30_000
    while (rec.stats.message < count && Date.now() < end) await new Promise((done) => setImmediate(done))
    samples.push(performance.now() - t0)
    await rec.stop()
    const dir = join(dataDir, 'events')
    const got = new Set(readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l).raw)))
    kept += sent.filter((x) => got.has(x)).length
  }
  server.close()
  b.speed('recorder.burst', '群里刷屏，录制器把这一片都录下要多久', samples, { 消息: count })
  b.quality('recorder.kept', '刷屏的时候一条不少、一字不差录下来的', { value: (kept / (count * rounds)) * 100, n: count * rounds, floor: 100 }, { 消息: count })
}
