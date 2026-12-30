import test from 'node:test'
import assert from 'node:assert/strict'
import { ingestFacts, openFactStore, searchFacts } from '../fact-store.mjs'
import { wordForms } from '../en-forms.mjs'
import { addContext, cutNames, planQuestion, subjectOf } from '../fact-rank.mjs'
import { scanStateDrift } from '../drift-scanner.mjs'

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
  assert.deepEqual(bodies(find(db, '小林早上喝什么？')), ['我早上改喝豆浆了', '小林早上又喝豆浆', '我早上改喝拿铁了'])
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
  // 这些里面的「我」、i 不是问话的人
  for (const q of ['我的世界服务器什么时候开的？', '我们什么时候去的？', '自我介绍写了什么？', '我国有多少个省？', 'i7 处理器多少钱？', '你告诉我什么了？', '小满说「我想要什么」来着？']) assert.equal(subjectOf(q, [], 'fish'), null, q)
  // 在要建议的，「我」是在说自己的情况，答案多半是对方说过的
  for (const q of ['我手机不耐用，有什么建议吗？', '我周末想出门，求推荐', '我想换个键盘，推荐几个？', '我又把水洒键盘上了怎么办？', 'My phone dies by noon, any tips?', 'Can you suggest a gift for my sister?']) assert.equal(subjectOf(q, [], 'owner'), null, q)
  for (const q of ['我给小林推荐过哪本书？', '我听了谁的建议？', 'Which book was I recommended last week?']) assert.deepEqual([...subjectOf(q, [], 'owner').who.keys()], ['owner'], q)
  // 「我」也可能是照抄别人的话，别人那句对全了就不说它只对上一部分
  const copied = find(store(lines), '我喜欢吃什么火锅？', { asker: 'fish' }).items.find((x) => x.speaker === 'owner')
  assert.equal(copied.partial, undefined)
})

test('认名字：一个字的、虚词、纯数字不认，字母要整词对上，叫「主人」就是主人', () => {
  const who = (q, ...speakers) => [...(subjectOf(q, speakers, '')?.who.keys() ?? [])]
  assert.deepEqual(who('在哪见过主人', 'member:在', 'owner', 'member:小满'), ['owner'])
  assert.deepEqual(who('What may Jon want in 2024?', 'member:May', 'member:Jon', 'member:2024', 'member:Jonathan'), ['member:Jon'])
  assert.deepEqual(who('A+B 说过什么', 'member:A+B', 'member:A'), ['member:A+B'])
  assert.deepEqual(who('c.t 和 [x 说过什么', 'member:c*t', 'member:c.t', 'member:[x', 'member:\\d+'), ['member:c.t', 'member:[x'])
})

test('认名字：带括号、表情的昵称写短的也认；长的认了就不再认短的；常用词和冒名的「主人」不认', () => {
  const who = (q, ...speakers) => [...(subjectOf(q, speakers, '')?.who.keys() ?? [])]
  for (const nick of ['小林(测试)', '【群主】小林', '小林🐟', '🐟小林', '小林']) assert.deepEqual(who('小林早上喝什么？', `member:${nick}`), [`member:${nick}`], nick)
  assert.deepEqual(who('小林(测试)早上喝什么？', 'member:小林', 'member:小林(测试)'), ['member:小林(测试)'])
  assert.deepEqual(who('小林子早上喝什么？', 'member:小林', 'member:小林子'), ['member:小林子'])
  assert.deepEqual(who('小林子和小林早上喝什么？', 'member:小林', 'member:小林子').sort(), ['member:小林', 'member:小林子'])
  assert.deepEqual(who('今天大家吃什么？', 'member:今天', 'member:大家', 'member:什么'), [])
  assert.deepEqual(who('主人早上喝什么？', 'member:主人', 'owner'), ['owner'])
  // 没有昵称的、群号和私聊的编号都不是名字
  assert.deepEqual(who('member 和 claude 说过什么？', 'member', 'member:', 'claude', GROUP), [])
})

test('点了名：别人只提到名字的也列出来，标成只对上一部分', () => {
  const by = (who) => ({ speaker: `member:${who}` })
  const db = store([[0, '上班好累', by('小林')], [3000, '小林调去分公司了', by('南枝')], [6000, '下雨了', by('南枝')]])
  assert.deepEqual(find(db, '小林在哪里上班？').items.map((x) => [x.excerpt, x.partial === true]), [['上班好累', false], ['小林调去分公司了', true]])
  // 昵称正好是个东西的名字，问那样东西时照样翻得到
  const cola = store([[0, '放学了', by('可乐')], [3000, '可乐在冰箱里', by('南枝')], [6000, '下雨了', by('南枝')]])
  assert.ok(bodies(find(cola, '可乐放哪了？')).includes('可乐在冰箱里'))
})

test('点了名：别人说的再多，也挤不掉他自己说的；翻页不重不漏', () => {
  const by = (who) => ({ speaker: `member:${who}` })
  const db = store([
    ...Array.from({ length: 1500 }, (_, i) => [i * 100, `早上喝水第${i}杯`, by(i % 2 ? '阿澈' : '南枝')]),
    ...Array.from({ length: 20 }, (_, i) => [-100 * (i + 1), `我早上改成豆浆了${i}`, by('小林')]),
    ...Array.from({ length: 1500 }, (_, i) => [i * 100 + 50, `下雨了${i}`, by('南枝')]),
  ])
  const seen = []
  for (let offset = 0; offset < 600; offset += 30) seen.push(...find(db, '小林早上喝什么？', { limit: 30, offset }).items)
  assert.equal(new Set(seen.map((x) => x.factId)).size, 600)
  assert.equal(seen[0].speaker, 'member:小林')
  assert.equal(seen.filter((x) => x.speaker === 'member:小林').length, 20)
})

test('点了名：群里看不见的那句是谁说的、说了什么，不影响翻出来的', () => {
  const by = (who, readers = [GROUP]) => ({ speaker: `member:${who}`, readers })
  const ask = (query, secret) => searchFacts(store([
    [0, '我早上喝拿铁', by('阿澈')], [3000, '小林早上又喝豆浆', by('南枝')], [6000, '早上喝粥', by('南枝')], [9000, ...secret],
  ]), { query, asker: 'fish', audience: { mode: 'single', chat: GROUP } })
  for (const q of ['小林早上喝什么？', '小林呢？', '小林现在早上喝什么？', '我早上喝什么？']) {
    const base = ask(q, ['下雨了', by('阿澈', ['owner'])])
    for (const secret of [['我早上喝豆浆', by('小林', ['owner'])], ['小林早上喝茶', by('小林', ['owner'])], ['早上喝什么', by('早上', ['owner'])]]) assert.deepEqual(ask(q, secret), base, q)
  }
})

test('认名字：两个字只是别的词的一截时不算点名，后面接着别的话的照样认', () => {
  const who = (q, ...speakers) => [...(subjectOf(q, speakers, '')?.who.keys() ?? [])]
  for (const q of ['主人公叫什么？', '主人公的剑叫什么？', '游戏里主人公的剑叫什么？', '游戏主人公是谁', '主人翁精神是什么', '女主人公呢']) assert.deepEqual(who(q, 'owner'), [], q)
  for (const q of ['小雨伞放哪了？', '小雨衣在哪', '那把小雨伞呢']) assert.deepEqual(who(q, 'member:小雨'), [], q)
  for (const q of ['主人早上喝什么？', '主人的剑叫什么？', '主人公司在哪？', '主人生日是哪天？', '在哪见过主人', '昨天主人说了什么', '主人，剑叫什么？', '你问问主人吧']) assert.deepEqual(who(q, 'owner'), ['owner'], q)
  for (const q of ['小林的猫叫什么？', '小林早上喝什么？', '小林喜欢喝什么？', '介绍一下小林', '小林 生日', 'Where did 小林 go?']) assert.deepEqual(who(q, 'member:小林'), ['member:小林'], q)
  assert.deepEqual(who('小雨放学了吗？', 'member:小雨'), ['member:小雨'])
  // 切词会把名字的尾巴和后面的字连成一个词：小、七生、日；小、天上、次；小、新家
  for (const [name, ...rest] of [['小七', '生日是哪天？'], ['小天', '上次说了什么？'], ['小新', '家在哪？'], ['老六', '家在哪？'], ['小北', '上次说了什么？'], ['阿花', '生日是哪天？'], ['小安', '在哪上班？']]) {
    for (const q of rest) assert.deepEqual(who(name + q, `member:${name}`), [`member:${name}`], name + q)
  }
  for (const q of ['主人公园去了吗？', '主人群里说了什么？']) assert.deepEqual(who(q, 'owner'), ['owner'], q)
  assert.deepEqual(who('从小林那里借的书呢？', 'member:小林'), ['member:小林'])
  for (const [name, q] of [['小白', '小白菜多少钱？'], ['小龙', '小龙虾好吃吗？'], ['小书', '小书包什么颜色？'], ['小花', '小花瓶碎了吗？']]) assert.deepEqual(who(q, `member:${name}`), [], q)
  // 长名字、短名字都有人叫：是长的就是长的；长的说不准时，也不当成在问短的
  for (const [short, long, q] of [['小林', '小林子', '女朋友是谁？'], ['小雪', '小雪花', '生日是哪天？'], ['小新', '小新新', '生日是哪天？']]) {
    assert.deepEqual(who(long + q, `member:${short}`, `member:${long}`), [`member:${long}`], long + q)
    assert.deepEqual(who(short + q, `member:${short}`, `member:${long}`), [`member:${short}`], short + q)
  }
  assert.deepEqual(who('小雪花瓶放哪了？', 'member:小雪', 'member:小雪花'), [])
  // 同一句里又叫了他，主人公 还是要找的词，不切开
  const both = subjectOf('主人说的主人公叫什么？', ['owner'], '')
  assert.deepEqual([[...both.who.keys()], cutNames(['主人说的主人公叫什么'], both.names, both.words)], [['owner'], ['说的主人公叫什么']])
})

test('认名字：运行环境切不出中文词时，字对上就算', async () => {
  const real = Intl.Segmenter
  const cases = {
    没有这个功能: undefined,
    没有中文词表: class { segment(s) { return [{ segment: s, index: 0 }] } },
    一个字一个字地切: class { segment(s) { return [...s].map((segment, index) => ({ segment, index })) } },
    一建就报错: class { constructor() { throw new RangeError('no data') } },
  }
  try {
    for (const [name, fake] of Object.entries(cases)) {
      Intl.Segmenter = fake
      const rank = await import(`../fact-rank.mjs?segmenter=${encodeURIComponent(name)}`)
      const who = (q, ...speakers) => [...(rank.subjectOf(q, speakers, '')?.who.keys() ?? [])]
      assert.deepEqual(who('主人早上喝什么？', 'owner'), ['owner'], name)
      assert.deepEqual(who('小林子的猫叫什么？', 'member:小林', 'member:小林子'), ['member:小林子'], name)
      assert.deepEqual(who('What may Jon want?', 'member:Jon', 'member:Jonathan'), ['member:Jon'], name)
    }
  } finally {
    Intl.Segmenter = real
  }
})

test('切中文词的只建一次，不是每问一句、每看一行都建', async () => {
  const real = Intl.Segmenter
  let made = 0
  try {
    Intl.Segmenter = class extends real { constructor(...a) { super(...a); made++ } }
    const rank = await import('../fact-rank.mjs?segmenter=count')
    for (let i = 0; i < 20; i++) rank.subjectOf('主人早上喝什么？小林呢', ['owner', 'member:小林'], '')
  } finally {
    Intl.Segmenter = real
  }
  assert.equal(made, 1)
})

test('问主人公、小雨伞：不当成在问主人、小雨，说到答案的那句排第一', () => {
  const by = (who) => ({ speaker: `member:${who}` })
  const chat = ['捡到剑', '剑生锈了', '练剑好累', '买了把剑', '剑断了', '剑掉水里了'].flatMap((x, i) => [[10 + i * 200, `游戏里${x}`], [100 + i * 200, `打游戏${x}，睡了`]])
  const filler = Array.from({ length: 40 }, (_, i) => [5000 + i * 100, `今天第${i}件小事`, by('南枝')])
  const game = store([[0, '游戏里主人公的剑叫霜刃', { speaker: 'fish', role: 'assistant' }], ...chat, ...filler])
  for (const q of ['游戏里主人公的剑叫什么？', '主人公的剑叫什么？', '游戏主人公叫什么？']) assert.equal(bodies(find(game, q, { asker: 'fish' }))[0], '游戏里主人公的剑叫霜刃', q)
  const rain = store([[0, '小雨伞放在门口了'], [3000, '放学啦，东西放哪都行', by('小雨')], ...filler])
  const got = find(rain, '小雨伞放哪了？').items
  assert.equal(got[0].excerpt, '小雨伞放在门口了')
  assert.ok(got.every((x) => x.speaker !== 'member:小雨' || x.partial === true)) // 他那句只对上「放哪」
})

test('名字套着名字：长名字的人自己的话没翻到，也不当成在问短的那个', () => {
  const by = (who, extra = {}) => ({ speaker: `member:${who}`, ...extra })
  const lines = (child) => [
    ...(child ? [[0, '大家好', by('小林子', child)]] : []),
    [3000, '小林子喜欢喝豆浆', by('南枝')], [6000, '小林子生日是五月二号', by('南枝')], [9000, '下雨了', by('南枝')],
    [12000, '我喜欢喝拿铁', by('小林')], [15000, '我生日是三月五号', by('小林')],
  ]
  const db = store(lines({}))
  const asked = { '小林子喜欢喝什么？': ['小林子喜欢喝豆浆', '我喜欢喝拿铁'], '小林子生日是哪天？': ['小林子生日是五月二号', '我生日是三月五号'] }
  for (const [q, [right, wrong]] of Object.entries(asked)) {
    // 限了时间，翻的范围里没有小林子的话，也一样
    for (const opts of [{}, { since: '2026-11-02' }]) {
      const got = find(db, q, opts).items
      assert.equal(got[0].excerpt, right, q)
      assert.notEqual(got[0].partial, true, q)
      assert.equal(got.find((x) => x.excerpt === wrong)?.partial, true, q)
    }
  }
  // 问的就是小林时照旧
  assert.equal(bodies(find(db, '小林喜欢喝什么？'))[0], '我喜欢喝拿铁')
  assert.equal(bodies(find(db, '小林生日是哪天？'))[0], '我生日是三月五号')
})

test('名字套着名字：长名字的人说的话群里一句都看不见时，翻出来的跟没有这个人一样', () => {
  const by = (who, readers = ['fish', 'owner', GROUP]) => ({ speaker: `member:${who}`, channel: GROUP, readers })
  const ask = (audience, ...secret) => searchFacts(store([
    [3000, '小林子喜欢喝豆浆', by('南枝')], [9000, '下雨了', by('南枝')], [12000, '我喜欢喝拿铁', by('小林')], ...secret,
  ]), { query: '小林子喜欢喝什么？', audience }).items.map((x) => [x.excerpt, x.score, x.partial === true])
  const group = { mode: 'single', chat: GROUP }
  const hidden = [0, '大家好', by('小林子', ['fish', 'owner'])]
  assert.deepEqual(ask(group, hidden), ask(group, [0, '大家好', by('阿澈', ['fish', 'owner'])]))
  assert.notDeepEqual(ask(owner, hidden), ask(owner, [0, '大家好', by('阿澈', ['fish', 'owner'])])) // 主人看得见，就认得出小林子
  assert.equal(ask(group, [0, '大家好', by('小林子')])[0][0], '小林子喜欢喝豆浆')
})

test('挨着的两句中间有没有看不见的话，翻出来的都一样', () => {
  const open = { readers: ['fish', 'owner', GROUP] }
  const ask = (...secret) => searchFacts(store([
    [0, '周末去露营吗', open], ...secret, [2, '帐篷我来带', open], [3000, '露营的帐篷坏了', open], [6000, '露营真累', open], [9000, '下雨了', open],
  ]), { query: '露营谁带帐篷？', audience: { mode: 'single', chat: GROUP } })
  assert.deepEqual(ask([1, '这句只跟你说', { readers: ['fish', 'owner'] }]).items, ask([9001, '这句只跟你说', { readers: ['fish', 'owner'] }]).items)
})

test('点了名、没问从前：几次说法里新的在前；问从前的不动', () => {
  const by = { speaker: 'member:小林' }
  const db = store([[0, '我养了只猫，叫年糕', by], [30 * 1440, '我养了只猫，叫汤圆', by]])
  assert.equal(bodies(find(db, '小林养的猫叫什么？'))[0], '我养了只猫，叫汤圆')
  assert.equal(planQuestion('小林养的猫叫什么？', ['小林养', '猫叫']).still, true)
  for (const q of ['小林以前养的猫叫什么？', '小林养过哪些猫？', '小林什么时候养的猫？', 'what is the cat called now?']) assert.equal(planQuestion(q, q.split(/[\s？?]+/).filter(Boolean)).still, false, q)
})

test('点了名、没说「现在」：后来顺口提到的再多，说过答案的那条仍在前几条', () => {
  const by = (who) => ({ speaker: `member:${who}` })
  for (const name of ['小林', '小七']) {
    const db = store([
      [0, '我生日是三月五号', by(name)],
      ...['生日快乐', '生日蛋糕好看', '生日我忘了', '的生日礼物还没买', '生日去哪吃', '生日那天请假', '生日唱歌吧'].map((x, i) => [(i + 1) * 3000, name + x, by('南枝')]),
      [27_000, `下次${name}生日提醒我`, by('南枝')], [30_000, '生日过得很开心', by(name)],
    ])
    assert.deepEqual(bodies(find(db, `${name}生日是哪天？`)).slice(0, 2).sort(), ['我生日是三月五号', '生日过得很开心'].sort(), name)
  }
  // 别人说得更全时，他自己沾一点边的不提到前面
  const cat = store([[0, '小林养的猫叫年糕', by('南枝')], [3000, '养花好难', by('小林')], [6000, '下雨了', by('小林')]])
  assert.equal(bodies(find(cat, '小林养的猫叫什么？'))[0], '小林养的猫叫年糕')
})

test('夹在「的」后面的单个字也要找：小林的猫', () => {
  const by = (who) => ({ speaker: `member:${who}` })
  const db = store([[0, '我家猫是橘色的', by('小林')], [3000, '小林生日快乐', by('南枝')], [6000, '小林来了', by('阿澈')]])
  assert.equal(bodies(find(db, '小林的猫叫什么？'))[0], '我家猫是橘色的')
  assert.deepEqual(find(db, '小林的猫').items.length, find(db, '小林').items.length) // 关键词查询照旧
})

test('「现在」后面跟着怎么、哪里时也认得出来；出现在、发现在里的不是', () => {
  const plan = planQuestion('小林现在怎么上班？', ['小林现', '上班'])
  assert.equal(plan.latest, true)
  assert.deepEqual(plan.units.map((u) => u.key), ['小林', '上班'])
  assert.deepEqual(planQuestion('小林先后搬去哪些地方？', ['小林先后搬去']).units.map((u) => u.key), ['小林', '搬去'])
  const seen = planQuestion('这个词出现在哪里？', ['词出现'])
  assert.equal(seen.latest, false)
  assert.ok(seen.units.some((u) => u.key === '出现'))
})

test('提问翻到一半，那条被改成主人私聊里的话：群里看不到新的正文', () => {
  const group = { mode: 'single', chat: GROUP }
  const open = { channel: GROUP, readers: ['fish', 'owner', GROUP] }
  const db = store([[0, '昨天去公园钓鱼了', open]])
  assert.deepEqual(bodies(find(db, '昨天谁去公园钓鱼了', { audience: group })), ['昨天去公园钓鱼了'])
  // 别的进程正好在取正文之前写进来
  const prepare = db.prepare.bind(db)
  let wrote = false
  db.prepare = (sql) => {
    if (!wrote && sql.includes('json_each')) {
      wrote = true
      ingestFacts(db, [{ factId: 'f0', seq: 1, refId: 'r0', ts: T0, channel: 'claude:desk', speaker: 'owner', role: 'user', kind: 'utterance', topic: '', body: '昨天去公园钓鱼了，这句只跟你说', readers: ['fish', 'owner'] }])
    }
    return prepare(sql)
  }
  const got = find(db, '昨天谁去公园钓鱼了', { audience: group })
  assert.ok(wrote)
  assert.deepEqual(got.items, [])
})

test('提问带排除词：带标点也排得掉，排掉的再多也不占名额', () => {
  const db = store([[0, '小红周五晚上煮了番茄汤'], [10, '小红周五晚上煮了香菇汤']])
  for (const not of ['-香菇', '-香菇？', '-「香菇」']) assert.deepEqual(bodies(find(db, `小红周五晚上煮了什么汤 ${not}`)), ['小红周五晚上煮了番茄汤'], not)
  const many = store([[0, '阳台浇花 第一次'], ...Array.from({ length: 1100 }, (_, i) => [i + 1, `阳台浇花 下雨 ${i}`])])
  assert.deepEqual(bodies(find(many, '阳台浇花是哪天？ -下雨')), ['阳台浇花 第一次'])
})

test('只剩一个常用字的问句照关键词查', () => {
  const db = store([[0, '你去了吗'], [9000, '有吗，那个充电头'], [18000, '今天天气好']])
  assert.deepEqual(bodies(find(db, '去了吗')), ['你去了吗'])
  assert.deepEqual(bodies(find(db, '有吗？')), ['有吗，那个充电头'])
})

test('便条里带「谁」「哪」不算在提问：办完了照样认得出，不列成搁置', () => {
  const filler = Array.from({ length: 60 }, (_, i) => [i * 60, `今天第${i}件小事`])
  const db = store([...filler, [10 * 1440, '修水管已经搞定了']])
  const scan = (text) => scanStateDrift({ db, notes: [{ id: 'n1', status: 'open', text, created: new Date(T0).toISOString() }], audience: owner, nowMs: T0 + 40 * DAY })
  for (const text of ['修水管，谁会', '修水管，哪种好']) {
    const got = scan(text)
    assert.deepEqual(got.signals.map((s) => s.kind), ['note-resolved'], text)
    assert.deepEqual(got.dormantCandidates, [], text)
  }
})
