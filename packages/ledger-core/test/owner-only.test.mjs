import test from 'node:test'
import assert from 'node:assert/strict'
import { hasOwnerOnlyMatch, ingestFacts, isFactAllowedForAudience, openFactStore, searchFacts } from '../fact-store.mjs'

const GROUP = 'qq:group:h0123456789abcdef'
const OTHER_GROUP = 'qq:group:habcdefabcdefabcd'
const PRIVATE = { channel: 'qq:private', readers: ['fish', 'owner'] }

/** 每行一条 [正文, 覆盖项]，都在主人的私聊里 */
function store(lines) {
  const db = openFactStore(':memory:')
  ingestFacts(db, lines.map(([body, extra = {}], i) => ({
    factId: `f${i}`, seq: i + 1, refId: `r${i}`, ts: Date.UTC(2026, 10, 1 + i), speaker: 'owner', role: 'user', kind: 'utterance', topic: '', body, ...PRIVATE, ...extra,
  })))
  return db
}
const has = (db, query, opts = {}) => hasOwnerOnlyMatch(db, { query, ...opts })

test('主人和她私下说过的才算：私聊、桌面、Telegram 私聊，谁说的都行', () => {
  for (const extra of [{}, { channel: 'qq:private:10000001' }, { channel: 'claude:desk' }, { channel: 'telegram:owner' }, { speaker: 'fish', role: 'assistant' }]) {
    assert.equal(has(store([['抽屉里那把铜钥匙是开阁楼的', extra]]), '铜钥匙'), true, JSON.stringify(extra))
  }
  assert.equal(has(store([['抽屉里那把铜钥匙是开阁楼的']]), '望远镜'), false)
})

test('别处的不算：任何一个群、来客的私聊、公开的、来路不明的、维护助手说的', () => {
  const elsewhere = [
    { channel: GROUP, readers: ['fish', 'owner', GROUP] }, { channel: OTHER_GROUP, readers: ['fish', 'owner', OTHER_GROUP] },
    { channel: 'qq:private:h1234567890abcdef', readers: ['fish'], speaker: 'member:路人' }, { readers: ['fish', 'owner', 'public'] }, { readers: ['*'] },
    { kind: 'heard', readers: ['fish'] }, { channel: 'claude:desk', speaker: 'claude' },
    { channel: 'claude:desk', speaker: 'fish', role: 'assistant' }, // 她跟维护助手说的，主人没聊过
    { channel: GROUP, readers: ['fish', 'owner'] }, // 两份记录合并，读者取交集，群里的话也会只剩他们俩
    { channel: 'qq:private:h1234567890abcdef', speaker: 'fish', readers: ['fish', 'owner'] },
    { channel: 'self', speaker: 'fish', readers: ['fish', 'owner'] },
  ]
  for (const extra of elsewhere) assert.equal(has(store([['抽屉里那把铜钥匙是开阁楼的', extra]]), '铜钥匙'), false, JSON.stringify(extra))
})

test('撤回了的不算：库里标了的、刚撤还没标的', () => {
  const db = store([['抽屉里那把铜钥匙是开阁楼的']])
  assert.equal(has(db, '铜钥匙', { tombstones: { ids: new Set(['r0']), markers: [] } }), false)
  assert.equal(has(db, '铜钥匙', { tombstones: { ids: new Set(['r9']), markers: [] } }), true)
})

test('只对上一部分的不算：整句提问、关键词都一样', () => {
  const db = store([['阁楼的灯泡昨晚换好了'], ['今天天气好'], ['晚饭吃面'], ['我的生日蛋糕想要栗子味的']])
  assert.equal(has(db, '阁楼的灯泡换好了吗？'), true)
  assert.equal(has(db, '灯泡和游艇俱乐部的会员年费是多少钱？'), false)
  assert.equal(has(db, '阁楼 灯泡'), true)
  for (const q of ['灯泡 游艇', '小林的生日', '小林 生日', '小林的生日是哪天？', '小林生日蛋糕栗子味', '小林的猫', 'アリス 生日']) assert.equal(has(db, q), false, q) // 只聊过自己的生日，没聊过小林
  assert.equal(searchFacts(db, { query: '小林的生日', audience: { mode: 'owner' } }).items.length, 1, '平常翻旧话照旧列出来')
})

test('问别人的事，主人私下说过那个人的，算', () => {
  const db = store([['小林的手机号换了，尾号是七七'], ['今天天气好']])
  for (const q of ['小林 手机号', '小林的手机号', '小林的手机号是多少？']) assert.equal(has(db, q), true, q)
  assert.equal(has(store([['小区的树林里有只猫']]), '小林'), false) // 字散在两处，不是这个人
})

test('英文按整个词对，各种写法都认，人名不能少', () => {
  const db = store([['AI 画画挺好玩'], ['Alice paints the fence every spring'], ['I put the spare key under the mat']])
  for (const q of ['ai 画画', 'Alice painted fence', 'where did I put the spare key?']) assert.equal(has(db, q), true, q)
  for (const q of ['art 画画', 'where did Bob put the spare key?']) assert.equal(has(db, q), false, q)
  assert.equal(has(store([['我 email 给画画老师了']]), 'AI 画画'), false)
})

test('去掉的字和旁边的字本来是一个词，拆开对上的不算', () => {
  const split = [['没收', '我收到快递了'], ['没收 手机', '收到手机了'], ['几何', '如何是好'], ['上海', '去海边玩'], ['上海旅行', '去海边旅行'], ['楼上 装修', '楼下装修'],
    ['过敏', '她很敏感'], ['小说的结局', '小区那事的结局'], ['说明书', '那本明清的书'], ['能量饮料', '饮料量太大'], ['看病', '生病了']]
  for (const [q, body] of split) assert.equal(has(store([[body]]), q), false, `${q} / ${body}`)
  const same = [['没收', '手机被没收了'], ['上海旅行', '上海那次旅行很累'], ['楼上装修到什么时候', '楼上装修到月底'], ['小说的结局', '那本小说结局很烂'], ['过敏', '我对芒果过敏'],
    ['智齿什么时候拔', '智齿最好春节前拔掉'], ['我的猫呢', '家里的猫胖了'], ['去敦煌', '去过一次敦煌'], ['和小林吃饭', '小林请我吃饭'], ['上次说的那把钥匙', '备用钥匙在鞋柜']]
  for (const [q, body] of same) assert.equal(has(store([[body]]), q), true, `${q} / ${body}`)
})

test('全是问法和虚词的，不算', () => {
  const db = store([['我说他做事很有情调的'], ['那么多，一个都不剩']])
  for (const q of ['说的事情', '那个', '上次说的那件事是什么？']) assert.equal(has(db, q), false, q)
})

test('维护助手说得再多，也挤不掉主人私下说过的那一句', () => {
  const helper = Array.from({ length: 60 }, (_, i) => [`备份脚本跑完第 ${i} 次`, { channel: 'claude:desk', speaker: 'claude' }])
  assert.equal(has(store([['我那个备份脚本昨天又没跑起来，回头再看看'], ...helper]), '备份脚本'), true)
  assert.equal(has(store(helper), '备份脚本'), false)
})

test('只沾一个词的再多，也挤不掉真对上的那一句', () => {
  const near = Array.from({ length: 1100 }, (_, i) => [`备份 ${i}`])
  assert.equal(has(store([['今天下班路上堵了很久，绕到河边走了一圈，风很大，买了两个橘子。'.repeat(8) + '备份放在旧硬盘里'], ...near]), '备份 硬盘'), true)
})

test('照同样的条件翻：日期、说话人、场合、排除词都算数；翻到第几页不影响', () => {
  const db = store([['抽屉里那把铜钥匙是开阁楼的']])
  assert.equal(has(db, '铜钥匙', { since: '2026-11-20' }), false)
  assert.equal(has(db, '铜钥匙', { speaker: 'fish' }), false)
  assert.equal(has(db, '铜钥匙', { channel: GROUP }), false)
  assert.equal(has(db, '铜钥匙', { channel: 'qq:private' }), true)
  assert.equal(has(db, '铜钥匙 -阁楼'), false)
  assert.equal(has(db, '铜钥匙', { offset: 8, limit: 1 }), true)
})

test('没给关键词的不算：只有日期、只有标点、展开前后文', () => {
  const db = store([['抽屉里那把铜钥匙是开阁楼的']])
  for (const opts of [{}, { since: '2026-11-01' }, { query: '？', since: '2026-11-01' }, { query: '铜钥匙', aroundRef: 'r0' }]) assert.equal(hasOwnerOnlyMatch(db, opts), false, JSON.stringify(opts))
})

test('受众 owner-only 只认主人和她，别的一个都不能多', () => {
  const ok = (readers) => isFactAllowedForAudience(readers, 0, { mode: 'owner-only' })
  assert.deepEqual([['fish', 'owner'], ['owner'], ['fish'], [], ['fish', 'owner', GROUP], ['fish', 'owner', 'claude'], ['owner', '*']].map(ok), [true, true, false, false, false, false, false])
})
