// 中文状态题：全是编的，固定种子生成，每次逐字节相同。
//
// 量几件事（公开的英文题量不到）：
//   history   一个人的同一件事改过几次，问「先后有过哪些」，每次说的都要翻出来
//   current   同样的几句话，问「现在是什么」，最新的那句要排第一
//   stale     和 current 同一批题，换个问法量：最新的那句前面不能有同一件事的旧说法
//   bare      同样的事，问的时候不写「现在」（小林住在哪里？），最新的那句也要排第一
//   negation  有人说不要、有人说要，问「谁不……」，说不要的那句要排第一
//   unsaid    问从没说过的事，不能当成翻到了（只量说得出「没有」或「只对上一部分」的引擎）
//
// 分 dev 和 held 两套：句式、名字、事情都不重复。调参只看 dev，held 只在最后跑。

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// say：改了以后怎么说（同一件事每次换一种说法）；aside：提到旧值但不是在说现状；now / bare / all：三种问法
// chat 是 when 和 what 凑出来的闲话，一段聊天里不重样
const SETS = {
  dev: {
    people: ['小林', '阿澈', '南枝', '老周', '豆子', '青禾', '阿满', '小鹿'],
    things: [
      { vals: ['杭州', '成都', '厦门', '大连', '昆明'], say: ['我搬到{v}了，箱子还没拆', '房子退了，这周起住{v}', '搬家搬完啦，{v}这边楼下就有菜市场'], aside: ['{v}的桂花糕是真的好吃', '朋友从{v}寄了一箱橘子'], now: '{p}现在住在哪里？', bare: '{p}住在哪里？', all: '{p}先后搬去过哪些地方？' },
      { vals: ['美式', '拿铁', '乌龙茶', '柠檬水', '豆浆'], say: ['我早上改喝{v}了', '之前那个喝腻了，早饭现在配{v}', '医生让我换，早上只喝{v}'], aside: ['楼下新开的店{v}第二杯半价', '谁把{v}洒键盘上了'], now: '{p}现在早上喝什么？', bare: '{p}早上喝什么？', all: '{p}早上喝的东西换过哪几样？' },
      { vals: ['3000', '8080', '5173', '9200', '7001'], say: ['测试服务的端口改成 {v} 了', '端口又冲突，测试服务挪到 {v}', '以后测试服务走 {v}，别连错'], aside: ['{v} 这个数字看着好眼熟', '昨晚步数刚好 {v}'], now: '{p}的测试服务现在用哪个端口？', bare: '{p}的测试服务用哪个端口？', all: '{p}的测试服务端口都改成过多少？' },
      { vals: ['骑车', '坐地铁', '开车', '走路', '坐公交'], say: ['我上班改成{v}了', '天冷了，这阵子{v}上班', '算了算时间，还是{v}上班最稳'], aside: ['周末{v}去了趟郊外', '新闻里说{v}的人变多了'], now: '{p}现在怎么上班？', bare: '{p}怎么上班？', all: '{p}上班的方式换过哪些？' },
      { vals: ['吉他', '尤克里里', '电子琴', '口琴', '架子鼓'], say: ['原来那样不练了，改学{v}，手指好痛', '老师建议我换成学{v}', '报了个班，往后只学{v}'], aside: ['隔壁半夜弹{v}', '二手网站上{v}好便宜'], now: '{p}现在在学什么乐器？', bare: '{p}在学什么乐器？', all: '{p}学过哪些乐器？' },
    ],
    neg: [
      { no: '我不吃香菜，一点都不行', yes: '我超爱吃香菜，多放点', q: '谁不吃香菜？' },
      { no: '我没有报名马拉松', yes: '我报名马拉松了，下个月跑', q: '谁没报名马拉松？' },
      { no: '周五聚餐我不去了，你们玩', yes: '周五聚餐我去，帮我留个座', q: '周五聚餐谁不去？' },
      { no: '这部电影我没看过', yes: '这部电影我看过两遍了', q: '谁没看过这部电影？' },
    ],
    never: ['{p}的摩托车是什么牌子？', '{p}去埃及看过金字塔吗？', '{p}借给谁一本菜谱？', '{p}的毕业论文写的是什么？', '{q}现在住在哪里？', '{q}在学什么乐器？'],
    when: ['今天', '昨晚', '下午', '刚才', '中午', '一早', '午休时', '睡前', '回家路上', '出门前', '周末', '半夜'],
    what: ['风好大', '头有点晕', '吃了碗面', '一首歌循环了好久', '猫把杯子推下去了', '雨停了出去走走', '快递到了', '早起了一回', '楼上装修好吵', '打完一局，赢了', '手机没电了', '看到一个好笑的表情包', '想去看海', '写了一堆文档', '牙有点疼', '钥匙差点落在家', '收了三件衣服', '听见有人放烟花', '把灯泡换了', '和前台聊了几句', '煮糊了一锅粥', '找到半年前的票根', '被闹钟吓醒', '洗了两双鞋'],
  },
  held: {
    people: ['言言', '柏舟', '小满', '阿鲸', '知夏', '老陶', '团子', '景行'],
    things: [
      { vals: ['京都', '札幌', '福冈', '名古屋', '神户'], say: ['下个月起我就在{v}生活了', '签了{v}的新房子，钥匙拿到了', '调去{v}，今晚第一次睡新家'], aside: ['{v}的樱花照片好好看', '梦见自己在{v}迷路'], now: '{p}目前住在什么城市？', bare: '{p}住在什么城市？', all: '{p}都在哪些城市住过？' },
      { vals: ['会计', '翻译', '店长', '编辑', '讲师'], say: ['我转行做{v}了', '今天入职，头衔是{v}', '老东家待不下去，新工作是{v}'], aside: ['表姐当{v}好多年了', '电视剧里那个{v}演得真好'], now: '{p}如今做什么工作？', bare: '{p}做什么工作？', all: '{p}做过哪几份工作？' },
      { vals: ['十点', '十一点', '凌晨一点', '九点半', '凌晨两点'], say: ['我把睡觉时间定在{v}了', '作息又变了，{v}准时关灯睡觉', '跟自己约好，睡觉不能晚过{v}'], aside: ['那家店{v}打烊', '直播{v}开始'], now: '{p}最近几点睡觉？', bare: '{p}几点睡觉？', all: '{p}的睡觉时间改过哪几次？' },
      { vals: ['蓝色', '墨绿', '樱粉', '银灰', '橘色'], say: ['头发染成{v}了，还挺显白', '去理发店补染，这次头发是{v}', '头发颜色又换了，{v}'], aside: ['买了把{v}的伞', '窗帘想换成{v}'], now: '{p}现在头发是什么颜色？', bare: '{p}头发是什么颜色？', all: '{p}的头发染过哪些颜色？' },
      { vals: ['仓鼠', '乌龟', '鹦鹉', '兔子', '金鱼'], say: ['原来那只送人了，新养了只{v}', '之前的送给表弟了，我现在养{v}', '那只托给邻居养了，我改养{v}'], aside: ['公园里看到好大一只{v}', '小朋友画的{v}好可爱'], now: '{p}现在养的是什么宠物？', bare: '{p}养的是什么宠物？', all: '{p}养过哪些宠物？' },
    ],
    neg: [
      { no: '我对花生过敏，不能吃', yes: '花生我天天吃，不过敏', q: '谁不能吃花生？' },
      { no: '合同我还没签', yes: '合同我签好寄出去了', q: '合同谁还没签？' },
      { no: '下周露营我不参加', yes: '下周露营我参加，帐篷我带', q: '下周露营谁不参加？' },
      { no: '我不会游泳', yes: '我会游泳，小时候学的', q: '谁不会游泳？' },
    ],
    never: ['{p}的帆船叫什么名字？', '{p}在哪家医院拔的智齿？', '{p}跟谁学的木工？', '{p}参加过几次辩论赛？', '{q}目前住在什么城市？', '{q}养的是什么宠物？'],
    when: ['早上', '傍晚', '前天', '刚刚', '下班后', '午饭后', '开会时', '等车时', '洗澡前', '天亮前', '礼拜天', '夜里'],
    what: ['空调开太低了', '跑完步好累', '早餐店关门了', '一本书看到一半', '狗子在门口等我', '下雪了', '忘带伞', '赶一份报告', '电梯坏了爬楼', '一关卡了好久', '耳机找不到了', '看了个好玩的视频', '约了人爬山', '改稿子改到头大', '腰有点酸', '买到最后一个面包', '给绿植浇了水', '水管漏了一地', '路口堵了半小时', '听了一场讲座', '把旧照片翻了出来', '杯子磕了个口', '排队排了好久', '擦了一遍窗户'],
  },
}

const fill = (t, o) => t.replace(/\{(\w)\}/g, (_, k) => o[k])

/** 一套题里有几段互不相干的聊天，每段一个库。返回 [{ id, docs, qs }]，和公开题的格式一样。 */
export function zhState(half, { worlds = 8, seed = 20261230 } = {}) {
  const S = SETS[half]
  const out = []
  for (let w = 0; w < worlds; w++) {
    const r = rng(seed + w * 7919 + (half === 'held' ? 1 : 0))
    const pick = (a) => a[Math.floor(r() * a.length)]
    const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] } return b }
    const lines = [] // { day, who, text, tag }
    const qs = []
    const everyone = shuffle(S.people)
    const people = everyone.slice(0, 5)
    S.things.forEach((t, ti) => {
      // 两个人都有这件事：另一个人的说法是干扰
      for (const p of shuffle(people).slice(0, 2)) {
        const n = 2 + Math.floor(r() * 3)
        const vals = shuffle(t.vals).slice(0, n)
        const says = shuffle(t.say)
        const days = shuffle([...Array(60).keys()]).slice(0, n).sort((a, b) => a - b)
        const tag = `s${ti}-${p}`
        vals.forEach((v, i) => lines.push({ day: days[i], who: p, text: fill(says[i % says.length], { v }), tag: `${tag}-${i}` }))
        // 换掉以后又提到旧值，但不是在说现状
        lines.push({ day: Math.min(60, days[n - 1] + 1), who: p, text: fill(pick(t.aside), { v: vals[0] }), tag: '' })
        const gold = vals.map((_, i) => `${tag}-${i}`)
        qs.push({ q: fill(t.all, { p }), gold, type: 'history' })
        for (const type of ['current', 'bare']) qs.push({ q: fill(type === 'bare' ? t.bare : t.now, { p }), gold: [gold[n - 1]], stale: gold.slice(0, -1), type })
      }
    })
    S.neg.forEach((g, gi) => {
      const [a, ...rest] = shuffle(people)
      lines.push({ day: Math.floor(r() * 60), who: a, text: g.no, tag: `n${gi}` })
      for (const b of rest.slice(0, 2)) lines.push({ day: Math.floor(r() * 60), who: b, text: g.yes, tag: `y${gi}-${b}` })
      qs.push({ q: g.q, gold: [`n${gi}`], type: 'negation' })
    })
    // {q} 是没在这段聊天里出现过的人
    for (const t of S.never) qs.push({ q: fill(t, { p: pick(people), q: everyone[5] }), gold: [], type: 'unsaid' })
    const chat = shuffle(S.when.flatMap((a) => S.what.map((b) => `${a}${b}`)))
    for (const text of chat.slice(0, 260)) lines.push({ day: Math.floor(r() * 61), who: pick(people), text, tag: '' })
    const ordered = shuffle(lines).sort((x, y) => x.day - y.day)
    const idOf = new Map()
    const docs = ordered.map((l, i) => {
      const id = `m${i}`
      if (l.tag) idOf.set(l.tag, id)
      return { id, text: `${l.who}：${l.text}`, who: l.who, said: l.text, role: 'user', ts: Date.UTC(2026, 0, 1) + l.day * 86_400_000 + i * 60_000, sess: `day${l.day}` }
    })
    const map = (t) => idOf.get(t)
    out.push({ id: `${half}-${w}`, docs, qs: qs.map((q, i) => ({ id: `${half}-${w}-${i}`, q: q.q, type: q.type, gold: q.gold.map(map), ...(q.stale ? { stale: q.stale.map(map) } : {}) })) })
  }
  return out
}

/** ranked 是引擎给的编号，按名次排。返回这道题在各项上的得分。 */
export function scoreState(q, ranked) {
  if (q.type === 'history') return { history: q.gold.filter((g) => ranked.slice(0, 5).includes(g)).length / q.gold.length }
  if (q.type === 'negation') return { negation: ranked[0] === q.gold[0] ? 1 : 0 }
  const at = ranked.indexOf(q.gold[0])
  const old = q.stale.map((s) => ranked.indexOf(s)).filter((i) => i >= 0)
  if (q.type === 'bare') return { bare: at === 0 ? 1 : 0 }
  return { current: at === 0 ? 1 : 0, stale: at >= 0 && old.every((i) => i > at) ? 1 : 0 }
}
