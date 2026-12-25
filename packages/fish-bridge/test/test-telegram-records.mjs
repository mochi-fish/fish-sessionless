// 同一套模拟 Telegram 接口接入真实事实库，确认来往分开、回执不串聊天。
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openFactStore, isFactAllowedForAudience } from '@mochi-fish/ledger-core/fact-store'
import { done, mount, ok, until } from './_harness.mjs'

const m = await mount({ name: 'telegram-records' })
const file = join(m.tmp, 'facts.db')
const script = join(m.tmp, 'sync.mjs')
writeFileSync(script, '')
writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}') // 一条一轮
writeFileSync(join(m.stateDir, 'local-bridge.fact-sync.json'), JSON.stringify({ on: true, factDb: file, script }))
const db = openFactStore(file)
const rows = () => db.prepare('SELECT * FROM facts ORDER BY rowid').all()
const topic = { chat: '-10000002:8', speakerId: 'telegram:10002' }
const tg = m.listeners['mochi-fish/telegram'][0]({
  messageKey: (chat, mid) => 'fixture:' + String(chat).split(':')[0] + ':' + mid,
  send: async (_, text) => [text === '最后一条' ? '702' : '701'],
})
const dm = { id: 630, original: '今天走了东边那条路', quote: '被引用的来信' }
await tg.receive(dm.original, null, null, dm)
await tg.receive(dm.original, null, null, dm)
await tg.receive('群友（telegram:10002）花开了', null, topic, { id: 630, original: '花开了' })
await tg.receive('〔Telegram 照片〕', null, null, { id: 631 })
const send = m.registered.get('im_send')
const say = (chat, text) => send.execute({ chat, text }, { agent: m.mainAgent, name: 'im_send' })
await say('telegram:owner', '还是东边安静些')
await say('telegram:' + topic.chat, '路边是杏花')
await say('telegram:owner', '最后一条')
await until(() => rows().some(r => r.body === '最后一条'))
const facts = rows()
const owner = facts.filter(r => isFactAllowedForAudience(r.readers_json, r.tombstoned, { mode: 'owner' }))
ok(facts.length === 5 && new Set(facts.map(r => r.fact_id)).size === 5, '重复投递幂等，私聊和群同号分别保留')
ok(owner.map(r => r.body).join('|') === dm.original + '|还是东边安静些|最后一条' && owner[0]?.speaker === 'owner', '本人原话和她的私聊回复，排除引用与附件说明')
ok(facts.some(r => r.body === '花开了' && r.speaker === 'member') && facts.some(r => r.body === '路边是杏花' && r.speaker === 'fish'), '群话与私聊各有来往')
ok(!JSON.stringify(facts).includes('10000002') && !JSON.stringify(facts).includes('telegram:10002'), '事实字段不写入群号和发送账号')
ok(!db.prepare("SELECT 1 FROM fact_refs WHERE ref_id IN ('630','701')").get(), '聊天内编号不能作全局引用')
tg.recalled('-10000002', 630)
await until(() => rows().some(r => r.tombstoned))
ok(rows().filter(r => r.tombstoned).map(r => r.body).join('|') === '花开了', '按群和编号撤回，不影响私聊同号')
await tg.receiveGuest('到家了', '10004', '访客', { id: 630, original: '到家了' })
const visitor = m.prompts.at(-1)
ok(visitor.requestId.endsWith('-m') && visitor.content[0].text.includes(' · telegram:private:10004）'), '访客单独寻址，触发成员轮')
await say('telegram:private:10004', '好好休息')
await until(() => rows().some(r => r.body === '好好休息'))
const visit = rows().filter(r => r.channel.startsWith('telegram:private:'))
ok(visit.length === 2 && visit[0].speaker === 'member' && visit[1].speaker === 'fish', '保留访客来信和她的回复')
ok(visit.every(r => r.channel === visit[0].channel && r.channel.startsWith('telegram:private:h')
  && !isFactAllowedForAudience(r.readers_json, r.tombstoned, { mode: 'owner' })), '访客读者单独保存')
tg.close()
db.close()
done(m.tmp)
