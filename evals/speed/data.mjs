// 编的数据：事实库里的旧话、主会话的长历史。固定种子，每次一样；人、群、号码全是编的（号码都在 tools/privacy-scan/fake-ids.json 的号段里）。
import { readersOfChat } from '../../packages/ledger-core/ledger-core.mjs'

export const OWNER = '10001' // 主人
export const GUEST = '10002' // 群友
export const SELF = '20000' // 大肥鱼
export const GROUP = '20000001'
export const GROUP2 = '20000002'
export const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 0xff)) // 编的账本密钥

const DAY = 86_400_000
/** 编的「现在」：旧话都落在它之前的两年里 */
export const NOW = Date.UTC(2026, 10, 19, 5, 0, 0)

/** 固定种子的随机数：同一个种子每次出一样的数 */
export function rng(seed) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)] }
}

// ---- 说话用的字：靠前的词出现得多，和真聊天一样有热词、有冷词 ----
const THINGS = ['桂花乌龙茶', '热干面', '机械键盘', '显示器', '周报', '毛线围巾', '阳台的薄荷', '二手相机', '拼图', '电饭煲', '游戏手柄', '台灯',
  '年糕', '蓝牙耳机', '书架', '自行车', '番茄炒蛋', '雨伞', '路由器', '咖啡豆', '帐篷', '羽绒服', '牙医预约', '吉他弦', '行李箱', '豆浆机',
  '投影仪', '绿萝', '火锅底料', '登山鞋', '手账本', '空气炸锅', '快递柜', '猫砂', '护照', '电动牙刷', '体检报告', '毕业照', '旧硬盘', '生日蛋糕']
const DOINGS = ['买回来了', '忘在公司了', '又坏了一次', '明天要拿去修', '洗干净放好了', '打算送人', '看了半天没下单', '比想的好用', '找了一晚上',
  '终于到货了', '不太满意', '想换个颜色的', '借给同事了', '下周再说吧', '拍了张照', '跟说明书对不上', '差点弄丢', '放在柜子最上面', '预算超了', '写进清单了']
const FEELINGS = ['有点累', '挺开心的', '懒得动', '睡不着', '饿了', '头有点疼', '心情一般', '松了口气', '哭笑不得', '想出去走走']
const FILLERS = ['话说', '对了', '刚才', '其实', '哈哈', '唉', '嗯', '你猜怎么着', '说真的', '顺便']
const PLACES = ['巷口那家', '公司楼下', '地铁站旁边', '老城区', '江边', '图书馆后面', '菜市场里', '商场三楼']

export function sentence(r) {
  // 平方以后靠前的词更常被挑到
  const thing = THINGS[Math.floor(r.next() ** 2 * THINGS.length)]
  const parts = [r.pick(FILLERS) + '，' + r.pick(PLACES) + '的' + thing + r.pick(DOINGS)]
  if (r.next() < 0.5) parts.push('今天' + r.pick(FEELINGS))
  if (r.next() < 0.3) parts.push('你说' + r.pick(THINGS) + '要不要也看看')
  if (r.next() < 0.15) parts.push('价钱大概' + (10 + r.int(900)) + '块')
  return { text: parts.join('，') + '。', topic: thing }
}

/** 编号写成字母：库会把五位以上的连号当成账号换掉，换了就对不上题了 */
const letters = (i) => i.toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[d])

const chatOf = (channel, chat) => readersOfChat(KEY, { channel, chat, ownerPseudo: null })
export const GROUP_AUD = chatOf('qq', `group:${GROUP}`)
const GROUP2_AUD = chatOf('qq', `group:${GROUP2}`)
export const GUEST_AUD = chatOf('qq', `private:${GUEST}`)
const OWNER_AUD = { principal: 'qq:private', readers: ['fish', 'owner'] }

/** 只有主人能看的话里埋的记号：在别的场合出现一次就是漏 */
export const SECRET = '只说给你听'

// ---- 针：主人两年里只提过一次的事、事后照口语问的那句、她翻的时候会用的关键词 ----
const NEEDLES = [
  ['阿姨家的柴犬改名叫麦芽了，之前叫土豆', '阿姨家柴犬改叫什么', '柴犬 改名'],
  ['牙医说左下那颗智齿最好在春节前拔掉', '智齿什么时候拔', '智齿 拔'],
  ['备用钥匙藏在鞋柜第二层的铁盒子里', '备用钥匙放哪了', '备用钥匙'],
  ['我对芒果过敏，吃了嘴唇会肿', '芒果过敏', '芒果 过敏'],
  ['那本讲潮汐的书是在旧书摊花十五块淘到的', '讲潮汐的书哪来的', '潮汐 书'],
  ['大学时候学过半年手语，现在只记得谢谢怎么比', '手语学过吗', '手语'],
  ['外婆的拿手菜是梅干菜扣肉，要蒸三个小时', '外婆拿手菜', '外婆 拿手菜'],
  ['新房间的窗帘定了墨绿色，尺寸是两米四', '窗帘定的什么颜色', '窗帘 颜色'],
  ['毕业那年去过一次敦煌，沙子灌了一鞋', '敦煌去过没有', '敦煌'],
  ['我把第一份工资买了一支钢笔，笔尖是细的', '第一份工资买了什么', '第一份工资'],
  ['小时候养过一只叫闪电的乌龟，冬眠以后就没醒', '乌龟叫什么名字', '乌龟 冬眠'],
  ['面试那家做卫星的公司，说两周内给答复', '卫星公司面试结果', '面试 卫星'],
  ['跑步膝盖疼，医生让我改成游泳', '膝盖疼医生怎么说', '膝盖疼 医生'],
  ['楼上装修到月底，每天八点开始打钻', '楼上装修到什么时候', '楼上 装修'],
  ['我最怕的虫子是衣鱼，看见会叫出来', '最怕什么虫子', '最怕 虫子'],
  ['爸爸的生日按农历过，是腊月初九', '爸爸生日农历哪天', '爸爸 生日'],
  ['考驾照科目二挂过两次，都是倒车入库', '科目二挂了几次', '科目二'],
  ['那首循环了一整晚的歌叫海边的信号灯', '循环一晚的歌叫什么', '信号灯 歌'],
  ['冰箱冷冻层最下面那袋是留给你的荔枝冰', '荔枝冰在哪', '荔枝冰'],
  ['我答应过冬至那天给你包荠菜馄饨', '冬至答应包什么', '冬至 馄饨'],
  ['签证材料还差一张银行流水', '签证材料差什么', '签证 流水'],
  ['高中同桌现在在南极科考站修发电机', '南极科考站是谁', '南极 同桌'],
  ['隔壁小孩把我的风筝挂在了梧桐树上', '风筝挂在哪了', '风筝'],
  ['买电视的保修单夹在字典的第三百页', '电视保修单放哪', '电视 保修单'],
  ['医生说我维生素D偏低，要多晒太阳', '维生素偏低', '维生素'],
  ['耳机左边没声音，客服让我寄到仓库换新', '耳机左边没声音客服', '耳机 客服'],
  ['我把闹钟铃声换成了蛙叫，结果更困了', '闹钟铃声换成什么', '闹钟 铃声'],
  ['下个月要当伴郎，西装还没有借到', '伴郎西装借到没', '伴郎 西装'],
  ['旧手机的解锁图案是一个反过来的七', '旧手机解锁图案', '旧手机 解锁'],
  ['那家关门的糖水铺最好喝的是陈皮红豆沙', '糖水铺最好喝的', '糖水铺'],
  ['我给阳台的多肉起名叫将军，因为它刺多', '多肉起名叫什么', '多肉 起名'],
  ['小区停电那晚我们用手机放了一整部默片', '停电那晚看了什么', '停电 默片'],
  ['会计说报销要在二十五号之前交发票', '报销发票几号前交', '报销 发票'],
  ['我第一次做戚风蛋糕塌成了一张饼', '戚风蛋糕做成什么样', '戚风蛋糕'],
  ['姐姐寄来的腊肠是广式的，偏甜', '腊肠是什么味的', '腊肠'],
  ['钓鱼那次唯一钓上来的是一只拖鞋', '钓鱼钓到什么', '钓鱼 拖鞋'],
  ['我把密码本换成了一本菜谱做伪装', '密码本伪装', '密码本 菜谱'],
  ['天文台的预约要提前两周抢', '天文台预约提前多久', '天文台 预约'],
  ['那条灰围裙是你画的图案印上去的', '灰围裙图案谁画的', '围裙 图案'],
  ['家里的猫体重五公斤半，兽医说该减肥', '猫体重兽医怎么说', '猫 体重'],
]

/**
 * 一库编的旧话。前面是普通聊天，针散在里面；主人的私话约六成，两个群和一位来客的占其余。
 * 回 { facts, needles: [{ factId, body, query, keywords }], readers: Map<factId, 谁能看> }。
 */
export function makeFacts(count, seed = 20261119) {
  const r = rng(seed)
  const facts = []
  const readers = new Map()
  const step = Math.floor((2 * 365 * DAY) / count)
  const needleAt = new Map(NEEDLES.map((n, i) => [Math.floor(((i + 0.5) * count) / NEEDLES.length), n]))
  const needles = []
  for (let i = 0; i < count; i++) {
    const needle = needleAt.get(i)
    const roll = needle ? 0 : r.next()
    const aud = roll < 0.6 ? OWNER_AUD : roll < 0.8 ? GROUP_AUD : roll < 0.92 ? GROUP2_AUD : GUEST_AUD
    const priv = aud === OWNER_AUD
    const mine = !needle && r.next() < 0.45
    const s = needle ? { text: needle[0] + '。', topic: '' } : sentence(r)
    const factId = `fact-${letters(i)}`
    readers.set(factId, aud.readers)
    if (needle) needles.push({ factId, body: needle[0], query: needle[1], keywords: needle[2] })
    facts.push({
      factId,
      refId: `m-${letters(i)}`,
      seq: i + 1,
      ts: NOW - (count - i) * step + r.int(Math.max(1, step >> 1)),
      channel: aud.principal,
      speaker: mine ? 'fish' : priv ? 'owner' : 'member:' + r.pick(['阿明', '小灰', '路人甲']),
      role: mine ? 'assistant' : 'user',
      kind: 'utterance',
      topic: s.topic,
      body: s.text + (priv && !needle && r.next() < 0.1 ? SECRET + '。' : ''),
      readers: aud.readers,
    })
  }
  return { facts, needles, readers }
}

/** 便条和看法：量不大，但搜旧话时会一起翻 */
export function makeNotes(count = 60, seed = 7) {
  const r = rng(seed)
  return Array.from({ length: count }, (_, i) => ({
    noteId: `note-${i}`, title: `记得${r.pick(THINGS)}${r.pick(DOINGS)}`, summary: '', status: r.next() < 0.3 ? 'open' : 'done',
    dormant: r.next() < 0.2, updatedTs: NOW - r.int(300) * DAY, readers: ['fish', 'owner'],
  }))
}

/** 库里从没提过的事：翻出东西来就是乱接 */
export const STRANGERS = ['量子纠错那篇论文你看懂没', '火星车登陆直播几点开始', '昨晚的流星雨错过了', '隔壁班的辩论赛赢啦', '潜水证到底难不难考',
  '新出的科幻片评分好高', '高铁又晚点四十分钟', '我在学怎么吹口琴', '博物馆的青铜器特展排队好长', '公园里的天鹅孵出来了']

/** 天天挂在嘴边的：库一大，一搜就是几千条 */
export const COMMON_QUERIES = ['热干面', '桂花乌龙茶买回来了没有', '机械键盘 又坏了', '周报 预算', '显示器想换个颜色']

// ---- 主会话的长历史（宿主存下来、还没过桥的样子；形状照 packages/fish-bridge/tools/golden-request） ----
const T = (text) => ({ type: 'text', text })
const freeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze) } return o }

/** 一次来回接着一次来回地往后编：主人私聊、桌面打字、群、看工具结果、爬塔局面、收尾假调用、系统提示副本都有。平均一条约 900 字节 */
export function historyMaker(seed = 31) {
  const r = rng(seed)
  let n = 0
  const id = (k) => `${k}-${++n}`
  const long = (k) => Array.from({ length: k }, () => sentence(r).text).join('')
  const routed = (head, text, mark, channel = 'qq') => ({
    id: id('u'), role: 'user', source: { kind: 'user', rpcId: `sys-im-${channel}-${NOW + n}-${n}-${mark}` }, content: [T(`${head}\n${text}`)],
  })
  const said = (...content) => ({ id: id('a'), role: 'assistant', content })
  const tool = (name, args, result) => {
    const callId = id('c')
    return [said({ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }), { id: id('r'), role: 'tool', toolCallId: callId, isError: false, content: [T(result)] }]
  }
  const sts = () => JSON.stringify({ screen: 'COMBAT', turn: n, hand: ['strike', 'defend', 'bash'], enemies: [{ id: 'jaw_worm', hp: 40 }], available_actions: ['play_card', 'end_turn'], pad: 'x'.repeat(400) })
  const systemPrompt = () => ({ id: id('s'), role: 'system', source: { kind: 'system-prompt' }, content: [T('系统提示' + long(40))] })
  /** 一个来回（几条消息） */
  const exchange = () => {
    const k = r.next()
    if (k < 0.5) return [routed(`（QQ 私聊 · 兔 · qq:private:${OWNER}）`, `<user_message qq="${OWNER}" nickname="兔" mid="m${n}">\n${long(1 + r.int(3))}\n</user_message>`, 'a'), said(T(long(1 + r.int(4))))]
    if (k < 0.62) return [{ id: id('u'), role: 'user', source: { kind: 'user', rpcId: `b1946ac9-${n}`, clientTimeZone: 'Asia/Tokyo' }, content: [T(long(2))] }, said(T(long(3)))]
    if (k < 0.72) return [routed(`（QQ 群「测试群」 · qq:group:${GROUP}）`, `<group_recent>\n${long(6)}\n</group_recent>\n<user_message qq="${GUEST}">@你 ${long(1)}</user_message>`, 'm'), said(T(long(1)))]
    if (k < 0.94) return [...tool('read', { file_path: `notes/${n}.md` }, long(60)), said(T(long(2)))]
    if (k < 0.98) return [...tool('sts', { action: 'look' }, sts()), said(T('出了一张。'))]
    if (k < 0.995) return [said({ type: 'tool-call', id: id('c'), name: 'acp tokens=', arguments: '{}' }), { id: id('r'), role: 'tool', toolCallId: `c-${n - 1}`, isError: true, content: [T('Error: unknown tool')] }, said(T('说完了。'))]
    return [systemPrompt()]
  }
  return { systemPrompt, exchange }
}

/** 编一段至少 count 条的历史，冻结好（宿主交来的消息对象是冻结的，各次请求之间复用同一批对象） */
export function makeHistory(count, seed) {
  const h = historyMaker(seed)
  const messages = [h.systemPrompt()]
  while (messages.length < count) messages.push(...h.exchange())
  // 一步一步往后加的时候不换系统提示：一换，前面的缓存本来就断，量不出桥动没动过旧话
  const more = () => { const next = h.exchange(); return next[0].role === 'system' ? more() : freeze(next) }
  return { messages: freeze(messages.slice(0, count)), more }
}

/** 她手上的工具说明：桥会改其中几件的字 */
export function makeTools() {
  const def = (name, description, props = {}) => ({ name, description, parameters: { type: 'object', properties: props } })
  const text = { type: 'string', description: '要说的话' }
  return freeze([
    def('her_leave', '留一句话给那个人。', { text }), def('send_meme', '斗图：按情绪发表情包。', { tag: text }), def('learn_meme', '把图收进图库', { imageUrl: text }),
    ...Array.from({ length: 60 }, (_, i) => def(`tool_${i}`, '编的工具说明'.repeat(20), { a: text, b: text })),
  ])
}
