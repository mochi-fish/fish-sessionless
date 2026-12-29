import test from 'node:test'
import assert from 'node:assert/strict'
import { ingestFacts, openFactStore, searchFacts } from '../fact-store.mjs'
import { wordForms } from '../en-forms.mjs'
import { addContext, planQuestion, subjectOf } from '../fact-rank.mjs'

const T0 = Date.UTC(2026, 10, 1)
const MIN = 60_000
const DAY = 86_400_000
const owner = { mode: 'owner' }
const GROUP = 'qq:group:h0123456789abcdef'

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

test('英文词的变形：同一个词互相推得出来，拼写相近的别的词推不出来', () => {
  const same = [['paint', 'painted'], ['paints', 'painting'], ['study', 'studies'], ['studied', 'studying'], ['hiking', 'hike'], ['planned', 'plan'], ['caring', 'care'], ['use', 'used'], ['added', 'add'], ['controlled', 'control'], ['speeding', 'speed'], ['aliases', 'alias'], ['bought', 'buy'], ['buy', 'bought'], ['went', 'going'], ['children', 'child'], ['dying', 'die'], ['boxes', 'box'], ['fed', 'feed'], ['feed', 'fed'], ['houses', 'house'], ['visiting', 'visited']]
  for (const [a, b] of same) assert.ok(wordForms(a).includes(b), `${a} → ${b}`)
  const other = [['car', 'care'], ['care', 'car'], ['caring', 'car'], ['comment', 'come'], ['notes', 'not'], ['news', 'new'], ['new', 'news'], ['cors', 'core'], ['stats', 'state'], ['plane', 'plan'], ['plan', 'planet'], ['win', 'wine'], ['hat', 'hate'], ['app', 'apply'], ['early', 'ear'], ['evening', 'even'], ['settings', 'set'], ['paint', 'painter'], ['http', 'https']]
  for (const [a, b] of other) assert.ok(!wordForms(a).includes(b), `${a} → ${b}`)
  assert.deepEqual(wordForms('v2ray'), ['v2ray'])
})

test('哪些算在提问', () => {
  const asks = (q) => planQuestion(q, q.toLowerCase().split(/[\s，。？?]+/).filter(Boolean)) !== null
  for (const q of ['你住在哪里', '谁交的房租？', '晚饭吃了吗', '猫呢', '介绍一下小林', 'where did she go last week', 'she moved to oslo when?']) assert.ok(asks(q), q)
  for (const q of ['哪吒 手办', '谁是卧底 词库', '前几天牙疼记录', '过几天去', '呢子大衣清洗', '滑雪板打蜡预约', 'the last of us', 'oslo flat in spring', 'did she']) assert.ok(!asks(q), q)
})

test('英文整句提问：换了词形也找得到，虚词不算数；关键词只认原词', () => {
  const db = store([[0, 'What did you do there and how was it'], [2000, 'She painted the fence last week'], [4000, 'The planet is far away'], [6000, 'She bought a scarf']])
  assert.deepEqual(bodies(find(db, 'What did she paint last month?'))[0], 'She painted the fence last week')
  assert.deepEqual(bodies(find(db, 'What did she buy at the market?'))[0], 'She bought a scarf')
  assert.equal(find(db, 'plans').items.length, 0)
  assert.equal(find(db, 'paint').items.length, 0)
})

test('英文名字全是虚词也找得到', () => {
  const db = store([[0, 'I finished The Last of Us yesterday'], ...Array.from({ length: 6 }, (_, i) => [2000 * (i + 1), `last night ${i} was fun`])])
  assert.equal(bodies(find(db, 'the last of us'))[0], 'I finished The Last of Us yesterday')
})

test('答句没重复问句里的词时，挨着问句的那条排在别处的同词前面', () => {
  const db = store([
    [0, '周末那个展览你看了吗'], [1, '看了，最喜欢那幅海浪的画'],
    [3 * 1440, '墙上那幅画歪了'], [6 * 1440, '画板借我一下'],
  ])
  const got = bodies(find(db, '展览里最喜欢哪幅画？'))
  assert.deepEqual(got.slice(0, 2).sort(), ['周末那个展览你看了吗', '看了，最喜欢那幅海浪的画'].sort())
})

test('前后文加多少分：一大段里凑巧各出现一次的不如短短一段里说到的，邻居说同样的话不加', () => {
  const weights = { idf: [2, 2, 0.1] }
  const score = (rows) => {
    const entries = rows.map(([at, tf, base], id) => ({ id, channel: 'c', ts: at * MIN, tf, base, relevant: true }))
    addContext(entries, weights, (a, b) => b.id === a.id + 1)
    return entries.map((e) => e.score - e.base)
  }
  // 两个少见的词隔着几条：只聊了四条的加得多，聊了三百条的加得少
  const talk = (n) => score(Array.from({ length: n }, (_, i) => [i, i === 0 ? [1, 0, 0] : i === n - 1 ? [0, 1, 0] : [0, 0, 1], i % (n - 1) === 0 ? 2 : 0.1]))[0]
  assert.ok(talk(300) < talk(4) / 2, `${talk(300)} < ${talk(4)} / 2`)
  // 同样的词说两遍，比各说一半加得少
  const [, same] = score([[0, [1, 0, 0], 2], [1, [1, 0, 0], 2]])
  const [, other] = score([[0, [1, 0, 0], 2], [1, [0, 1, 0], 2]])
  assert.ok(other > same + 1, `${other} > ${same} + 1`)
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

test('没说过的：列出来的都标明只对上一部分，开头也说清楚', () => {
  assert.equal(find(store([[0, '青瓷茶盏迁移验证'], [5000, '批量迁移第一行']]), '青瓷茶盏迁移验证').totalMatched, 1)
  const r = find(store([[0, '去了海边'], [5000, '键盘坏了'], [9000, '雨停了']]), '生日聚会是和谁一起去的海边餐厅吃的烤鱼？')
  assert.equal(r.items[0].partial, true)
  assert.match(r.text, /没有整句对上的，有 1 条只对上一部分[\s\S]*只对上一部分\] 去了海边/)
  const en = find(store([[0, 'I like tea'], [3000, 'we should go now, buy some milk'], [6000, 'the shop is closed']]), 'Did she like the yacht?')
  assert.ok(en.items.every((x) => x.partial))
  // 「住」一个字对上不算数
  const zh = find(store([[0, '你好呀'], [3000, '记得把门关住'], [6000, '你吃饭了吗']]), '你现在住在哪里？')
  assert.deepEqual(zh.items.map((x) => [x.excerpt, x.partial]), [['记得把门关住', true]])
})

test('别人私聊里有没有那个词，不影响群里翻出来的是哪几条', () => {
  const group = Array.from({ length: 30 }, (_, i) => [i * 300, i % 3 ? `later ${i}` : `tell me later ${i}`, { readers: [GROUP] }])
  group.push([9300, '孕字怎么写来着', { readers: [GROUP] }])
  const ask = (secret, query) => {
    const db = store([...group, [9600, secret, { readers: ['owner'] }]])
    const r = searchFacts(db, { query, audience: { mode: 'single', chat: GROUP } })
    return r.text
  }
  assert.equal(ask('她最近怀孕了', '怀孕了吗'), ask('她最近身体不错', '怀孕了吗'))
  assert.match(ask('她最近怀孕了', '怀孕了吗'), /孕字怎么写来着/)
  const q = 'did he tell anyone about the divorce papers yesterday'
  assert.equal(ask('she filed the divorce papers', q), ask('she filed the tax forms', q))
})

test('长消息里整句都对上的，排在几百条只沾一个词的前面，摘出来的是对上的那一段', () => {
  const db = store([
    ...Array.from({ length: 4500 }, (_, i) => [i * 100, `${i % 9 ? '记事' : '市场人多'}${i}`]),
    [600_000, `${'今天早上先去了邮局寄东西，然后回家收拾屋子。'.repeat(20)}青瓷茶盏是在河边的旧货市场买的，摊主姓周。`],
  ])
  const r = find(db, '青瓷茶盏是在哪个市场买的？')
  assert.match(r.items[0].excerpt, /青瓷茶盏是在河边的旧货市场买的/)
  assert.equal(r.items[0].partial, undefined)
  assert.equal(r.totalMatched, 501)
})

test('只剩「最近」可找时就找它；最近的、最新款不当成在问现状', () => {
  const db = store([[0, '最近在忙装修'], [3000, '最近总是失眠'], [6000, '今天下雨']])
  assert.equal(find(db, '最近怎么样？').totalMatched, 2)
  assert.equal(planQuestion('最近的地铁站在哪', ['最近的地铁站']).latest, false)
  assert.equal(planQuestion('最新款耳机多少钱', ['最新款耳机']).latest, false)
  assert.equal(planQuestion('现在的手机号是多少', ['现在的手机号']).latest, true)
})

test('负项、分页和筛选照旧', () => {
  const db = store(Array.from({ length: 30 }, (_, i) => [i * DAY / MIN, `第${i}次浇花${i % 3 === 0 ? '下雨' : ''}`]))
  assert.equal(find(db, '浇花 -下雨').totalMatched, 20)
  assert.equal(find(db, '-下雨', { channel: 'claude:desk' }).totalMatched, 20)
  assert.equal(find(db, '哪几次浇花了？ -次浇花下').items.filter((x) => x.excerpt.includes('下雨')).length, 0)
  const a = find(db, '浇花', { limit: 10 })
  const b = find(db, '浇花', { limit: 10, offset: 10 })
  assert.equal(new Set([...a.items, ...b.items].map((x) => x.factId)).size, 20)
})

test('候选超过细算的条数时，后面的仍接在下面、不重不漏', () => {
  const db = store(Array.from({ length: 7000 }, (_, i) => [i * 20, `${i % 10 ? '记事' : '浇花'} ${i}`]))
  const seen = new Set()
  let last = Infinity
  for (let offset = 0; offset < 700; offset += 30) {
    for (const x of find(db, '浇花是哪天的事？', { limit: 30, offset }).items) {
      assert.ok(x.score <= last)
      last = x.score
      seen.add(x.factId)
    }
  }
  assert.equal(seen.size, 700)
})

test('点了名：名字在说话人那一栏也算对上，本人说的排在别人说的前面，提到他的也算', () => {
  const by = (who) => ({ speaker: `member:${who}`, readers: ['fish', 'owner', GROUP] })
  const db = store([
    [0, '我早上改喝豆浆了', by('小林')], [3000, '我早上改喝拿铁了', by('阿澈')], [6000, '小林早上又喝豆浆', by('南枝')], [9000, '下雨了', by('小林')],
  ])
  assert.deepEqual(bodies(find(db, '小林早上喝什么？')), ['小林早上又喝豆浆', '我早上改喝豆浆了', '我早上改喝拿铁了'])
  // 光对上名字不算翻到，别人对全了也只算一部分
  assert.ok(find(db, '小林的摩托车是什么牌子？').items.every((x) => x.partial))
  assert.equal(find(db, '小林早上喝什么？').items[2].partial, true)
})

test('说「我」：给了问话的是谁才算数；问对方说过什么时不算', () => {
  const lines = [[0, '我喜欢吃辣的火锅'], [1, '辣的火锅确实好吃，辣的锅底、辣的蘸料，火锅配什么都行', { speaker: 'fish', role: 'assistant' }]]
  const first = (query, asker) => bodies(find(store(lines), query, { asker }))[0]
  assert.equal(first('我喜欢吃什么火锅？', 'owner'), lines[0][1])
  assert.equal(subjectOf('我喜欢吃什么火锅？', [], ''), null)
  assert.equal(subjectOf('你推荐我吃什么火锅？', [], 'owner'), null)
  assert.equal(subjectOf('What did you recommend for my trip?', [], 'owner'), null)
  assert.deepEqual([...subjectOf('What is my plan for the trip?', [], 'owner').who.keys()], ['owner'])
})

test('认名字：一个字的、虚词、纯数字不认，字母要整词对上，叫「主人」就是主人', () => {
  const who = (q, ...speakers) => [...(subjectOf(q, speakers, '')?.who.keys() ?? [])]
  assert.deepEqual(who('在哪见过主人', 'member:在', 'owner', 'member:小满'), ['owner'])
  assert.deepEqual(who('What may Jon want in 2024?', 'member:May', 'member:Jon', 'member:2024', 'member:Jonathan'), ['member:Jon'])
  assert.deepEqual(who('A+B 说过什么', 'member:A+B', 'member:A'), ['member:A+B'])
})

test('点了名、没问从前：几次说法里新的在前；问从前的不动', () => {
  const by = { speaker: 'member:小林' }
  const db = store([[0, '我养了只猫，叫年糕', by], [30 * 1440, '我养了只猫，叫汤圆', by]])
  assert.equal(bodies(find(db, '小林养的猫叫什么？'))[0], '我养了只猫，叫汤圆')
  assert.equal(planQuestion('小林养的猫叫什么？', ['小林养', '猫叫']).still, true)
  for (const q of ['小林以前养的猫叫什么？', '小林养过哪些猫？', '小林什么时候养的猫？', 'what is the cat called now?']) assert.equal(planQuestion(q, q.split(/[\s？?]+/).filter(Boolean)).still, false, q)
})

test('「现在」后面跟着怎么、哪里时也认得出来', () => {
  const plan = planQuestion('小林现在怎么上班？', ['小林现', '上班'])
  assert.equal(plan.latest, true)
  assert.deepEqual(plan.units.map((u) => u.key), ['小林', '上班'])
  assert.deepEqual(planQuestion('小林先后搬去哪些地方？', ['小林先后搬去']).units.map((u) => u.key), ['小林', '搬去'])
})
