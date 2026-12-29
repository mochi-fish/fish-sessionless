import { test } from 'node:test'
import { syncBuiltinESMExports } from 'node:module'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as api from '../bot.mjs'
import { changeGroup, groupTarget, groupsFor } from '../groups.mjs'
import { beginPair } from '../pair.mjs'
import { telegramTool } from '../operations.mjs'
import { incoming, listen, replyContext } from '../index.mjs'

const { botApi, bindOwner, BotError } = api

function directory(t) {
  const path = mkdtempSync(join(tmpdir(), 'telegram-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

const bot = { id: 10001, is_bot: true, username: 'TestBot' }
const account = { bot: bot.id, owner: 10002, offset: 1 }
const pm = { chat: { type: 'private', id: account.owner }, from: { id: account.owner } }
const group = { chat: { type: 'supergroup', id: -10003 }, from: { id: 10004, first_name: '甲' } }
const mention = { type: 'mention', offset: 3, length: 8 }
const photo = { photo: [{ file_id: 'small' }, { file_id: 'full' }] }
const sticker = { file_unique_id: 'stable', file_id: 'resend' }

test('白名单访客不经主人通道，不继承看图开关，旧桥不接收；可按原地址回复', async t => {
  const guest = { chat: { type: 'private', id: 10004 }, from: { id: 10004, first_name: '甲' } }
  const messages = [
    { ...guest, text: '/start' }, { ...guest, text: '转发', forward_origin: {} },
    { ...guest, from: { id: 10005 }, text: '错配' },
    { chat: { type: 'private', id: 10005 }, from: { id: 10005 }, text: '名单外' },
    { ...guest, ...photo, caption: '你好', message_id: 7 }, { ...pm, text: '主人' },
  ]
  for (const modern of [true, false]) {
    const controller = new AbortController()
    const received = []
    let adapter
    async function call(method, body) {
      if (method === 'getMe') return bot
      if (method === 'getUpdates') {
        if (body.offset > 1) { controller.abort(); return [] }
        return messages.map((message, i) => ({ update_id: i + 1, message }))
      }
      assert.equal(method, 'sendMessage')
      assert.deepEqual(body, { chat_id: 10004, text: '在', reply_parameters: { message_id: 7 } })
      return { message_id: 8, chat: { id: body.chat_id } }
    }
    await listen({ ...account, guests: [10004], images: true }, call, api => {
      adapter = api
      return {
        ready: () => true, close() {}, receive: text => received.push(text),
        receiveGuest: modern ? (text, id, who, context) => received.push([text, id, who, context.id]) : undefined,
      }
    }, controller.signal, directory(t))
    assert.deepEqual(received, modern ? [['〔Telegram 照片〕\n你好（未附画面）', '10004', '甲', 7], '主人'] : ['主人'])
    assert.deepEqual(await adapter.send('private:10004', '在', { replyTo: '7' }), ['8'])
    assert.equal(adapter.messageKey('private:10004', 7), adapter.messageKey('10004', 7))
    assert.notEqual(adapter.messageKey('private:10004', 7), adapter.messageKey('private:10005', 7))
  }
})

test('配对只认本人私聊里这次的 /start，已有 webhook 时不接管', async () => {
  const request = { ...pm, text: '/start test' }
  for (const message of [{ ...group, text: request.text }, { ...request, via_bot: bot },
    { ...request, forward_origin: {} }, { ...request, from: bot }, { ...request, sender_chat: group.chat }]) {
    assert.equal(bindOwner({ message }, 'test'), undefined)
  }
  let code
  const mock = async method => {
    if (method === 'getMe') return bot
    if (method === 'getWebhookInfo') return { url: '' }
    assert.equal(method, 'getUpdates')
    return [{ update_id: 1, message: request }, { update_id: 2, message: { ...pm, text: '/start ' + code } }]
  }
  const pair = await beginPair(mock)
  const link = new URL(pair.link)
  code = link.searchParams.get('start')
  assert.equal(link.pathname, '/TestBot')
  assert.deepEqual(await pair.wait(), { ...account, offset: 3, username: bot.username })
  await assert.rejects(beginPair(async m => m === 'getMe' ? bot : { url: 'https://example.invalid' }), /webhook/)
})

test('白名单只收群成员点名和回复，保留话题与原作者', async t => {
  const dir = directory(t)
  assert.equal(groupTarget('https://t.me/example/'), '@example')
  assert.equal(groupTarget('17'), -(10 ** 12 + 17))
  assert.equal(groupTarget('-10003'), -10003)
  const room = group.chat
  const get = async method => method === 'getChat' ? room : { status: 'member' }
  await assert.rejects(changeGroup(async () => ({ type: 'private' }), bot.id, 'add', '@example', dir))
  const ids = await changeGroup(get, bot.id, 'add', '@example', dir)
  assert.deepEqual(groupsFor(dir, bot.id + 1), [])
  const msg = { ...group, ...photo, caption: '😺 @TestBOT 看', caption_entities: [mention], is_topic_message: true, message_thread_id: 17 }
  assert.equal(incoming(msg, account.owner, [], bot), undefined)
  assert.equal(incoming({ ...msg, caption_entities: [] }, account.owner, ids, bot), undefined)
  assert.equal(incoming({ ...msg, from: bot }, account.owner, ids, bot), undefined)
  assert.equal(incoming(msg, account.owner, ids, bot).group.chat, '-10003:17')
  assert.ok(incoming({ ...group, sticker, reply_to_message: { from: bot } }, account.owner, ids, bot))
  assert.equal(incoming({ ...group, sticker, reply_to_message: { from: bot, forum_topic_created: {} } }, account.owner, ids, bot), undefined)
  assert.equal(incoming({ ...pm, from: { id: 10004 }, text: 'hello' }, account.owner), undefined)
  const context = replyContext({ message_id: 21, quote: { text: '节选' }, reply_to_message: {
    from: group.from, message_id: 20, text: '原文未选中部分', sticker,
  } }, account.owner, bot.id)
  assert.match(context.quote, /甲 · 编号 20.*\n> .*贴纸.*节选/)
  assert.doesNotMatch(context.quote, /未选中/)
  assert.equal(context.foreign, true)
  const external = replyContext({ external_reply: { origin: { sender_user_name: '乙' } } }, account.owner, bot.id)
  assert.equal(external.foreign, true)
  assert.match(external.quote, /外部引用 · 乙/)
  await changeGroup(get, bot.id, 'remove', room.id, dir)
  assert.deepEqual(groupsFor(dir, bot.id), [])
})

test('按私聊和群聊的开关分别取图，引用图有出处，只有接收成功才推进游标', async t => {
  const dir = directory(t)
  const config = { ...account, images: false, groupImages: true }
  writeFileSync(join(dir, 'groups.json'), JSON.stringify({ bot: bot.id, ids: [group.chat.id] }))
  const rows = [
    { ...pm, ...photo, caption: '风筝' },
    { ...group, ...photo },
    { ...group, ...photo, reply_to_message: { from: bot, sticker, message_id: 8 } },
    { ...pm, sticker },
  ].map((message, i) => ({ update_id: i + 1, message: { ...message, message_id: i + 30 } }))
  const cursor = () => JSON.parse(readFileSync(join(dir, 'cursor.json'))).offset
  const downloads = [], received = [], sent = []
  const request = async (method, params) => {
    if (method === 'getMe') return bot
    if (method === 'getUpdates') {
      assert.deepEqual(params.allowed_updates, ['message'])
      if (params.offset === 5) { controller.abort(); return [] }
      return rows.filter(row => row.update_id >= params.offset)
    }
    sent.push({ method, params })
    return { message_id: 33, chat: { id: params.chat_id } }
  }
  request.download = async file => {
    downloads.push(file.file_id)
    return Buffer.from(file.file_id === 'resend' ? 'RIFF0000WEBPVP8 ' : 'ffd8ffe0', file.file_id === 'resend' ? 'ascii' : 'hex')
  }
  let controller = new AbortController()
  const bind = adapter => ({
    ready: () => true, close() {},
    async receive(text, visual, room, context) {
      assert.equal(adapter.messageKey('owner', 30), adapter.messageKey(account.owner, 30))
      assert.equal(adapter.messageKey('-10003:4', 30), adapter.messageKey(-10003, 30))
      assert.notEqual(adapter.messageKey('owner', 30), adapter.messageKey(-10003, 30))
      received.push({ text, visual, room, context })
      if (received.length === 2) {
        assert.equal(cursor(), 3)
        controller.abort()
        return false
      }
      if (room) {
        await adapter.send(room.chat, '回复', { replyTo: context.id })
        await adapter.sticker('owner', context.quote.match(/tg-sticker-[a-f0-9]+/)[0])
      }
      return true
    },
  })
  await assert.rejects(listen(config, request, bind, controller.signal, dir), { name: 'AbortError' })
  assert.equal(cursor(), 3)
  controller = new AbortController()
  await listen(config, request, bind, controller.signal, dir)
  assert.equal(cursor(), 5)
  assert.deepEqual(downloads, ['full', 'resend', 'full', 'resend'])
  assert.deepEqual(received.map(x => x.visual?.mediaType), [undefined, 'image/jpeg', 'image/jpeg', undefined])
  assert.deepEqual(received.map(r => r.context.original), ['风筝', undefined, undefined, undefined])
  assert.equal(received[2].context.picture.mediaType, 'image/webp')
  assert.deepEqual(sent, [
    { method: 'sendMessage', params: { chat_id: group.chat.id, text: '回复', reply_parameters: { message_id: 32 } } },
    { method: 'sendSticker', params: { chat_id: account.owner, sticker: 'resend' } },
  ])
})

test('Bot API 透传参数、上传多个文件、下载和群聊权限隔离', async t => {
  const dir = directory(t)
  const sent = []
  const call = async (method, params) => { sent.push({ method, params }); return true }
  call.download = async ({ file_id }) => Buffer.from(file_id)
  const recalled = []
  const tool = telegramTool(call, account.owner, dir, new AbortController().signal, (...args) => recalled.push(args))
  const run = args => tool.execute(args, { trusted: true })
  const room = { trusted: false, single: 'telegram:-10003:2' }
  const react = { method: 'setMessageReaction', params: { chat_id: -10003, message_id: 5 } }
  assert.ok((await tool.execute(react, room)).ok)
  assert.equal((await tool.execute(react, { trusted: false, single: 'telegram:-10004' })).ok, false)
  assert.equal((await tool.execute({ method: 'promoteChatMember', params: react.params }, room)).ok, false)
  assert.equal((await run({ method: 'setWebhook' })).ok, false)
  assert.equal((await run({ method: 'getMe/other' })).ok, false)
  assert.equal((await run({ method: 'sendDocument', files: { document: '../account.json' } })).ok, false)
  assert.equal(sent.length, 1)
  assert.ok((await run({ method: 'newBotMethod', params: { chat_id: 'owner', custom_field: [1, false] } })).ok)
  assert.deepEqual(sent[1].params, { chat_id: account.owner, custom_field: [1, false] })
  const media = ['one', 'two'].map(name => {
    writeFileSync(join(dir, 'files', name + '.jpg'), name)
    return { type: 'photo', media: 'attach://' + name }
  })
  assert.ok((await run({ method: 'sendMediaGroup', params: { chat_id: 'owner', media }, files: { one: 'one.jpg', two: 'two.jpg' } })).ok)
  const body = sent.at(-1).params
  assert.equal(body.get('chat_id'), String(account.owner))
  assert.deepEqual(JSON.parse(body.get('media')), media)
  assert.equal(await body.get('two').text(), 'two')
  const downloaded = await run({ method: 'downloadFile', params: { file_id: 'synthetic' } })
  assert.equal(readFileSync(JSON.parse(downloaded.message).path, 'utf8'), 'synthetic')
  const remove = { method: 'deleteMessage', params: { chat_id: -10003, message_id: 5 } }
  const sender = { ...room, ownerPostId: 5 }
  const count = sent.length
  assert.equal((await tool.execute(remove, room)).ok, false)
  assert.equal((await tool.execute(remove, { ...sender, ownerPostId: 4 })).ok, false)
  assert.equal((await tool.execute(remove, { ...sender, single: 'telegram:-10004' })).ok, false)
  assert.equal((await tool.execute({ ...remove, method: 'deleteMessages' }, sender)).ok, false)
  assert.ok((await tool.execute(remove, sender)).ok)
  assert.deepEqual(sent.slice(count), [remove])
  const noReceipt = telegramTool(async () => false, account.owner, dir, new AbortController().signal, (...args) => recalled.push(args))
  await noReceipt.execute(remove, sender)
  assert.deepEqual(recalled, [[-10003, 5]])
})

test('网络报错与 Telegram 拒绝分开处理，不将密钥带进错误或跟随重定向', async t => {
  const token = '1234:' + 'a'.repeat(32)
  const call = botApi(token)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(new URL(url).hostname, 'api.telegram.org')
    assert.equal(opts.redirect, 'error')
    ++requests
    if (requests === 1) throw new Error(url)
    return Response.json({ ok: false, error_code: 429, description: token, parameters: { retry_after: 6 } })
  })
  await assert.rejects(call('sendMessage'), err => err instanceof BotError && !err.code && !err.message.includes(token))
  assert.equal(requests, 1)
  await assert.rejects(call('getMe'), err => err.code === 429 && err.wait === 6 && !err.message.includes(token))
})

test('群相册只有一张带点名时整组都收，别人的和没点名的不收', async t => {
  const dir = directory(t)
  writeFileSync(join(dir, 'groups.json'), JSON.stringify({ bot: bot.id, ids: [group.chat.id] }))
  const named = { caption: '看这 @TestBot', caption_entities: [{ ...mention, offset: 3 }] }
  const other = { ...group, from: { id: 10005, first_name: '乙' } }
  const batches = [
    [{ ...group, ...photo, media_group_id: 'a' }, { ...group, ...photo, ...named, media_group_id: 'a' },
      { ...other, ...photo, media_group_id: 'a' }, { ...group, ...photo, media_group_id: 'b' }, { ...group, ...photo }],
    [{ ...group, ...photo, media_group_id: 'a' }],
  ]
  let id = 0
  const rows = batches.map(batch => batch.map(message => ({ update_id: ++id, message: { ...message, message_id: id } })))
  const controller = new AbortController()
  const request = async method => {
    if (method === 'getMe') return bot
    const batch = rows.shift()
    if (!batch) controller.abort()
    return batch ?? []
  }
  const received = []
  await listen({ ...account }, request, () => ({
    ready: () => true, close() {},
    async receive(text, picture, room, context) { received.push(context.id); return true },
  }), controller.signal, dir)
  assert.deepEqual(received, [1, 2, 6])
})

/** 接上一只机器人，收信挂着不动。answer(body, method) 决定每次发送的结果，给 Error 就抛；outs 是每次请求的内容 */
async function sender(t, answer, options) {
  const controller = new AbortController()
  const seen = [], outs = []
  let adapter, ready
  const polling = new Promise(r => { ready = r })
  const call = async (method, body, signal) => {
    if (method === 'getMe') return bot
    if (method === 'getUpdates') {
      ready()
      return new Promise((_, no) => signal.addEventListener('abort', () => no(new BotError()), { once: true }))
    }
    outs.push({ method, ...body })
    const result = await answer(body, method)
    if (result instanceof Error) throw result
    return result ?? { message_id: 100 + outs.length, chat: { id: body.chat_id } }
  }
  const dir = directory(t)
  writeFileSync(join(dir, 'stickers.json'), JSON.stringify({ bot: bot.id, owner: account.owner, refs: { 'tg-sticker-1': 'id' } }))
  const running = listen({ ...account, ...options }, call, a => { adapter = a; return { ready: () => true, close() {} } }, controller.signal, dir, s => seen.push(s))
  await polling
  const close = () => { controller.abort(); return running }
  t.after(close)
  return { adapter, outs, close, status: () => seen.at(-1) }
}
/** 假时钟。包里用的是 timers/promises 的具名导入，换掉以后要同步一次才生效 */
function fakeTime(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  syncBuiltinESMExports()
  t.after(() => { t.mock.timers.reset(); syncBuiltinESMExports() })
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)) }

test('长的拆成几条：按 UTF-16 数，先在空行、换行、句末断，不切坏一个字，内容不丢', () => {
  const { splitText } = api
  const bare = text => text.replace(/\s/g, '')
  const check = (text, first) => {
    const parts = splitText(text, first)
    assert.ok(parts.every((p, i) => p.trim() && p.length <= (i ? 4096 : first ?? 4096) && p.isWellFormed()))
    assert.equal(bare(parts.join('')), bare(text))
    return parts
  }
  const full = ' 开头\n\n' + '字'.repeat(4091)
  assert.equal(full.length, 4096)
  assert.deepEqual(splitText(full), [full]) // 放得下就一个字不动
  assert.deepEqual(check('字'.repeat(4097)).map(p => p.length), [4096, 1])
  assert.deepEqual(check('😺'.repeat(2049)).map(p => p.length), [4096, 2]) // 2049 个字，4098 个单位
  assert.deepEqual(check('a' + '😺'.repeat(2048)).map(p => p.length), [4095, 2])
  for (const one of ['👨‍👩‍👧', '🇯🇵', 'e\u0301']) { // 组合表情、国旗、带附加符号的字也不切开
    const parts = check('x' + one.repeat(2048))
    assert.ok(parts.length > 1 && parts.every((p, i) => p === (i ? '' : 'x') + one.repeat(Math.floor(p.length / one.length))))
  }
  const a = '甲。'.repeat(1200), b = '乙。'.repeat(700), c = '丙。'.repeat(700)
  assert.deepEqual(check(a + '\n\n' + b + '\n' + c), [a, b + '\n' + c]) // 空行比更靠后的换行、句末先
  assert.deepEqual(check(a + '\n' + b + c), [a, b + c])
  assert.deepEqual(check('x'.repeat(4000) + '。」' + 'y'.repeat(4000)), ['x'.repeat(4000) + '。」', 'y'.repeat(4000)])
  assert.deepEqual(check('x'.repeat(4000) + '. ' + 'y'.repeat(4000)), ['x'.repeat(4000) + '.', 'y'.repeat(4000)])
  assert.deepEqual(check('字'.repeat(4096) + '\n\n    缩进'), ['字'.repeat(4096), '    缩进']) // 正好满一条
  assert.deepEqual(check('头\n\n' + '字'.repeat(4096)).map(p => p.length), [4096, 3]) // 断得太靠前的不算
  assert.deepEqual(check('字'.repeat(6000), 1024).map(p => p.length), [1024, 4096, 880])
  assert.deepEqual(check('\n'.repeat(1500) + '字'.repeat(1100), 1024).map(p => p.length), [1024, 76]) // 开头一片空行，第一条照样不超
})

test('限流就等够再发，同一个聊天不乱序，别的聊天不等；等不起就照实说没发', async t => {
  let flood = [3]
  const { adapter, outs, status, close } = await sender(t, body => body.chat_id === account.owner && flood.length ? new BotError(429, flood.shift()) : undefined)
  fakeTime(t)
  const texts = () => outs.map(o => o.text ?? o.method)
  const done = await adapter.turn('owner')
  const first = adapter.send('owner', '第一句').finally(done)
  const second = adapter.turn('private:' + account.owner).then(free => adapter.send('owner', '第二句').finally(free))
  await settle()
  assert.deepEqual(texts(), ['第一句'])
  const free = await adapter.turn('-10003:9')
  assert.deepEqual(await adapter.send('-10003:9', '群里'), ['102'])
  free()
  t.mock.timers.tick(2999)
  await settle()
  assert.deepEqual(texts(), ['第一句', '群里'])
  t.mock.timers.tick(1)
  assert.deepEqual([await first, await second], [['103'], ['104']])
  assert.deepEqual(texts(), ['第一句', '群里', '第一句', '第二句'])
  assert.deepEqual([status().failed, status().sent], [0, 3])

  // 一次就要等太久：马上说，不耗着
  flood = [61]
  await assert.rejects(adapter.send('owner', '太久'), err => err.code === 429 && /限流，请等 61 秒/.test(err.message))
  assert.deepEqual([status().failed, status().lastFailure.unsure, status().lastFailure.code], [1, false, 429])
  // 每次都不长，加起来也有头
  outs.length = 0
  flood = Array(9).fill(25)
  const never = assert.rejects(adapter.send('owner', '一直限流'), { code: 429 })
  for (let i = 0; i < 9; i++) { await settle(); t.mock.timers.tick(25000) }
  await never
  assert.equal(outs.length, 3)
  // 等着的时候断开了：没发就是没发，不说成不知道
  flood = [30]
  const cut = assert.rejects(adapter.send('owner', '等着'), { code: 429 })
  await settle()
  await close()
  await cut
})

test('主人按了停：不再等限流，也不再发，说得准是没发', async t => {
  const { adapter, outs, status } = await sender(t, () => new BotError(429, 30), { operations: true })
  const params = { chat_id: 'owner', photo: 'id', caption: '看' }
  for (const go of [
    signal => adapter.send('owner', '你好', { signal }),
    signal => adapter.sticker('owner', 'tg-sticker-1', undefined, undefined, signal),
    signal => adapter.tool.execute({ method: 'sendPhoto', params }, { trusted: true, signal })
      .then(r => { throw [429, 498].map(code => new BotError(code)).find(err => r.message.startsWith(err.message)) }),
  ]) {
    outs.length = 0
    const stop = new AbortController()
    const waiting = assert.rejects(go(stop.signal), { code: 429 })
    await settle()
    stop.abort()
    await waiting
    await assert.rejects(go(stop.signal), { code: 498 })
    assert.equal(outs.length, 1)
    assert.equal(status().lastFailure.unsure, false)
  }
})

test('说不准到没到的只发一次，状态里数得到，写着最后一次是怎么回事', async t => {
  let fault
  const { adapter, outs, status, close } = await sender(t, () => fault)
  assert.deepEqual([status().failed, status().lastFailure], [0, undefined])
  for (const [i, err] of [new BotError(), new BotError(502), { message_id: 5, chat: { id: 1 } }].entries()) {
    fault = err
    await assert.rejects(adapter.send('owner', '你好'), e => e instanceof BotError && !(e.code < 500))
    assert.equal(outs.length, i + 1)
    const { failed, lastFailure, phase } = status()
    assert.deepEqual([failed, lastFailure.unsure, lastFailure.chat, phase], [i + 1, true, 'owner', 'listening'])
    assert.ok(lastFailure.at > 0 && lastFailure.text)
  }
  fault = new BotError(403)
  await assert.rejects(adapter.sticker('owner', undefined, undefined), { code: 400 }) // 没有这张贴纸，没去发
  await assert.rejects(adapter.send('-10003', '你好'), { code: 403 })
  assert.deepEqual([status().failed, status().lastFailure.unsure, status().lastFailure.code, status().lastFailure.chat], [4, false, 403, '-10003'])
  fault = undefined
  await adapter.send('owner', '好了')
  assert.deepEqual([status().sent, status().failed, status().lastFailure.code], [1, 4, 403]) // 后来发成了，丢过的照样看得到
  // 断开以后才轮到的：根本没出门，说得准
  await close()
  fault = new BotError()
  await assert.rejects(adapter.send('owner', '晚了'), { code: 499 })
})

test('文件的说明太长：前一段跟着文件，后面的接着发；带格式的原样交；限流也等，断在半路说清', async t => {
  let faults = []
  const { adapter, outs, status } = await sender(t, () => faults.shift(), { operations: true })
  const run = params => adapter.tool.execute({ method: 'sendPhoto', params: { chat_id: 'owner', photo: 'id', ...params } }, { trusted: true })
  const caption = '说'.repeat(1000) + '。' + '明'.repeat(5000)
  const same = { message_thread_id: 9, protect_content: true }
  let r = await run({ caption, reply_parameters: { message_id: 7 }, ...same })
  assert.ok(r.ok && /接着发了 2 条/.test(r.message) && JSON.parse(r.message.slice(r.message.indexOf('['))).length === 3)
  assert.deepEqual(outs.splice(0), [
    { method: 'sendPhoto', chat_id: account.owner, photo: 'id', caption: '说'.repeat(1000) + '。', reply_parameters: { message_id: 7 }, ...same },
    { method: 'sendMessage', chat_id: account.owner, ...same, text: '明'.repeat(4096) },
    { method: 'sendMessage', chat_id: account.owner, ...same, text: '明'.repeat(904) },
  ])
  for (const x of [{ caption: '短' }, { caption, parse_mode: 'HTML' }, { caption, caption_entities: [] }]) {
    await run(x)
    assert.deepEqual(outs.splice(0), [{ method: 'sendPhoto', chat_id: account.owner, photo: 'id', ...x }])
  }
  const media = [{ type: 'photo', media: 'a' }, { type: 'photo', media: 'b', caption: '图'.repeat(1025) }]
  await adapter.tool.execute({ method: 'sendMediaGroup', params: { chat_id: 'owner', media } }, { trusted: true })
  assert.deepEqual(outs.splice(0).map(o => o.media?.map(x => x.caption?.length) ?? o.text), [[undefined, 1024], '图'])
  assert.equal(media[1].caption.length, 1025)

  faults = [undefined, new BotError(502)]
  r = await run({ caption })
  assert.ok(!r.ok && /分成 3 条，前 1 条已经发出.*停在了从「明{20}」开始的下一条：无法确认结果/.test(r.message))
  assert.equal(outs.splice(0).length, 2)
  assert.deepEqual([status().failed, status().lastFailure.unsure, status().lastFailure.chat], [1, true, 'owner'])
  fakeTime(t)
  faults = [new BotError(429, 3)]
  const waited = run({ caption: '短' })
  await settle()
  t.mock.timers.tick(3000)
  assert.ok((await waited).ok)
  assert.equal(outs.length, 2)
})
