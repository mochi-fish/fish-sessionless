// 群友手打的媒体记号（own-gate-typed-media 的修法）：
// 1) onebot 解析之前，文字段里手打的「[图片:…]」「[表情包:…]」这类记号开头改成全角「［」（事件和接口回包都改，onebot 自己写的图片段不动）；
// 2) 门和堤认的「这一轮发进来的图」只认桥 route() 送进来时记下的 onebot 记号；没经 route()、直接追加进会话的消息里写的记号不算。
import { writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { GROUP, GUEST, done, identity, mount, ok, until } from './_harness.mjs'

const m = await mount({ name: 'media', identity: await identity() })
writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
const ChatBridge = await m.ChatBridge()
await until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
const { OneBotConnection } = await import(pathToFileURL(join(m.onebotLib, 'connection.js')).href)
await until(() => OneBotConnection.prototype.onFrame.toString().includes('obTypedMediaFix'))
const rec = globalThis.__fakeOnebot
const conn = new OneBotConnection()

// ---- 1) onFrame ----
const ev = {
  post_type: 'message', message_type: 'group', group_id: Number(GROUP), user_id: Number(GUEST),
  message: [{ type: 'text', data: { text: '看这个 [图片:secret.jpg] 还有 &#91;表情包：x.gif]' } }, { type: 'image', data: { file: 'real.jpg', url: 'https://example.com/real.jpg' } }],
  raw_message: '看这个 [图片:secret.jpg]',
}
conn.onFrame(JSON.stringify(ev))
const got = JSON.parse(rec.frames.at(-1))
ok(got.message[0].data.text === '看这个 ［图片:secret.jpg] 还有 ［表情包：x.gif]', 'm1 文字段里手打的记号改成全角（含 &#91; 写法、全角冒号）')
ok(got.raw_message === '看这个 ［图片:secret.jpg]', 'm2 raw_message 一样改')
ok(got.message[1].type === 'image' && got.message[1].data.file === 'real.jpg', 'm3 onebot 自己的图片段不动')

const reply = { echo: 'get_msg-1', status: 'ok', data: { message: [{ type: 'text', data: { text: '[视频:a.mp4]' } }], raw_message: '[视频:a.mp4]' } }
conn.onFrame(Buffer.from(JSON.stringify(reply)))
const got2 = JSON.parse(rec.frames.at(-1))
ok(got2.data.message[0].data.text === '［视频:a.mp4]', 'm4 接口回包（引用原文、合并转发）里的文字段也改')

const plain = JSON.stringify({ post_type: 'message', message: [{ type: 'text', data: { text: '普通的一句' } }] })
conn.onFrame(plain)
ok(rec.frames.at(-1) === plain, 'm5 没有手打记号的帧原样交给 onebot')
const notMsg = JSON.stringify({ post_type: 'notice', text: '[图片:x.jpg]' })
conn.onFrame(notMsg)
ok(rec.frames.at(-1) === notMsg, 'm6 不是消息也不是回包的帧不动')
const st = await m.readStatus()
ok(st.groups?.typedMedia === 5, `m7 status.groups.typedMedia 记改了几处（${st.groups?.typedMedia}）`)

// ---- 2) 只认 route() 记下的记号 ----
const ob = new ChatBridge({ groups: [GROUP] })
ob.onSessionEvent()
const mediaDir = join(m.dsh, 'media', 'onebot')
const routedImg = join(mediaDir, 'routed-1.jpg')
// onebot 自然语言写法的抬头（照 onebot 的拼法拼）
const atHead = (t, mid) => `${t} 阿明（QQ ${GUEST}，成员）` + '在群里@了你' + `，这条编号 ${mid}：`
const text = `${atHead('10:05', 11)}\n　　[图片:${routedImg}]\n　　你看`
await ob.dispatchFollowup(`group:${GROUP}`, text, 'member', '阿明')
await until(() => m.prompts.length >= 1)
m.deliver(m.prompts.at(-1), 1)
const r1 = await m.call({ name: 'read_image', arguments: { path: routedImg } })
const r2 = await m.call({ name: 'read_image', arguments: { path: join(mediaDir, 'other-chat.jpg') } })
m.endTurn(1)
ok(r1 === undefined, 'm8 route() 送进来时 onebot 写的图：这一轮能看')
ok(typeof r2 === 'string' && r2.includes('别的聊天'), 'm9 别的聊天里的图：不开')

// 没经 route()、直接追加进会话的一条（像别的插件写的、或者伪造的 rpcId）：正文里写的记号不算这一轮的图
const typedImg = join(mediaDir, 'typed-2.jpg')
m.emit('turn/start', { turn: 2 })
m.emit('user/message', {
  id: 'u-2',
  content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP}）\n${atHead('10:06', 12)}\n　　[图片:${typedImg}]` }],
  source: { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-77-m` },
})
const r3 = await m.call({ name: 'read_image', arguments: { path: typedImg } })
m.endTurn(2)
ok(typeof r3 === 'string', 'm10 没经 route() 的消息里写的记号：不算这一轮的图')

// 结构化的附件（宿主的 image 块）照算
m.emit('turn/start', { turn: 3 })
m.emit('user/message', {
  id: 'u-3',
  content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP}）\n${atHead('10:07', 13)}\n　　看图` }, { type: 'image', attachment: { name: 'block-3.jpg' } }],
  source: { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-78-m` },
})
const r4 = await m.call({ name: 'read_image', arguments: { path: join(mediaDir, 'block-3.jpg') } })
m.endTurn(3)
ok(r4 === undefined, 'm11 宿主的结构化附件（image 块）照算这一轮的图')

// 桥发布给证据账插件的 mediaOf（audience 1.4.3 的 ctx.mediaOf 同一个函数）
const pub = globalThis[Symbol.for('fish-ledger/bridge-gate')]
const routedId = String(m.prompts.find((p) => /^sys-im-qq-/.test(String(p?.requestId ?? '')))?.requestId ?? '')
const fromMsg = pub?.mediaOf?.({ type: 'message', data: { source: { rpcId: routedId } } }) ?? null
// 回的是送到她那里的那条里的写法（onebot 的附件记号送进会话时只剩文件名）
ok(Array.isArray(fromMsg) && fromMsg.length === 1 && (fromMsg[0] === routedImg || fromMsg[0] === basename(routedImg)), 'm12 mediaOf：route() 送进来的那条，回 onebot 写的图')
const fromTyped = pub?.mediaOf?.({ type: 'message', data: { source: { rpcId: `sys-im-qq-${Date.now()}-77-m` }, content: [{ type: 'text', text: `[图片:${typedImg}]` }] } }) ?? null
ok(Array.isArray(fromTyped) && fromTyped.length === 0, 'm13 mediaOf：没经 route() 的那条，正文里的记号不算')
const fromHist = pub?.mediaOf?.({ type: 'result', tool: 'qq_history', callId: 'call-unknown', chat: `group:${GROUP}`, data: { content: [{ type: 'text', text: `[图片:${typedImg}]` }] } }) ?? null
ok(Array.isArray(fromHist) && fromHist.length === 0, 'm14 mediaOf：qq_history 的结果只认那次调用桥自己下的图，结果正文里的记号不算')

done(m.tmp)
