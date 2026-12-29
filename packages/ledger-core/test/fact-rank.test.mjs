import test from 'node:test'
import assert from 'node:assert/strict'
import { ingestFacts, openFactStore, searchFacts } from '../fact-store.mjs'
import { stemEn } from '../fact-rank.mjs'

const T0 = Date.UTC(2026, 10, 1)
const MIN = 60_000
const DAY = 86_400_000
const owner = { mode: 'owner' }

/** lines: [分钟, 正文, 覆盖项] */
function store(lines) {
  const db = openFactStore(':memory:')
  ingestFacts(db, lines.map(([at, body, extra = {}], i) => ({
    factId: `f${i}`, seq: i + 1, refId: `r${i}`, ts: T0 + at * MIN, channel: 'claude:desk', speaker: 'owner', role: 'user',
    kind: 'utterance', topic: '', body, readers: ['fish', 'owner'], ...extra,
  })))
  return db
}
const find = (db, query, opts = {}) => searchFacts(db, { query, audience: owner, ...opts })
const bodies = (r) => r.items.map((x) => x.excerpt)

test('英文词干：同一个词的几种写法落到同一个键', () => {
  for (const group of [['paint', 'paints', 'painted', 'painting'], ['study', 'studies', 'studied', 'studying'], ['hike', 'hikes', 'hiked', 'hiking'], ['plan', 'plans', 'planned', 'planning']]) {
    assert.equal(new Set(group.map(stemEn)).size, 1, group.join())
  }
  assert.notEqual(stemEn('painter'), stemEn('paint'))
  assert.equal(stemEn('v2ray'), 'v2ray')
})

test('英文整句提问：换了词形也找得到，虚词不算数', () => {
  const db = store([[0, 'What did you do there and how was it'], [2000, 'She painted the fence last week'], [4000, 'The planet is far away']])
  assert.deepEqual(bodies(find(db, 'What did she paint last month?'))[0], 'She painted the fence last week')
  // 前缀召回会带出 planet，词干不同就不算
  assert.equal(find(db, 'plans').items.length, 0)
})

test('答句没重复问句里的词时，挨着问句的那条排在别处的同词前面', () => {
  const db = store([
    [0, '周末那个展览你看了吗'], [1, '看了，最喜欢那幅海浪的画'],
    [3 * 1440, '墙上那幅画歪了'], [6 * 1440, '画板借我一下'],
  ])
  const got = bodies(find(db, '展览里最喜欢哪幅画？'))
  assert.deepEqual(got.slice(0, 2).sort(), ['周末那个展览你看了吗', '看了，最喜欢那幅海浪的画'].sort())
})

test('隔了很久的上一条不算上下文', () => {
  const near = store([[0, '展览在哪里'], [1, '在河边那栋红楼'], [9000, '红楼梦看完了']])
  const far = store([[0, '展览在哪里'], [4 * 1440, '在河边那栋红楼'], [9000, '红楼梦看完了']])
  const scoreOf = (db) => find(db, '展览是在哪栋红楼？').items.find((x) => x.excerpt.includes('河边')).score
  assert.ok(scoreOf(near) > scoreOf(far))
})

test('看不见的邻居不加分', () => {
  const lines = (readers) => [[0, '展览在哪里', { readers }], [1, '在河边那栋红楼'], [9000, '红楼梦看完了']]
  const score = (readers) => searchFacts(store(lines(readers)), { query: '展览是在哪栋红楼？', audience: owner }).items.find((x) => x.excerpt.includes('河边'))?.score
  assert.ok(score(['fish', 'owner']) > score(['fish']))
})

test('问现在：几次说法里取最后一次，旧的仍列在后面', () => {
  const db = store([[0, '我搬到杭州了'], [30 * 1440, '我搬到成都了，这次住得久一点'], [31 * 1440, '今天吃了面']])
  assert.deepEqual(bodies(find(db, '我现在搬到哪里了？')), ['我搬到成都了，这次住得久一点', '我搬到杭州了'])
})

test('关键词照旧要求对全：没提过就是没有', () => {
  const db = store([[0, '牙医预约改到周三'], [10, '买了块滑板']])
  assert.equal(find(db, '滑雪板打蜡预约').items.length, 0)
})

test('照抄整句原话只给那一句；提问才带上只对上一部分的，而且标明', () => {
  const db = store([[0, '青瓷茶盏迁移验证'], [5000, '批量迁移第一行'], [9000, '批量迁移第二行']])
  assert.equal(find(db, '青瓷茶盏迁移验证').totalMatched, 1)
  const r = find(store([[0, '去了海边'], [5000, '键盘坏了'], [9000, '雨停了']]), '生日聚会是和谁一起去的海边餐厅吃的烤鱼？')
  assert.equal(r.items[0].partial, true)
  assert.match(r.text, /只对上一部分\] 去了海边/)
})

test('负项、分页和筛选照旧', () => {
  const db = store(Array.from({ length: 30 }, (_, i) => [i * DAY / MIN, `第${i}次浇花${i % 3 === 0 ? '下雨' : ''}`]))
  assert.equal(find(db, '浇花 -下雨').totalMatched, 20)
  const a = find(db, '浇花', { limit: 10 })
  const b = find(db, '浇花', { limit: 10, offset: 10 })
  assert.equal(new Set([...a.items, ...b.items].map((x) => x.factId)).size, 20)
})

test('候选超过细算的条数时，后面的仍接在下面、不重不漏', () => {
  const db = store(Array.from({ length: 700 }, (_, i) => [i * 200, `浇花记录 ${i}`]))
  const seen = new Set()
  let last = Infinity
  for (let offset = 0; offset < 700; offset += 30) {
    for (const x of find(db, '浇花', { limit: 30, offset }).items) {
      assert.ok(x.score <= last)
      last = x.score
      seen.add(x.factId)
    }
  }
  assert.equal(seen.size, 700)
})
