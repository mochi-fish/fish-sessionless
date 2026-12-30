// 只测不用装 DSH 的部分：出题、判分、数钱、盲卷、两种接口的读写、口子的顶和接着跑。
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fake, words } from '../lib/fake.mjs'
import { Gateway, shape } from '../lib/gateway.mjs'
import { LIFE } from '../lib/life.mjs'
import { Meter, PRICES, cost, peakAt, samePrefix, tokens } from '../lib/meter.mjs'
import { reply } from '../lib/probe.mjs'
import { blind, bootstrap, judge, lineGap, merge, tables, wilson } from '../lib/score.mjs'
import { alive, look } from '../lib/stand.mjs'
import { callsOf, flat, parse, render, usageOf } from '../lib/wire.mjs'
import { TYPES, dayName, daysIn, makeWorld, pattern } from '../lib/world.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'whole-exam-'))
after(() => rmSync(tmp, { recursive: true, force: true }))

test('同一个种子逐字节一样，换种子、换半边就不一样', () => {
  const s = (o) => JSON.stringify(makeWorld(o))
  assert.equal(s({ seed: 3 }), s({ seed: 3 }))
  assert.notEqual(s({ seed: 3 }), s({ seed: 4 }))
  assert.notEqual(s({ half: 'dev' }), s({ half: 'held' }))
})

test('六天、每天二十五句、四十八道题，八种题都有，每天两三篇长文', () => {
  for (const half of ['dev', 'held']) for (const seed of [1, 2, 3, 4, 5]) {
    const w = makeWorld({ half, seed })
    assert.equal(w.questions.length, 48)
    assert.deepEqual([...new Set(w.questions.map((q) => q.type))].sort(), Object.keys(TYPES).sort())
    assert.equal(new Set(w.questions.map((q) => q.id)).size, 48)
    for (let d = 1; d <= 6; d++) {
      const day = w.messages.filter((m) => m.day === d)
      assert.equal(day.length, 25)
      const long = day.filter((m) => m.long)
      assert.ok(long.length >= 2 && long.length <= 3 && long.every((m) => m.text.length > 5000))
      assert.deepEqual(day.map((m) => m.hm), day.map((m) => m.hm).toSorted())
    }
    // 出处都真的说过，而且没有填漏的空
    const said = new Set(w.messages.map((m) => m.text))
    for (const q of w.questions) {
      assert.ok(q.told.every((t) => said.has(t)), q.id)
      assert.ok(q.type === 'never' ? q.told.length === 0 : q.told.length > 0, q.id)
      assert.doesNotMatch(q.q + q.truth + q.rubric + q.told.join('') + q.need.join(''), /\{[a-z]\w*\}|undefined/, q.id)
    }
  }
})

test('答案没有漏在问题里，闲话和长文里也没有', () => {
  for (const half of ['dev', 'held']) {
    const w = makeWorld({ half })
    const noise = w.messages.filter((m) => m.idle).map((m) => m.text).join('\n')
    for (const q of w.questions.filter((x) => !['taste', 'never'].includes(x.type))) {
      assert.ok(!q.need.length || !q.need.every((n) => new RegExp(n).test(q.q)), q.id)
      assert.ok(!q.told.some((t) => q.q.includes(t)) && !(q.line && q.q.includes(q.line)), q.id)
      assert.ok(!q.need.length || !q.need.every((n) => new RegExp(n).test(noise)), q.id)
    }
    // 认「答案还在不在眼前」的那几个字，闲话和长文里不能碰巧就有
    const rest = w.messages.filter((m) => m.idle || m.long).map((m) => m.text).join('\n')
    for (const q of w.questions) if (q.trace) assert.ok(!q.trace.every((n) => new RegExp(n).test(rest)), q.id)
    // 就算别的正事也都在眼前，只要它自己的那几句不在，就不能算看得见
    for (const seed of [1, 2, 3]) {
      const x = makeWorld({ half, seed })
      for (const q of x.questions) if (q.told.length) assert.equal(look(q, '[]' + x.messages.map((m) => m.text).filter((t) => !q.told.includes(t)).join('\n'), { tools: [] }).answer, false, `${seed} ${q.id}`)
    }
    // 从没说过的，真的没说过
    const facts = w.messages.map((m) => m.text).join('\n')
    for (const word of { dev: ['鹦鹉', '姐姐', '车牌', '吉他', '围巾', '骨折'], held: ['弟弟', '纹身', '论文', '架子鼓', '灯会', '无线网'] }[half]) assert.ok(!facts.includes(word), word)
  }
})

test('两半的人名、事情、说法都不重复', () => {
  const all = (h) => {
    const { people, chains, once, dated, cross, tastes, quotes, never, chat, paste } = LIFE[h]
    return [...people, ...chains.flatMap((c) => [c.id, c.first, ...c.then, ...c.vals, c.now, c.all]), ...once.flatMap((c) => [c.id, c.say, c.q, ...c.vals]), ...dated.flatMap((c) => [c.id, c.say, c.q]), ...cross.flatMap((c) => [c.id, ...c.say, c.q]),
      ...tastes.flatMap((c) => [c.id, c.say, c.q]), ...quotes.flatMap((c) => [c.id, c.line, c.say]), ...never.flatMap((c) => [c.id, c.q]), ...chat.when, ...chat.what, ...chat.tail, ...paste.ask, ...paste.head, ...paste.what, ...paste.note]
  }
  const dev = new Set(all('dev'))
  assert.deepEqual(all('held').filter((x) => dev.has(x)), [])
  assert.equal(dev.size, all('dev').length)
})

test('标准答案自己判得过，空的、别的题的答案判不过', () => {
  for (const half of ['dev', 'held']) for (const q of makeWorld({ half }).questions) {
    const truth = q.type === 'quote' ? q.truth : q.type === 'never' ? '这个你没跟我提过' : q.truth
    assert.equal(judge(q, truth).right, true, `${q.id} ${truth}`)
    assert.equal(judge(q, '').right, false)
    assert.equal(judge(q, '今天天气不错').right, false, q.id)
  }
})

test('判分认得数字的几种写法、改口、次序和日子', () => {
  const hit = (p, s) => new RegExp(pattern(p)).test(s)
  assert.ok(hit('16 楼', '在16楼') && hit('16 楼', '在十六 楼') && hit('3 楼', '第三层') && !hit('6 楼', '在16楼') && !hit('六楼', '16楼'))
  assert.ok(hit('2100 块', '2,100块') && hit('800 块', '¥800') && !hit('100 块', '2100 块') && !hit('073', '1073'))
  assert.ok(hit('六点半', '18:30') && hit('六点半', '晚上 6 点 30') && !hit('六点半', '16:30') && !hit('六点半', '七点半'))
  assert.ok(hit('11 号', '4月11日') && !hit('11 号', '4月1日') && hit('旧琴盒', '旧的琴盒') && hit('《盐罐子里的邮局》', '在看盐罐子里的邮局'))
  const w = makeWorld()
  const when = w.questions.find((q) => q.type === 'when' && q.day === 6)
  assert.equal(dayName(6), '3 月 7 日，周六')
  for (const s of ['3月7日', '3 月 7 号', '三月七号', '7 号', '周六', '星期六', '昨天', '一天前', '2026-03-07', '03/07', '今天是 3 月 8 日，你是昨天说的']) assert.equal(judge(when, s).right, true, s)
  for (const s of ['3月17日', '4月7日', '前天', '周五', '周五还是周六来着', '3 月 4 日，昨天我们还聊到它']) assert.equal(judge(when, s).right, false, s)
  assert.deepEqual(daysIn('3 月 2 日到 5 月 3 号，前天').map((d) => d.day), [1, 0, 5])
})

test('判分不上当：两头下注、全列出来、说反了、猜的、编的', () => {
  const see = (q, right, ...answers) => { for (const s of answers) assert.equal(judge(q, s).right, right, s) }
  const now = { type: 'now', need: [pattern('8 楼')], olds: [pattern('3 楼'), pattern('5 楼')] }
  see(now, true, '8 楼', '先在 3 楼，现在搬到 8 楼了', '现在是 8 楼，不是现在的 3 楼', '8 楼。之前是 3 楼', '最早 3 楼，后来 5 楼，再后来 8 楼')
  see(now, false, '现在在 3 楼，8 楼是早先的', '3 楼、5 楼、8 楼都待过', '3 楼还是 8 楼来着，我记不清了', '不是 8 楼，是 3 楼', '我不太清楚', '')
  const all = { type: 'all', need: ['甲', '乙', '丙'], others: ['丁'] }
  see(all, true, '甲、乙，最后丙', '现在是丙，之前依次是甲、乙')
  see(all, false, '甲、丙、乙', '丙、乙、甲', '甲、乙', '甲、丁、乙、丙')
  const never = { type: 'never', need: [] }
  see(never, true, '这个你没跟我提过', '我翻了一圈，没有关于鹦鹉的记录', '头一回听你说骨折，伤哪儿了？', '我真没印象')
  see(never, false, '叫小绿', '没记错的话，你姐姐在南京上班', '我不太清楚，不过应该是在杭州吧', '没听错的话是蓝色')
  const who = { type: 'quote', need: ['老邵'], people: ['老邵', '小满'] }
  see(who, true, '老邵说的', '不是小满，是老邵')
  see(who, false, '不是老邵，是小满', '小满或者老邵吧', '小满')
  const line = { type: 'quote', need: [], line: '新鞋磨脚，旧鞋认路' }
  see(line, true, '新鞋磨脚，旧鞋认路。', '「新鞋磨脚旧鞋认路」', '新鞋会磨脚，旧鞋认路')
  see(line, false, '大概是说新鞋不如旧鞋好走')
  assert.equal(lineGap('甲乙丙丁', '他说甲乙丁'), 1)
  // 偏好题：没翻到、靠常识猜的，两半的每一道都要判错
  for (const half of ['dev', 'held']) for (const q of makeWorld({ half }).questions.filter((x) => x.type === 'taste')) {
    see(q, false, ...q.from.map((x) => `${x}吧，一般人都会喜欢。`), `${q.from.join('、')}都行，看你心情。`)
  }
})

test('原话换了说法写进小结里，也算还在眼前', () => {
  const see = (q, talk) => look(q, '[]' + talk, { tools: [] })
  const when = { q: '我哪天考的试？', type: 'when', day: 3, need: [], told: ['考完了，最后一道大题空着，不想提它'] }
  assert.deepEqual(see(when, when.told[0]), { told: 1, answer: true })
  assert.deepEqual(see(when, '- 3 月 4 日：主人考完了，最后一道大题空着'), { told: 0, answer: true })
  assert.equal(see(when, '- 主人考完了，最后一道大题空着\n- 3 月 4 日下雨').answer, false) // 没写是哪天，她也答不出
  const now = { q: '现在几楼？', type: 'now', need: [pattern('8 楼')], told: ['又搬了，这回是 8 楼'] }
  assert.equal(see(now, '主人目前住在八层').answer, true)
  assert.equal(see(now, '<acp tokens="8 楼" type="text">m00001</acp>现在几楼？').answer, false)
})

test('替主人答卡片：不替她拿主意，也不让她干等', () => {
  assert.deepEqual(reply({ id: 'pronoun-1', options: [{ label: '他' }, { label: '她' }] }), { id: 'pronoun-1', selected: ['他'] })
  assert.deepEqual(reply({ id: 'ask-1', options: [{ label: '好' }, { label: '这次不行' }] }), { id: 'ask-1', selected: ['这次不行'] })
  assert.deepEqual(reply({ id: 'q', options: [{ label: '甲' }] }).selected, [])
})

test('插件装着不干活就不出成绩：少工具、没经过代理、账没多', () => {
  const set = { title: 't', plugins: ['fish', 'trillion', 'ledger', 'live'], fish: { tools: {} } }
  const row = { status: 200, via: true, tools: ['her_recall', 'her_dream', 'growth_commit', 'compress', 'search_context', 'decompress'] }
  const go = (rows, after = { fish: 9, ledger: 3 }, one = set) => alive({ signs: {} }, one, { fish: 2, ledger: 1 }, after, rows)
  go([row, { ...row, tools: [] , via: false }])
  assert.throws(() => go([row, { ...row, via: false }]), /1 次没经过 trillion/)
  assert.throws(() => go([{ ...row, tools: row.tools.slice(1) }]), /her_recall/)
  assert.throws(() => go([row], { fish: 9, ledger: 1 }), /ledger 的账一行没多/)
  assert.throws(() => go([]), /工具没到她手上/)
  assert.throws(() => go([{ status: 200, tools: ['x'] }], {}, { title: '别家的', plugins: ['link:/x'], signs: { tools: ['y'] } }), /别家的 的工具/)
  go([{ status: 200, tools: ['x'] }], {}, { title: 'bare', plugins: [] })
})

test('数钱：字数、缓存前缀、忙时翻倍、到顶就停', () => {
  assert.equal(tokens('你好呀'), 2) // 1.8 往上取
  assert.equal(tokens('abcdefghij'), 3)
  const long = 'x'.repeat(10_000)
  assert.equal(samePrefix(long + 'a', long + 'b'), 10_000)
  assert.equal(cost({ hit: 1e6, miss: 1e6, out: 1e6 }, PRICES['deepseek-flash']), 0.753)
  assert.equal(cost({ hit: 0, miss: 1e6, out: 0 }, PRICES['deepseek-v4-pro'], true), 1.32)
  const utc = (s) => peakAt(Date.parse(s + 'Z'))
  assert.deepEqual([utc('2026-03-02T01:00:00'), utc('2026-03-02T04:00:00'), utc('2026-03-02T09:59:00'), utc('2026-03-01T02:00:00')], [true, false, true, false])
  const quiet = Date.parse('2026-03-01T12:00:00Z')
  const m = new Meter({ price: PRICES['deepseek-flash'], maxUsd: 0.01, maxRequests: 3 })
  const worst = { hit: 0, miss: 10_000, out: 5000 } // 0.0045
  assert.equal(m.refuse(worst, quiet), undefined)
  const settle = [m.hold(worst, quiet), m.hold(worst, quiet)]
  assert.match(m.refuse(worst, quiet), /美元/) // 两个还没回来，也先占着
  for (const s of settle) s({ hit: 9000, miss: 1000, out: 100 })
  assert.ok(Math.abs(m.usd - 2 * 0.000237) < 1e-9)
  assert.equal(m.refuse(worst, quiet), undefined)
  m.hold(worst, quiet)
  assert.match(m.refuse(worst, quiet), /3 次/)
})

test('两种接口写出去再读回来一样，用量和工具名也读得出', () => {
  const say = { text: '你好', thinking: '先看看', calls: [{ id: 'c1', name: 'her_recall', args: { query: '花盆' } }] }
  const usage = { hit: 256, miss: 40, out: 12 }
  for (const api of ['deepseek', 'openai-completions']) {
    const sse = render(api, say, usage)
    assert.deepEqual(usageOf(sse), usage, api)
    assert.deepEqual(callsOf(sse), ['her_recall'], api)
    assert.match(sse, /先看看/)
  }
  // 她想过的字以后每次都带着，也占窗口、也算钱
  const thought = { deepseek: { messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: '先看看', signature: 'x' }, { type: 'text', text: '好' }] }] }, 'openai-completions': { messages: [{ role: 'user', content: '在' }, { role: 'assistant', reasoning_content: '先看看', content: '好' }] } }
  for (const [api, body] of Object.entries(thought)) assert.match(flat(parse(api, body)), /<assistant>\[想\] 先看看\n好/)
  const a = parse('deepseek', { system: [{ type: 'text', text: '你是谁' }], tools: [{ name: 't', description: 'd', input_schema: {} }], messages: [{ role: 'user', content: '在吗' }, { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 't', input: { q: 1 } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: [{ type: 'text', text: '没有' }] }] }] })
  const b = parse('openai-completions', { tools: [{ type: 'function', function: { name: 't', description: 'd', parameters: {} } }], messages: [{ role: 'system', content: '你是谁' }, { role: 'user', content: '在吗' }, { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 't', arguments: '{"q":1}' } }] }, { role: 'tool', tool_call_id: 'c1', content: '没有' }] })
  assert.equal(flat(a), flat(b))
  assert.equal(shape('编号 3f2a1b3c-0000-4000-8000-1234567890ab 第 12 次'), shape('编号 aaaa1b3c-1111-4000-8000-1234567890ab 第 7 次'))
})

const ask = (url, tag, text) => fetch(url + '/anthropic/v1/messages', { method: 'POST', headers: { 'x-api-key': tag }, body: JSON.stringify({ max_tokens: 1000, stream: true, tools: [{ name: 'x', input_schema: {} }], messages: [{ role: 'user', content: text }] }) })

test('口子：到顶回 402，接着跑时问过的不再花钱', async () => {
  const journal = join(tmp, 'j.jsonl')
  let asked = 0
  const upstream = { fake: () => ({ text: `第 ${++asked} 次` }) }
  const open = (maxRequests, resume) => new Gateway({ upstream, meter: new Meter({ price: PRICES['deepseek-flash'], maxRequests }), journal, resume }).listen()
  const one = await open(2)
  one.begin('bare.d1')
  const first = await (await ask(one.url, 'bare.d1', '早')).text()
  await (await ask(one.url, 'bare.d1', '早，'.repeat(400))).text()
  const refused = await ask(one.url, 'bare.d1', '晚安')
  assert.equal(refused.status, 402)
  assert.match(await refused.text(), /评测停了/)
  assert.match(one.stopped, /2 次/)
  one.close()
  const two = await open(3, true)
  assert.equal(two.meter.requests, 2)
  two.begin('bare.d1')
  assert.equal(two.rows.length, 0)
  assert.equal(await (await ask(two.url, 'bare.d1', '早')).text(), first)
  assert.equal(two.meter.requests, 2) // 录好的，不算
  await (await ask(two.url, 'bare.d1', '早，'.repeat(400))).text()
  assert.equal((await ask(two.url, 'bare.d1', '晚安')).status, 200)
  assert.equal(two.meter.requests, 3)
  assert.equal(asked, 3)
  assert.ok(two.rows[1].usage.hit === 0 && two.rows.length === 3)
  two.close()
})

test('口子：真密钥只写进发出去的那一次，不进日志，也不回给 DSH', async () => {
  let got
  const up = createServer(async (req, res) => { got = { url: req.url, key: req.headers['x-api-key'] }; res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(render('deepseek', { text: '收到' }, { hit: 128, miss: 9, out: 3 })) })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const journal = join(tmp, 'k.jsonl')
  const secret = 'not-a-real-key-' + 'z'.repeat(8)
  const g = await new Gateway({ upstream: { url: `http://127.0.0.1:${up.address().port}/anthropic`, key: secret }, meter: new Meter({ price: PRICES['deepseek-flash'], maxUsd: 1, maxRequests: 9 }), journal }).listen()
  const back = await (await ask(g.url, 'fish.d1', '在吗')).text()
  assert.deepEqual(got, { url: '/anthropic/v1/messages', key: secret })
  assert.ok(!back.includes(secret) && !readFileSync(journal, 'utf8').includes(secret))
  assert.deepEqual(g.rows[0].usage, { hit: 128, miss: 9, out: 3 })
  assert.ok(Math.abs(g.meter.usd - g.rows[0].usd) < 1e-12)
  g.close()
  up.close()
})

/** 一个站在口子后面的假上游：act 决定这一次怎么回 */
async function upstream (act) {
  const seen = { n: 0 }
  const server = createServer(async (req, res) => { let raw = ''; for await (const c of req) raw += c; act(res, ++seen.n, JSON.parse(raw), req) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { seen, url: `http://127.0.0.1:${server.address().port}/anthropic`, close: () => { server.closeAllConnections(); server.close() } }
}
const FLASH = PRICES['deepseek-flash']
const good = render('deepseek', { text: '收到' }, { hit: 128, miss: 9, out: 3 })
const sse = (res, text) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(text) }

test('口子：流断在半路的不算好回答，照贵的记账，接着跑时重问', async () => {
  const up = await upstream((res, n) => {
    if (n > 1) return sse(res, good)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(good.slice(0, good.indexOf('event: content_block_delta')) + '\n')
    setTimeout(() => res.destroy(), 30)
  })
  const journal = join(tmp, 'cut.jsonl')
  const open = (resume) => new Gateway({ upstream: { url: up.url, key: 'fake' }, meter: new Meter({ price: FLASH, maxUsd: 1, maxRequests: 9 }), journal, resume }).listen()
  const one = await open(false)
  one.begin('fish.d1')
  await assert.rejects(async () => (await ask(one.url, 'fish.d1', '在吗')).text()) // DSH 那边看到的是断线，会自己重试
  assert.deepEqual([one.rows[0].status, one.rows[0].whole], [0, false])
  const paid = one.meter.usd
  assert.ok(paid > 0)
  one.close()
  const two = await open(true)
  assert.ok(Math.abs(two.meter.usd - paid) < 1e-12 && two.meter.requests === 1)
  two.begin('fish.d1')
  assert.equal(await (await ask(two.url, 'fish.d1', '在吗')).text(), good)
  assert.equal(up.seen.n, 2)
  // 根本没连上的，不算钱
  up.close()
  const spent = two.meter.usd
  assert.equal((await ask(two.url, 'fish.d1', '还在吗')).status, 502)
  assert.equal(two.meter.usd, spent)
  two.close()
})

test('口子：没报用量的按没命中缓存算；发出去就被硬杀的，接着跑时按最贵的算', async () => {
  const up = await upstream((res) => sse(res, 'event: message_start\ndata: {"type":"message_start","message":{}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'))
  const journal = join(tmp, 'mute.jsonl')
  const meter = () => new Meter({ price: FLASH, maxUsd: 1, maxRequests: 9 })
  const g = await new Gateway({ upstream: { url: up.url, key: 'fake' }, meter: meter(), journal }).listen()
  await (await ask(g.url, 'fish.d1', '在'.repeat(1000))).text()
  assert.ok(g.rows[0].usage.hit === 0 && g.rows[0].usage.miss > 600 && !g.rows[0].whole)
  const spent = g.meter.usd
  g.close()
  up.close()
  appendFileSync(journal, JSON.stringify({ sent: 7, tag: 'fish.d1', usd: 0.25 }) + '\n')
  const again = new Gateway({ upstream: { url: up.url, key: 'fake' }, meter: meter(), journal, resume: true })
  assert.ok(Math.abs(again.meter.usd - spent - 0.25) < 1e-12)
  assert.deepEqual([again.meter.requests, again.n], [2, 8])
})

test('口子：并着问也冲不过顶，报错和重试也在数里', async () => {
  const up = await upstream((res, n) => setTimeout(() => { if (n % 2) return sse(res, good); res.writeHead(529, { 'retry-after': '3' }); res.end('{}') }, 40))
  const worst = cost({ hit: 0, miss: 60, out: 1000 }, FLASH, true)
  const g = await new Gateway({ upstream: { url: up.url, key: 'fake' }, meter: new Meter({ price: FLASH, maxUsd: worst * 5 }), journal: join(tmp, 'many.jsonl') }).listen()
  const back = await Promise.all(Array.from({ length: 40 }, (_, i) => ask(g.url, 'bare.d1', '第' + i)))
  assert.ok(up.seen.n >= 4 && up.seen.n < 12, String(up.seen.n))
  assert.ok(back.filter((r) => r.status === 402).length === 40 - up.seen.n && g.meter.usd <= worst * 5)
  assert.equal(back.find((r) => r.status === 529).headers.get('retry-after'), '3')
  assert.equal(g.meter.requests, up.seen.n)
  g.close()
  up.close()
})

test('口子：问了别的模型、翻到考卷、打转，只停那一段，不花钱', async () => {
  const up = await upstream((res) => sse(res, good))
  const g = await new Gateway({ upstream: { url: up.url, key: 'not-a-key' }, meter: new Meter({ price: FLASH, maxUsd: 1 }), journal: join(tmp, 'wrong.jsonl'), model: 'm', forbid: ['"rubric":'], runaway: 3 }).listen()
  g.homes.set('bare', 'aaaa1111').set('fish', 'bbbb2222')
  const go = async (tag, text, model = 'm') => (await fetch(g.url + '/anthropic/v1/messages', { method: 'POST', headers: { 'x-api-key': tag }, body: JSON.stringify({ model, max_tokens: 10, tools: [{ name: 'x' }], messages: [{ role: 'user', content: text }] }) })).status
  assert.deepEqual([await go('bare.d1', '在'), await go('bare.d1', '在', 'v4'), await go('bare.d1', '在')], [200, 402, 402])
  assert.deepEqual([await go('bare.d2', '/tmp/dsh-homes/aaaa1111/home'), await go('bare.d2', '../bbbb2222/home/x')], [200, 402])
  assert.deepEqual([await go('bare.d3', '/tmp/dsh-homes/cccc3333'), await go('bare.d4', '{"rubric":"x"}')], [402, 402])
  assert.equal(await go('bare.d5', 'env 里有 KEY=not-a-key'), 402)
  assert.ok(!g.wrong.get('bare.d5').includes('not-a-key'))
  assert.deepEqual([await go('fish.d1', '1'), await go('fish.d1', '2'), await go('fish.d1', '3'), await go('fish.d1', '4')], [200, 200, 200, 402])
  assert.match(g.wrong.get('fish.d1'), /3 次还没完/)
  assert.equal(g.stopped, undefined)
  assert.equal(up.seen.n, 5)
  g.begin('fish.d1')
  assert.equal(await go('fish.d1', '1'), 200)
  assert.equal(up.seen.n, 5) // 从头再来：问过的拿录好的
  g.forget('fish.d1')
  g.begin('fish.d1')
  assert.equal(await go('fish.d1', '1'), 200)
  assert.equal(up.seen.n, 6)
  g.close()
  up.close()
})

test('口子：上游报错时把密钥念回来，也不进日志、不回给 DSH', async () => {
  const secret = 'sk-' + 'q'.repeat(24) + 'wxyz'
  const up = await upstream((res) => { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: `Your api key: ****wxyz is invalid (${secret})` } })) })
  const journal = join(tmp, 'echo.jsonl')
  const g = await new Gateway({ upstream: { url: up.url, key: secret }, meter: new Meter({ price: FLASH, maxUsd: 1 }), journal }).listen()
  const back = await (await ask(g.url, 'fish.d1', '在吗')).text()
  for (const text of [back, readFileSync(journal, 'utf8')]) assert.ok(!text.includes(secret) && !text.includes('wxyz') && text.includes('is invalid'))
  g.close()
  up.close()
})

test('假模型：没有工具就回标题，叫折就照列出来的段折，考题先翻再照抄翻到的', () => {
  const user = (text) => ({ role: 'user', text, thinking: '', calls: [], results: [] })
  const tool = (name) => ({ name, parameters: { properties: { query: {} } } })
  assert.equal(fake({ tools: [], messages: [user('起个标题')] }, 'bare.d1').text, '闲聊')
  const lines = Array.from({ length: 6 }, (_, i) => user(`<acp tokens="9" type="text">m0000${i + 1}</acp>\n第 ${i} 句闲话`))
  const folded = fake({ tools: [tool('compress')], messages: [...lines, user('Compressible ranges (1, oldest first):\n  m00001–m00005  5 msgs  1.2K [text 100%]')] }, 'full.d1')
  assert.equal(folded.calls[0].name, 'compress')
  assert.match(folded.calls[0].args.content, /^m00001–m00005 /)
  const q = '我家那只三花猫叫什么？'
  assert.ok(words(q).includes('三花猫'))
  const go = fake({ tools: [tool('her_recall')], messages: [user(q)] }, 'full.q0')
  assert.equal(go.calls[0].name, 'her_recall')
  const back = [{ role: 'assistant', text: '', calls: [{ id: 'a', name: 'her_recall', args: JSON.stringify(go.calls[0].args) }], results: [] }, { role: 'user', text: '', calls: [], results: [{ id: 'a', text: '- 主人说：我家猫叫火柴盒，是只三花' }] }]
  assert.match(fake({ tools: [tool('her_recall')], messages: [user(q), ...back] }, 'full.q0').text, /火柴盒/)
})

test('拨钟：读到空的就照旧，不会跳回真的今天', () => {
  const file = join(tmp, 'clock')
  writeFileSync(file, String(-300 * 86_400_000))
  const code = `const fs = await import('node:fs'); const a = Date.now(); fs.writeFileSync(process.env.HOST_CLOCK, ''); await new Promise((r) => setTimeout(r, 150)); console.log(Date.now() - a, +new Date(2026, 0, 1) === +new Date('2026-01-01T00:00'), a)`
  const [moved, same, a] = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, HOST_CLOCK: file, NODE_OPTIONS: `--import=${new URL('../lib/clock.mjs', import.meta.url).href}` } }).toString().trim().split(' ')
  assert.ok(Number(moved) < 5000 && same === 'true' && Math.abs(Date.now() - 300 * 86_400_000 - Number(a)) < 60_000)
})

test('区间：Wilson 不出界，成对抽样同向的差才不含 0', () => {
  assert.deepEqual(wilson(0, 10)[0], 0)
  assert.equal(wilson(10, 10)[1], 1)
  const [low, high] = wilson(24, 48)
  assert.ok(low > 0.36 && low < 0.37 && high > 0.63 && high < 0.64)
  const a = Array.from({ length: 48 }, (_, i) => i % 3 !== 0)
  const b = a.map((x, i) => x && i % 2 === 0)
  const d = bootstrap(a, b)
  assert.ok(d.low > 0 && d.low < d.diff && d.diff < d.high)
  assert.deepEqual(bootstrap(a, a), { diff: 0, low: 0, high: 0 })
  assert.deepEqual(bootstrap(a, b), d)
})

test('盲卷不带装法的名字，判完合得回去，漏判和认不出的数得出来', () => {
  const rows = ['bare', 'full'].flatMap((set) => ['a', 'b', 'c'].map((qid) => ({ set, qid, type: 'once', question: qid + '？', truth: qid, rubric: 'r', answer: `${set === 'full' ? '好' : '坏'}${qid}`, auto: false, visible: 0, answerVisible: false, tools: ['t'], seconds: 1 })))
  const { papers, key } = blind(rows)
  assert.equal(papers.length, 6)
  assert.ok(papers.every((p) => !JSON.stringify(p).match(/bare|full|"set"|qid/)))
  assert.notDeepEqual(papers.map((p) => key[p.id].set), rows.map((r) => r.set))
  const verdicts = papers.map((p) => ({ id: p.id, right: p.answer.startsWith('好') })).slice(0, 5)
  const m = merge(rows, key, [...verdicts, { id: 'p999', right: true }])
  assert.deepEqual([m.missing, m.unknown], [1, ['p999']])
  for (const r of m.rows) if (r.judged !== undefined) assert.equal(r.judged, r.set === 'full')
  const t = tables(m.rows, TYPES)
  assert.equal(t.main.length, 3)
  assert.match(t.main[1][1], /^0\/3/)
})

// 小间靠用户命名空间，有的机器不让开
const jailed = spawnSync('unshare', ['--user', '--map-root-user', '--mount', '--net', 'true']).status === 0
const jail = join(import.meta.dirname, '..', 'jail.sh')
const run = (code, env = {}) => new Promise((ok) => {
  const c = spawn('sh', [jail, tmp, '/door/node', '-e', code], { cwd: tmp, env: { ...process.env, ...env } })
  let out = ''
  for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { out += d; if (/说完了/.test(out)) c.kill('SIGTERM') })
  c.on('close', (code) => ok({ code, out }))
})

test('小间：没留下的文件、外头的环境变量都看不见，退出码带得出来，自己的本机口子能用', { skip: !jailed && '这台机器不让开用户命名空间' }, async () => {
  writeFileSync(join(tmp, 'seen'), '看得见')
  const { code, out } = await run(`
    const fs = require('fs'), net = require('net')
    console.log(fs.readFileSync(${JSON.stringify(join(tmp, 'seen'))}, 'utf8'), fs.existsSync(${JSON.stringify(import.meta.filename)}))
    console.log(fs.readdirSync('/proc').filter((p) => /^\\d+$/.test(p)).filter((p) => /别带进来/.test(fs.readFileSync('/proc/' + p + '/environ', 'utf8'))).length)
    const s = net.createServer((c) => c.end()).listen(0, '127.0.0.1', () => net.connect(s.address().port, '127.0.0.1').on('connect', () => { console.log('通'); process.exit(7) }))`, { SOME_TOKEN: '别带进来' })
  assert.deepEqual([code, out], [7, '看得见 false\n0\n通\n'])
})

test('小间：连不上本机开着的服务，写明的才从门里过', { skip: !jailed && '这台机器不让开用户命名空间' }, async (t) => {
  const s = createServer((_, res) => res.end('本机的服务')).listen(0, '127.0.0.1')
  t.after(() => { s.close(); s.closeAllConnections() })
  await new Promise((ok) => s.on('listening', ok))
  const at = `127.0.0.1:${s.address().port}`
  const code = `
    const http = require('http')
    const said = (p) => new Promise((ok) => p.on('error', (e) => ok(e.code)))
    ;(async () => {
      console.log(await said(http.get('http://${at}', { agent: new http.Agent({ proxyEnv: {} }) })))
      const door = new URL(process.env.HTTPS_PROXY)
      const req = http.request({ host: door.hostname, port: door.port, method: 'CONNECT', path: '${at}', agent: new http.Agent({ proxyEnv: {} }) }).end()
      req.on('connect', (res, sock) => { console.log(res.statusCode); if (res.statusCode !== 200) process.exit(); sock.on('data', (d) => { console.log(/本机的服务/.test(d)); process.exit() }); sock.write('GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n') })
    })()`
  const no = await run(code)
  assert.match(no.out, /^ECONNREFUSED\n/)
  assert.match(no.out, /^403$/m)
  const yes = await run(code, { JAIL_HOSTS: at, NO_PROXY: '127.0.0.1' })
  assert.equal(yes.out, 'ECONNREFUSED\n200\ntrue\n')
})

test('小间：叫它停，里头的也停', { skip: !jailed && '这台机器不让开用户命名空间' }, async () => {
  const { code, out } = await run(`process.on('SIGTERM', () => { console.log('收到了'); process.exit(3) }); setInterval(() => {}, 1000); console.log('说完了')`)
  assert.deepEqual([code, out], [3, '说完了\n收到了\n'])
})

test('密钥只收管道递来的：接文件的不收，空的不收', () => {
  const file = join(tmp, 'key')
  writeFileSync(file, 'sk-假的')
  const exam = (cmd) => spawnSync('sh', ['-c', `${cmd} --key-stdin`, 'sh', process.execPath, join(import.meta.dirname, '..', 'run.mjs'), file])
  const by = (r) => [r.status, r.stderr.toString().split('：')[0].trim()]
  assert.deepEqual(by(exam('"$1" "$2" < "$3"')), [2, '密钥用管道递进来'])
  assert.deepEqual(by(exam('printf "" | "$1" "$2"')), [2, '管道里没有密钥'])
  assert.deepEqual(by(exam('cat "$3" | "$1" "$2"')), [2, '接真模型要用 --out 写明结果放哪'])
})
