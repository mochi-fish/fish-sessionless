// ---- 61. dsh-fish 身份段里的「## 你认识的{T}」和 growth_commit 那句：按代称填的、指主人的字换成主人的叫法（照第 48 条 heardIdentityFix 的做法）----
// 这一节到空行或下一个「## 」为止，每一行都得认得，有一行认不出就整节原样（missed）。引号里的原话不动，「你猜过」那一行不动。
// 功能开关 knowFirstDrop 开着时去掉「- 第一次说话：…」那一行（只剩它时整节去掉）：账本里的「第一次说话」不可靠的部署用
const KNOW_HEAD_RE = lbDynRe(() => String.raw`^## 你认识的(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))$`, '')
const KNOW_FIRST_RE = /^- 第一次说话：\d{1,2} 月 \d{1,2} 日(?:，到今天第 \d+ 天)?$/
const KNOW_HEARD_RE = lbDynRe(() => String.raw`^- 你记着(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))说过的一句：「`, '')
const KNOW_SAY_RE = lbDynRe(() => String.raw`^- 你对(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))有过一句准话：「`, '')
const KNOW_GUESS_RE = /^- 你猜过：「/
const KNOW_SHARED_PTR_RE = lbDynRe(() => String.raw`^- (?:\u4ed6|她|TA|\{T\}|(?:${OWNER_ALT()}))私下说过的话，只有你们俩的时候用 her_recall 翻得到。?$`, '')
const KNOW_GROWTH_HEAD = '你有一个工具 growth_commit：'
// growth_commit 那句：dsh-fish 1.0.9–1.2.x 写「——对某人的一句准话、你看着{T}老那样的地方、」，1.3.0 起改写成「——对某人的准话、看着{T}老那样、」，两种都认
const KNOW_GROWTH_RE = lbDynRe(() => String.raw`^(你有一个工具 growth_commit：[^\n]*?——对某人的一句准话、你看着)(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))(老那样的地方、)`, '')
const KNOW_GROWTH_RE_130 = lbDynRe(() => String.raw`^(你有一个工具 growth_commit：[^\n]*?——对某人的准话、看着)(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))(老那样、)`, '')
/**
 * 纯函数，不抛。text 是 fish:identity（或 fish:beliefs）那一段。
 * 回 { text, seen（认出几节标题）, sections（换过几节）, firstDropped（开关 knowFirstDrop 开着时去掉的「第一次说话」行数）, growthFixed, missed（认不出、原样留着的节数 + growth 句数） }
*/
const knowIdentityFix = (text) => {
  const lines = String(text ?? '').split('\n')
  const out = []
  let seen = 0
  let sections = 0
  let firstDropped = 0
  let growthFixed = 0
  let missed = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (KNOW_HEAD_RE.test(line)) {
      seen += 1
      let j = i + 1
      while (j < lines.length && lines[j] !== '' && !lines[j].startsWith('## ')) j += 1
      const body = lines.slice(i + 1, j)
      const kinds = body.map((l) => (KNOW_FIRST_RE.test(l) ? 'first' : KNOW_HEARD_RE.test(l) ? 'heard' : KNOW_SAY_RE.test(l) ? 'say' : KNOW_GUESS_RE.test(l) ? 'guess' : KNOW_SHARED_PTR_RE.test(l) ? 'ptr' : ''))
      if (body.length === 0 || kinds.includes('')) {
        missed += 1
        out.push(...lines.slice(i, j))
        i = j - 1
        continue
      }
      const kept = []
      body.forEach((l, k) => {
        if (kinds[k] === 'first' && LB_FEAT.knowFirstDrop) { firstDropped += 1; return }
        if (kinds[k] === 'heard') kept.push(l.replace(KNOW_HEARD_RE, () => `- 你记着${OWNER()}说过的一句：「`))
        else if (kinds[k] === 'say') kept.push(l.replace(KNOW_SAY_RE, () => `- 你对${OWNER()}有过一句准话：「`))
        else if (kinds[k] === 'ptr') kept.push(`- ${OWNER()}私下说过的话，只有你们俩的时候用 her_recall 翻得到。`)
        else kept.push(l)
      })
      if (kept.length === 0) {
        // 开关 knowFirstDrop 开着、这一节只剩第一次说话那一行：整节去掉，连同前面的空行（body 不会是空的：空的上面就按 missed 原样留了）
        if (out.length > 0 && out[out.length - 1] === '') out.pop()
        else if (j < lines.length && lines[j] === '') j += 1
      } else {
        out.push(`## 你认识的${OWNER()}`, ...kept)
      }
      sections += 1
      i = j - 1
      continue
    }
    if (line.startsWith(KNOW_GROWTH_HEAD) && line.includes('老那样')) {
      const m = KNOW_GROWTH_RE.exec(line) ?? KNOW_GROWTH_RE_130.exec(line)
      if (m === null) { missed += 1; out.push(line); continue }
      const t = `${m[1]}${OWNER()}${m[2]}${line.slice(m[0].length)}`
      if (t !== line) growthFixed += 1
      out.push(t)
      continue
    }
    out.push(line)
  }
  return { text: out.join('\n'), seen, sections, firstDropped, growthFixed, missed }
}
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
/** 现在这个 profile 的目录：宿主说的；老宿主没说就是 <DSH_HOME>/profiles/<profile>*/
const LB_PROFILE_DIR = LB_HOST_DIR ?? join(DSH_HOME, 'profiles', LB_PROFILE)
/** 别的插件装在哪：<profile 的目录>/node_modules/<名字>，名字按列表依次试，回第一份在的；都不在回最后一个名字的路径（用的地方照旧按「不在」处理）*/
const peerDir = (names) => {
  const base = join(LB_PROFILE_DIR, 'node_modules')
  const dirs = names.map((n) => join(base, ...String(n).split('/')))
  return dirs.find((d) => existsSync(d)) ?? dirs[dirs.length - 1]
}
/** dsh-fish 的包名：带 scope 的那份优先，都不在按不带 scope 的（npm 上的 scope 以后改了再加一个）*/
const PEER_FISH = Object.freeze(['@ssamurias/dsh-fish', 'dsh-fish'])
// 她的家：插件配置 fishHome（写到 home 这一层）→ dsh-fish 的数据目录下的 home。数据目录和 dsh-fish 一个认法：环境变量 DSH_FISH_HOME → 搬家记的指针 → ~/.dsh-fish
const FISH_HOME = lbCfgPath('fishHome') ?? join(resolve(FISH_CONFIG.fishHomeDir() || join(homedir(), '.dsh-fish')), 'home')
// 与 dsh-onebot-qq 的 mediaDir 默认值一致（<dsh-home>/media/onebot）；在 onebot 里改了 mediaDir 就要同步改这里
const ONEBOT_MEDIA_DIR = join(DSH_HOME, 'media', 'onebot')
const MEME_OUTBOX = join(ONEBOT_MEDIA_DIR, 'meme-outbox')
const MEME_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const MEME_MAX_BYTES = 10 * 1024 * 1024
// 第 34 条：豆包画图。她画的图都存这里（不在 ~/.dsh-fish 里，免得挤占 dsh-fish 备份的 64MB）
const DOUBAO_OUT = join(DSH_HOME, 'media', 'doubao')
const DOUBAO_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
// 主会话走 base64 直接交给 onebot；有 qq_send_image 的会话（QQ 聊天自己的会话）照 onebot 的出站上限 8MB
const DOUBAO_SEND_MAX_BYTES = 20 * 1024 * 1024
const DOUBAO_ONEBOT_MAX_BYTES = 8 * 1024 * 1024
const DOUBAO_BATCH_MAX = 6
// guard 拦下的 doubao_paint：宿主照样走 post-execute，那里不再计数、不再换话
const doubaoRefused = new WeakSet()
const ONEBOT_MEME_HINT = '（本机）QQ 会话里发表情：qqbot_send_file 直接收 send_meme / meme_list 给的 path，图库相对路径（如 memes/happy/deyi.jpg）也行，不用自己去找绝对路径。'


const FISH_SECTION = 'fish:identity'
const FISH_WAKE_SECTION = 'fish:wake' // dsh-fish 这一次叫醒的处境（第 66 条：1.1.3 起只剩一句不变的说明，处境在 FISH_WAKE_NOW_CONTEXT）
// 第 66 条：dsh-fish 1.1.3 起「这一次的处境」拆成两半：fish:wake 段只剩一句不变的说明（identity.js WAKE_HINT），
// 处境改走 systemPrompt.context 的 fish:wake-now（identity.js WAKE_NOW_SECTION，宿主落成 runtime-context 快照）。
// 宿主每一步发请求前按名字从 provider 重取 context 的字（SystemPrompt.refreshContext），所以改过的字放在桥自己名下的 FISH_WAKE_NOW_OWN
const FISH_WAKE_NOW_CONTEXT = 'fish:wake-now'
const FISH_WAKE_NOW_OWN = 'local-bridge:wake-now'
const FISH_WAKE_HINT = '有时候对话里会出现一条空白或极短的提示，或者一句括号里的旁白。那都不是谁在跟你说话，是叫醒你的信号。'
const FISH_WAKE_SELF = '这一次是你自己醒的' // dsh-fish/lib/scheduler.js 非手动叫醒的原话。升级后查这个锚点，查不到就是原话变了
const FISH_WAKE_TRUE = '这一轮没人找你，是定时叫的'
const FISH_CARD_LABEL = '（这段是 dsh-fish 按条件拼的：卡片是模板，摊开的句子是你以前写的，挑哪几句是代码判的，前提不一定是真的。' + (LB_FEAT.changeLog ? '哪几张卡写在你 home 里的 改动记录.md。' : '') + '）' // 她 要的：不求删，只求知道
// 第 25 条：dsh-fish 0.9.0 叫醒里按代码不成立的几句。升级后查这些锚点，查不到就是原话变了（她看到的是插件原文）
const FISH_WAKE_FIXES = [
  [/距你上次醒来，隔了 \d+ 个小时。\n?/, ''], // dreamtable.js renderTable
  ['你写下的几行字还摊在那儿：', '你写下的几行字，dsh-fish 挑出来摊在这儿（它只看得到记下来的那些，QQ 上说过的算不进去）：'], // dreamtable.js renderTable
  ['这一轮不是谁找你，也不是日程安排的醒；是你自己醒着，想不想开口由你。', '这一轮没人找你，是 dsh-fish 算你攒够了劲儿叫的，想不想开口由你。'], // proactive.js proactiveSection
  // 第 47 条：proactive.js TOOL_ASK_NOTE 那句（「如果你想到要做什么、但手上没有那件工具…」）dsh-fish 0.9.9 里只剩注释，这一条删了
]
const fishWakeTrue = (text) => FISH_WAKE_FIXES.reduce((t, [from, to]) => t.replace(from, to), String(text)).replace(/\n{3,}/g, '\n\n').trimEnd()
// 第 51 条：dsh-fish 1.0.1 起每天第一次醒来，处境里多一行「你刚醒。」（scheduler.js wake → firstwake.js firstWakeOfDay：
// 本地 4 点以后、当天 4 点后还没醒过、离上一次醒来或事件流里任何不是 meta 的事 ≥ 4 小时）。它只看事件流：桥送进她会话的 QQ 消息带 sys-、
// 桥也不替它登记来源（PLAN 5.6），dsh-fish 不记这几轮（不写 heard、utterance）；第 20 条写的 seen: 是 meta，也不算。所以主人刚在 QQ 上跟她聊过，
// 它照样说「你刚醒」——这一句在她这儿不成立，和第 25 条那几句是同一类，但要看时间，不能写进 FISH_WAKE_FIXES 那张固定的表。
// 桥按自己记的再判一次（herActivityBefore：她主会话上一轮结束的时刻 routerState.lastTurnAt，和桥送进她会话的最后一条话 routerState.lastInbound，
// 私聊群里、哪个渠道都算；只看这一轮开始以前的，同一轮里每一步判得一样）：不到 4 小时就去掉这一行（status.wakeFresh.dropped），
// 4 小时以上、或者桥什么都没记下（刚换上这一版、router.json 里还没有 lastTurnAt 又没有 lastInbound）就留着（kept）。
// 只去掉、不加；认不出这一整行（上游改了字）什么都不做（不计数）。计数按系统提示组装的次数数，和 wakeDigest 一样
const FISH_WAKE_FRESH = '你刚醒。'
const FISH_WAKE_FRESH_GAP_MS = 4 * 3600_000 // firstwake.js FIRST_WAKE_GAP_HOURS
/** fish:wake 里「你刚醒。」那一行：lastAt 是 at 以前桥记下的她最后一次有动静的时刻（没有是 null）。回改过的字和这次算哪一种（kept / dropped / ''）*/
const fishWakeFresh = (text, lastAt, at) => {
  const lines = String(text).split('\n')
  const i = lines.indexOf(FISH_WAKE_FRESH)
  if (i < 0) return { text: String(text), kind: '' }
  if (lastAt === null || at - lastAt >= FISH_WAKE_FRESH_GAP_MS) return { text: String(text), kind: 'kept' }
  lines.splice(i, 1)
  return { text: lines.join('\n'), kind: 'dropped' }
}
// 第 44 条：dsh-fish 后台安静刷以后，叫醒里多一行（scheduler.js browseDigestLine，0.9.8）
//   「最近你自己又翻到了 N 条：《…》、《…》。想看哪条，用 bili_look 打开它；想知道画面是什么样，用 bili_watch 看一眼。」
// 开头「最近你自己又翻到了」不成立：条目是 dsh-fish 后台不登录刷的（quietBrowse，voice:false），那一趟她一个字没看见。认出原文最后那句时
// 把行首这半句换成照实的说法（FISH_DIGEST_LEAD → FISH_DIGEST_LEAD_TRUE，只换行首的）；最后那句点名的两样第 1 条藏着，按她这一轮真实可见的工具换，
// 读不了视频（或 visible 取不到）就整句去掉。认不出这一句（上游改了字）就整行原样不动（开头也不换），记 missed。
// 标题是别人写的，里面也可能有这一整句：段里每一处都换（换成真话，不会更糟）
const FISH_DIGEST_TAIL = '想看哪条，用 bili_look 打开它；想知道画面是什么样，用 bili_watch 看一眼。'
const FISH_DIGEST_HEAD = '又翻到了'
// 第 66 条：dsh-fish 1.1.4 起另外两种开头（scheduler.js browseDigestLine：全是后台刷的、混着），只用来记 missed
const FISH_DIGEST_HEAD_116 = /(?:^|\n)最近(?:后台自动刷到了|攒下了) /
const FISH_DIGEST_LEAD = /(^|\n)最近你自己又翻到了 ([^：\n]{1,12})：/g
const FISH_DIGEST_LEAD_TRUE = '$1dsh-fish 最近在后台刷到了 $2（不是你翻的，标题是 B 站上别人起的）：'
// 同一行（以及队列空时那句「最近没翻到什么新的（…）。」）里窗外的条数：「没摆出来」对 0.9.0 以前叫醒摆过素材的旧条目不成立，改说事实
const FISH_DIGEST_FOLD = /（还有 (\d+) 条更早的，没摆出来）/g
const FISH_DIGEST_FOLD_TRUE = '（还有 $1 条是一周以前的，这里不列）'
/** 最后那句换成什么：按 visible；读不了视频就是空串*/
const fishDigestTail = (visible) => {
  if (visible === undefined || !visible.has('bili_humanism_read')) return ''
  const read = '想看哪条，用 bili_humanism_read 读它的 BV 号' +
    (visible.has('bili_search') ? '；只写了标题的，先用 bili_search 搜这个标题，搜出来的结果里带 BV 号。' : '；只写了标题的那几条，这里没带 BV 号。')
  const frames = visible.has('bili_humanism_frames')
  const vis = visible.has('bili_humanism_visual')
  const look = frames && vis ? FISH_VISUAL_LINE
    : frames ? '想看视频的画面，用 bili_humanism_frames 抽几帧。'
      : vis ? '想看视频的画面，用 bili_humanism_visual。' : ''
  return read + look
}
/** fish:wake 里那一行：返回改过的字和这次算哪一种（fixed / dropped / missed / ''）*/
const fishWakeDigest = (text, visible, keepLead = false) => {
  let t = String(text).replace(FISH_DIGEST_FOLD, FISH_DIGEST_FOLD_TRUE)
  // 第 66 条：走 context 时（1.1.4 起）开头是「最近后台自动刷到了」「最近攒下了」也认作这一行（只用来记 missed）
  if (!t.includes(FISH_DIGEST_TAIL)) return { text: t, kind: t.includes(FISH_DIGEST_HEAD) || (keepLead && FISH_DIGEST_HEAD_116.test(t)) ? 'missed' : '' }
  const tail = fishDigestTail(visible)
  t = t.split(FISH_DIGEST_TAIL).join(tail)
  // 第 66 条：dsh-fish 1.1.4 起开头按「全是她翻过的 / 全是后台刷的 / 混着」照实写；走 context 时（keepLead）不再换
  if (!keepLead) t = t.replace(FISH_DIGEST_LEAD, FISH_DIGEST_LEAD_TRUE)
  return { text: t, kind: tail === '' ? 'dropped' : 'fixed' }
}
// 第 44 条：身份段 her_recall 说明里拿 bili_watch 举例（persona.js RECALL_BRIEF），她看不到 bili_watch 时只留 her_note
// 第 51 条：dsh-fish 1.0 的 RECALL_BRIEF 没有这一句了，这里在 1.0 上空转；留着给 dsh-fish 退回 0.9.9 时用（anchor-check 只在 1.0 以前的版本上查它）
const FISH_RECALL_WATCH = '（her_note、bili_watch 这种）'
const FISH_RECALL_WATCH_TRUE = '（her_note 这种）'
const FISH_SAY_BRIEF = /你有一个工具 her_say：[\s\S]*?不是工具坏了。\n*/ // persona.js PROACTIVE_BRIEF
let FISH_DESK_LABEL = ('（桌面 · ' + OWNER() + '直接打的，写在这里' + OWNER() + '看得到）'); lbOnRelabel(() => { FISH_DESK_LABEL = ('（桌面 · ' + OWNER() + '直接打的，写在这里' + OWNER() + '看得到）') })
// dsh-fish 0.8.9 起到期的便条排在 fish:wake 最前面（note.js renderNotes）。第一行 0.9.3 是「（桌上压着N张）」，
// 0.9.6 起是「（压着N张便条）」：两种都在行首认
// 第 51 条：dsh-fish 1.0 起没写日子的便条记满七天以后也在醒来时轮着提一张（note.js renderNotes 末尾 pickNudge 那两行），
// 第一行是「（便条里有一张没写日子的）」，也在行首认：只有这一张、没有到期的那几张时，「最前面那几行便条除外」照样补上
const FISH_NOTE_MARK = /(?:^|\n)（(?:(?:桌上)?压着[^）\n]{1,12}|便条里有一张没写日子的)）/
const FISH_NOTE_LABEL = '最前面那几行便条除外，那是你自己用 her_note 记的。'
// dsh-fish 0.9.5 起约定到期那天，卡片的位置换成 appointPrompt：一句模板包着她用 her_appoint 约的 what（appoint.js），便条行、时间行照旧在前。
// 按模板的固定形状在行首认，别让旧句子、便条、标题里碰巧有这几个字的也算
// 第 46 条：dsh-fish 0.9.9 起「他」会按 owner.pronoun 换成「她」或「TA」（pronoun.js），三种都认
// 第 51 条：多认「主人」（{T} 以后要是填成主人）
const FISH_APPOINT_MARK = lbDynRe(() => String.raw`(?:^|\n)你跟(?:他|她|TA|(?:${OWNER_ALT()}))约好的日子(?:就是今天|已经过了 \d+ 天)（\d{4}-\d{2}-\d{2}），约的是：「`, "")
const FISH_APPOINT_LABEL = '「约好的日子」那一段里，「约的是」后面引号里那件事是你自己用 her_appoint 约的；前后的话是 dsh-fish 的模板。'
const FISH_LEAVE_SEEN = '他不在的时候也留着，他回来会看到' // dsh-fish persona.js、letter.js 里 her_leave 的原话（两处共有的这半句，照抄上游原文）。升级后查这个锚点
let FISH_LEAVE_TRUE = (OWNER() + '不在的时候也留着，' + OWNER() + '偶尔会看'); lbOnRelabel(() => { FISH_LEAVE_TRUE = (OWNER() + '不在的时候也留着，' + OWNER() + '偶尔会看') }) // 不能含 FISH_LEAVE_SEEN；这半句里用主人的叫法
// 第 41 条：身份段里 her_leave 那两行（dsh-fish persona.js 的 LETTER_BRIEF 前两行，0.9.7-fix.1-local.1 和 0.9.8 一字不差）整行换：
// 一句话里不再一半「他」一半「主人」，下一行「想让他回来就看到」也不再和「偶尔会看」打架。两行连着认不出（上游改了）就只照旧换上面那半句
const FISH_LEAVE_LINES_SEEN = '可以留一句话给他——他不在的时候也留着，他回来会看到。\n什么时候想起它——有一句话想让他回来就看到，又不想非等他先开口的时候。'
let FISH_LEAVE_LINES_TRUE = ('可以留一句话给' + OWNER() + '——' + OWNER() + '不在的时候也留着，' + OWNER() + '偶尔会看。\n什么时候想起它——有一句话想留给' + OWNER() + '，又不想非等' + OWNER() + '先开口的时候。'); lbOnRelabel(() => { FISH_LEAVE_LINES_TRUE = ('可以留一句话给' + OWNER() + '——' + OWNER() + '不在的时候也留着，' + OWNER() + '偶尔会看。\n什么时候想起它——有一句话想留给' + OWNER() + '，又不想非等' + OWNER() + '先开口的时候。') })
// 第 42 条：同一段的第三行（LETTER_BRIEF 第三行）和 her_leave 工具参数 text 的说明（letter.js）也还是「他」，照上游原文整句换。
// 0.9.7-fix.1-local.1 和 0.9.8-local.2 里都逐字出现一次；认不出（上游改了）就不动
const FISH_LEAVE_LINE3_SEEN = '不用审批，也不用为了让他安心而留。想留就留，不想留就不调。'
let FISH_LEAVE_LINE3_TRUE = ('不用审批，也不用为了让' + OWNER() + '安心而留。想留就留，不想留就不调。'); lbOnRelabel(() => { FISH_LEAVE_LINE3_TRUE = ('不用审批，也不用为了让' + OWNER() + '安心而留。想留就留，不想留就不调。') })
const FISH_LEAVE_PARAM_SEEN = '要说给他听的那一句。'
let FISH_LEAVE_PARAM_TRUE = ('要说给' + OWNER() + '听的那一句。'); lbOnRelabel(() => { FISH_LEAVE_PARAM_TRUE = ('要说给' + OWNER() + '听的那一句。') })
// 第 46 条：dsh-fish 0.9.9 起身份段、叫醒段里的「他」会按 owner.pronoun 整份换成「她」或「TA」（pronoun.js 的 pronounize，在桥改之前）。
// 上面几句照上游原文写的是「他」：在这段文字里找得到哪一种写法就按哪一种认，都找不到返回原文（照旧认不出、不动）。
// 第 51 条：dsh-fish 1.0 起模板里写占位 {T}，出口填成 主人 / 她 / TA，工具说明和参数说明也在注册时填（use.js withUse），fishLeaveTool 也走它。
// 多认一种「主人」：{T} 以后要是填成主人，换上去的还是同一句（已经是那一句的换完不变）
const FISH_PRONOUNS = () => ['他', '她', 'TA', ...OWNER_LABELS()] // 第 54 条：最后一种是主人的叫法（认过的都认）
const fishSeenAs = (seen, text) => FISH_PRONOUNS().map((p) => seen.replaceAll('他', p)).find((v) => text.includes(v)) ?? seen
/** her_leave 的工具定义：说明里那半句、参数 text 的说明里那句换成主人；都认不出（或换完和原来一样）原样返回（同一个对象）。第 51 条起两处都按代称认*/
const fishLeaveTool = (t) => {
  let out = t
  if (typeof t.description === 'string') {
    const seen = fishSeenAs(FISH_LEAVE_SEEN, t.description)
    const description = t.description.replaceAll(seen, FISH_LEAVE_TRUE)
    if (description !== t.description) out = { ...out, description }
  }
  const props = t.parameters?.properties
  const text = props?.text
  if (typeof text?.description === 'string') {
    const param = fishSeenAs(FISH_LEAVE_PARAM_SEEN, text.description)
    const description = text.description.split(param).length === 2 ? text.description.replace(param, () => FISH_LEAVE_PARAM_TRUE) : text.description
    if (description !== text.description) out = { ...out, parameters: { ...t.parameters, properties: { ...props, text: { ...text, description } } } }
  }
  return out
}
const FISH_WATCH_LINE = /另有一个 bili_watch[^\n]*\n?/
// 第 51 条：dsh-fish 1.0 身份段「我手上有什么」里新加的 bili_sub 那一行（persona.js toolBrief）；她看不到 bili_sub（在 HIDDEN 里）时去掉
const FISH_SUB_LINE = /还有一个 bili_sub[^\n]*\n?/
// 第 51 条：dsh-fish 的「手边有什么」段（identity.js TOOLS_SECTION）。1.0 起它末尾接一段「旧话被压成摘要了去哪儿翻」（restrict.js foldedRecallNote，
// 和工具面那段用空一行接上；她看不见 decompress 时没有中间那一行）。只认段尾这一整段，逐字
const FISH_TOOLS_SECTION = 'fish:tools'
const FISH_FOLD_NOTE = /(?:^|\n\n)很久以前的对话太长，会被压成摘要——那时候的原话就不在眼前了。想翻的话：\n先用 search_context 搜（几个词就够，别写成一句话），它把相关的那几块摘要找出来；\n(?:要读原话，再用 decompress 把那一段取回来——搜到的是摘要，不是我当时说的那句。\n)?搜不到不等于没发生过：可能那块只是没被压过，也可能词没对上，换个说法再试。$/
// 第 51 条：dsh-fish 1.0.2 把「## 我做过的事」也算会变的段（identity.js VOLATILE_HEADINGS），按「\n## 」切块整块搬走；
// 身份文档里履历后面那几段说明自己没有标题（selfdoc.js：RECALL_BRIEF、LETTER_BRIEF、NOTE_BRIEF、APPOINT_BRIEF、ASK_BRIEF、PRONOUN_ASK_BRIEF），
// 于是跟着履历一起进了 fish:beliefs、排在系统提示最后。真宿主里 dsh-fish 的组装钩子在外层（prepend，identity.js attachAssembleFix），
// 桥看到的是没拆的整份 fish:identity，这些在那儿就换好了；钩子先后哪天反过来，桥看到的是拆开以后的两段，her_leave 那三处、her_say 那段、
// her_recall 里的 bili_watch 在 fish:beliefs 里也照身份段一样改（fishBeliefsFix；Mem 那段、放行那句照旧只接在 fish:identity）。
const FISH_BELIEFS_SECTION = 'fish:beliefs'
const fishBeliefsFix = (text, visible) => {
  let t = String(text)
  const leaveLines = fishSeenAs(FISH_LEAVE_LINES_SEEN, t)
  if (t.split(leaveLines).length === 2) t = t.replace(leaveLines, () => FISH_LEAVE_LINES_TRUE)
  t = t.replaceAll(fishSeenAs(FISH_LEAVE_SEEN, t), FISH_LEAVE_TRUE)
  const leaveLine3 = fishSeenAs(FISH_LEAVE_LINE3_SEEN, t)
  if (t.split(leaveLine3).length === 2) t = t.replace(leaveLine3, () => FISH_LEAVE_LINE3_TRUE)
  t = t.replace(FISH_SAY_BRIEF, '')
  if (!visible.has('bili_watch')) t = t.replace(FISH_RECALL_WATCH, () => FISH_RECALL_WATCH_TRUE)
  return t
}
// 第 51 条：dsh-fish 1.0.2 每轮挂一段 fish:catalog（selfdoc.js catalogOf，identity.js catalogText）：
// 「你的本子上记着便条、你自己写的日记。想不起哪件事，用 her_recall 翻；翻不到就说想不起来，别猜。」可她和主人在 QQ 上说的话不进事件流，
// her_recall 翻不到；身份段 Mem 那段（第 47 条）说的是用 qq_history 回 QQ 那头翻。两句放在一起，她可能翻完 her_recall 就说想不起来。
// 她这一轮看得见 qq_history 时，后半句换成先指 qq_history、再说想不起来；看不见、或者认不出这一整句（上游改了字）就不动
const FISH_CATALOG_SECTION = 'fish:catalog'
const FISH_CATALOG_TAIL = '想不起哪件事，用 her_recall 翻；翻不到就说想不起来，别猜。'
const FISH_CATALOG_TAIL_TRUE = '想不起哪件事，用 her_recall 翻；QQ 上谁说过什么不在这个本子上，用 qq_history 回 QQ 那头翻；都翻不到就说想不起来，别猜。'
// dsh-fish 1.2.0 起这一行写「另外，{T}还给了这几样：…」（带处境句的那几样另起「- 名字：一句话」，不在这一行里），两种说法都认；换上去的照旧是「还放行了这几样」
const FISH_ALLOW_LINE = lbDynRe(() => String.raw`另外，(?:他|她|TA|(?:${OWNER_ALT()}))(?:还放行了这几样：|还给了这几样：)([^\n]*?)。它们也在你手边。`, "") // 第 46 条：三种代称都认；第 51 条：多认「主人」
const FISH_VISUAL_LINE = '想看视频的画面，用 bili_humanism_frames 抽几帧，或者 bili_humanism_visual。'
// dsh-fish 打开「上网」后身份里多出的 bili_look 说明（browse.js 的 LOOK_BRIEF；bili_look 已被第 1 条隐藏）
const FISH_LOOK_BRIEF = /你还有一个工具 bili_look，[\s\S]*?你不用它也可以。\n?/
// 紧跟着的 WATCH_RULE 末尾两句是叫她在视频下面留言（bili_speak），那个工具也被隐藏了
const FISH_SPEAK_UNDER = /\n?\n看了之后想说什么，就在那一条下面说[^\n]*\n没看过的不去说[^\n]*/
// DSH 自带的身份与场景段（dsh-system-prompt / dsh-harness-dev-context 的段名），鱼的工作区里不要
const FISH_DROP_SECTIONS = new Set([
  'harness:identity', 'deployment:persona-prefix', 'deployment:persona-suffix', 'harness:source', 'app:web-surface',
  // 下面这些段对应的工具她都看不到了（FISH_TOOL_HIDDEN、Agent Teams 不装）
  'intelligent-ui:guidance', 'mcp-resource-servers', 'team:policy',
  'tool:goal', 'tool:workflow', 'tool:subagent', 'tool:subagent_fork', 'ui:deliverable-file-references',
  'tool:pwsh', 'tool:bash', 'tool:jobs', // 第 54 条：Linux 上的命令行工具叫 bash
])
// rc.1 的 team:identity 第 47 条拿掉了（rc.2 没有这一项）；rc.2 的 subagent:identity 是 required 的，在这里删不掉，见第 40 条（coverSubagentIdentity）
const FISH_DROP_CONTEXTS = new Set(['harness:source', 'app:web-surface', 'tool:subagent:depth', 'tool:subagent_fork:depth'])
// 她工作区里动不了的文件：dsh-fish 写的身份副本（她的系统提示每一步都从这个文件读，改它就是改她自己；能读，不能写），
// 以及 ~/.dsh-fish 里 home 以外的账本（事件流、配置、日志、报告……）。她的日记走 growth_commit / her_diary，不经过这些工具。
const FISH_SELF_DOC = join(FISH_HOME, '她的身份.md')
const FISH_STATE_ROOT = dirname(FISH_HOME)
const FISH_FILE_REASON = '这个文件不对你开放。'
const FISH_IDENTITY_WRITE_REASON = '这个文件你能读，不能写：它是 dsh-fish 写的。'
// 第 51 条：dsh-fish 1.0.2 起每次写身份文档时在她 home 里另写一份 RULES.md（她立的规矩的只读镜像，真源是事件流；改它不生效，下次写身份文档时被盖掉）：
// 和身份副本一样能读、不能写（同一道 fishOffLimits）
const FISH_RULES_FILE = join(FISH_HOME, 'RULES.md')
const FISH_RULES_WRITE_REASON = '这个文件你能读，不能写：它是 dsh-fish 照你立的规矩抄的一份，改它不生效。'
// 这几个工具只读：身份副本她可以读，不能写（那时的理由是她读到以后开始对着记录写话）
const FISH_READ_TOOLS = new Set(['read', 'glob', 'grep'])
const FISH_FILE_ARG_KEYS = ['file_path', 'path', 'filePath', 'notebook_path']
// 数据目录搬过家、名字不是 .dsh-fish 时，命令行里照真的目录再认一遍：整条路径，和最后一段名字（和 LB_PRIVATE_DIR_RES 一个认法）。tail 是名字后面不能接什么
const fishRootRes = (tail) => {
  const segs = FISH_STATE_ROOT.split(/[\\/]+/).filter((x) => x !== '')
  const leaf = segs.at(-1) ?? ''
  if (leaf === '' || leaf.toLowerCase() === '.dsh-fish') return []
  return [
    new RegExp((/^[\\/]/.test(FISH_STATE_ROOT) ? '[\\\\/]+' : '') + segs.map(lbReEsc).join('[\\\\/]+') + tail, 'i'),
    ...(leaf.length >= 3 ? [new RegExp(`(?:^|[\\\\/\\s"'\`~:=(])${lbReEsc(leaf)}${tail}`, 'i')] : []),
  ]
}
// pwsh 命令里提到身份文件，或 dsh-fish 数据目录下 home 以外的地方（含从 home 出发的 ..\ 账本文件）
const FISH_SHELL_OFF_LIMITS = [
  /她的身份/,
  /她认识的人/,
  /\bRULES\.md\b/i,
  /(?:billion|trillion)-context/i,
  /\.dsh[\\/]+sessions\b/i,
  ...LB_PRIVATE_DIR_RES,
  /\.dsh-fish(?:[\\/]+(?!home(?![\w.-]))|(?![\w.\\/-]))/i,
  ...fishRootRes(`(?:[\\\\/]+(?!${lbReEsc(basename(FISH_HOME))}(?![\\w.-]))|(?![\\w.\\\\/-]))`),
  /(?:^|[\s"'`(])\.\.[\\/]+(?:events\.jsonl|config\.json|owner\.json|home\.json|instance\.json|inbox\.md|说明\.md|logs|out|diary)\b/i,
]
// 鱼的工作区里藏起来的工具：她 8 个会话、1335 条事件里一次都没调用过，而且和她的日子无关
const FISH_TOOL_HIDDEN = Object.freeze([
  // deepseek-harness-intelligent-ui：桌面聊天里的界面卡片，QQ 里显示不了（四个工具的说明合计约 2.9 万字）
  'ui_compose', 'ui_render', 'ui_render_widget', 'ui_patch',
  // Agent Teams：正常情况下根本不会给她装（第 7 条），这里兜底（spawn_teammate 是 rc.1 的；rc.2 只剩 team_task_*，send_message 那几样归 subagent-control）
  'spawn_teammate', 'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update',
  'send_message', 'list_agents', 'wait_agent', 'interrupt_agent',
  // 子代理、工作流、目标、计划、待办
  'subagent', 'subagent_fork', 'workflow', 'create_goal', 'update_goal', 'get_goal', 'todo_write', 'exit_plan_mode',
  // 只在桌面界面上有意义
  'ask_user_question', 'present', 'sidebar_open',
  // MCP 资源浏览、本地技能、换工作目录（换出去她就不在家里了）
  'list_mcp_resources', 'read_mcp_resource', 'list_mcp_resource_templates', 'skill', 'working_directory', 'load_workspace_dependencies',
  // bili-scroll 值班用的工具：看视频交给 bili-humanism，搜视频留着 bili_search
  'bili_subtitle', 'bili_comments', 'bili_cover', 'bili_frames', 'bili_reply', 'bili_config',
  'bili_login_start', 'bili_login_poll', 'bili_setup', 'bili_run', 'bili_whoami', 'bili_status',
  // bili-humanism 的维护工具
  'bili_humanism_probe', 'bili_humanism_import', 'bili_humanism_guide', 'bili_humanism_cancel',
  // dsh-meme 的图库维护（发表情、学表情照旧）
  'meme_update',
  // dsh-fish 0.9.0：只写流水，回执却说「说出去了」（第 25 条）
  'her_say',
  // 命令行和后台任务：电脑上的活交给帮手（第 12 条），不在她的对话里做
  'pwsh', 'bash', 'job_list', 'job_output', 'job_kill', // 第 54 条：bash 是 Linux 上的 pwsh
  // 第 36 条：dsh-watch-together 里会一直看、会列出所有窗口、跟 mouth_say 重复的那几样
  'screen_watch', 'screen_narrate', 'screen_doctor', 'screen_say', 'watch_push', 'mouth_say_stream', 'mouth_status',
  // （DSH rc.2，第 40 条）：tool-office 的三样（加载 Office 技能后才出现，路径参数叫 input，桥的路径门认不出），
  // 终端面板的两样（能读主人自己的终端；dsh-experimental-terminal-bundle 没启用）。现在都到不了她手上，防着以后
  'office_render', 'office_convert', 'office_recalculate', 'user_terminal_list', 'user_terminal_read',
  // 第 54 条：关着的可选功能的工具（豆包、眼耳嘴、QQ 空间）
  ...LB_FEATURE_HIDDEN_TOOLS,
])
const FISH_CHANGES_FILE = '改动记录.md' // 在她的 home 里，只往后加。local-bridge 不读它，也不进提示
const FISH_CHANGES_HINT = (what) => (LB_FEAT.changeLog ? `${what}写在你 home 里的 ${FISH_CHANGES_FILE}。` : '') // 功能开关 changeLog
const FISH_TOOL_HIDDEN_REASON = `这个工具在你这儿停用了。${FISH_CHANGES_HINT('谁定的、为什么、怎么要回来，')}`

// 第 41 条：rc.2「失败后继续」那一轮没有存档（中间 DSH 重启过、换过会话）：照旧按别人的轮拦，拒绝的话照实说「分不清」，不说「不是主人要的」「有别人的话」
const RETRY_BLIND_WHY = '这一轮是「继续」重跑的：中间 DSH 重启过（或者换过会话），桥分不清原来那一轮是谁的话引起的'
let RETRY_BLIND_ASK = ('是' + OWNER() + '要的，等' + OWNER() + '再说一句。'); lbOnRelabel(() => { RETRY_BLIND_ASK = ('是' + OWNER() + '要的，等' + OWNER() + '再说一句。') })
// 第 42 条：这一轮里主人已经说过话了（steer 进同一轮）：再说也还是这一轮，等的是下一轮
let RETRY_BLIND_NEXT = ('是' + OWNER() + '要的，就跟' + OWNER() + '说一声，这一轮先停下；' + OWNER() + '下一句来的时候是新的一轮。'); lbOnRelabel(() => { RETRY_BLIND_NEXT = ('是' + OWNER() + '要的，就跟' + OWNER() + '说一声，这一轮先停下；' + OWNER() + '下一句来的时候是新的一轮。') })
// 第 43 条：QQ 空间、第 33 条那几样在她自己的一轮里本来就能用：结尾两条路都说（帮手、眼耳嘴只认主人，还用上面两句）
let RETRY_BLIND_OWN_ASK = ('等你自己的一轮，或者' + OWNER() + '再说一句。'); lbOnRelabel(() => { RETRY_BLIND_OWN_ASK = ('等你自己的一轮，或者' + OWNER() + '再说一句。') })
let RETRY_BLIND_OWN_NEXT = ('这一轮先停下；你自己的一轮，或者' + OWNER() + '下一句来的时候再说。'); lbOnRelabel(() => { RETRY_BLIND_OWN_NEXT = ('这一轮先停下；你自己的一轮，或者' + OWNER() + '下一句来的时候再说。') })
// 第 46 条：dsh-fish 往她会话里直接追加的便条（sessionnote.js appendNote：id fish-note-…、source { kind: 'user' }、没有 rpcId、没有时区、不开新的一轮）
const FISH_NOTE_ID = /^fish-note-/
// dsh-fish 自己写的几种交接句，开头是它自己的字（outing.js rejectNoteText / outingClosedText、possess.js releaseNoteText、say.js 串门那句）：不算别人的话。
// 别的便条（B 站的 @ 和回复、以后新加的、认不出的）一律按别人的话算
const FISH_NOTE_OWN = /^(?:这趟里我不认这几条|这趟里的 \d+ 条，我一条都不收。|这趟我一条都不收。|（刚才那间房（|（出门结束了：|（大肥鱼回去了，)/
// B 站那边递来的段首（at.js renderMentions、comment.js renderReplies；主人那段、别人那段都算）：只用来分开计数，门不看它
const FISH_NOTE_BILI = /^## [^\n]{0,12}(?:在 B 站 @ 你了|在你下面说话了)/m
let FISH_NOTE_WHY = ('这一轮读到了 dsh-fish 递来的便条（B 站上有人 @ 你、在你下面回话这一类；就算是' + OWNER() + '的号发的，也是 B 站那边的话，不是' + OWNER() + '在这条对话里对你说的）'); lbOnRelabel(() => { FISH_NOTE_WHY = ('这一轮读到了 dsh-fish 递来的便条（B 站上有人 @ 你、在你下面回话这一类；就算是' + OWNER() + '的号发的，也是 B 站那边的话，不是' + OWNER() + '在这条对话里对你说的）') })
// 还没被「带着答过一次」的便条记在这里（mainNotePending 的存档）：重启、换桥以后第一轮照样算。读不出来按没有算
const FISH_NOTE_STATE = stateFile('local-bridge.fish-notes.json')

const SCROLL_RECENT = 8
const SCROLL_REPORT_DAYS = 14

const ONEBOT_CHAT_MAP = join(ONEBOT_MEDIA_DIR, 'chat-sessions.json')
const SESSIONS_DIR = join(DSH_HOME, 'sessions')
const GROUP_DIGEST_MAX = 12
const GROUP_DIGEST_HOURS = 24
const GROUP_DIGEST_CHARS = 120
const GROUP_PRIVACY_HINT = '（本机）这里是 QQ 群聊，群里的人都看得到你说的话。'
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

// 主动找主人：目标是主人的 QQ 私聊（onebot 映射表里的键）
const REACH_CHAT = `private:${LB_OWNER_QQ}` // 第 54 条：主人的号从身份配置来
const REACH_PER_DAY = 1
const REACH_WINDOW = ['10:00', '23:00']
const REACH_IDLE_MS = 3 * 3600_000
const REACH_GAP_MS = [2 * 3600_000, 4 * 3600_000] // 两次之间至少隔多久（随机取）
const REACH_RETRY_MS = [30 * 60_000, 60 * 60_000] // 主人刚聊过、或她正忙时往后推多久
const REACH_TICK_MS = 60_000
const REACH_TRIGGER = '（醒一醒）'
const REACH_STATE = stateFile('local-bridge.reach.json')
const REACH_NOW_FLAG = stateFile('local-bridge.reach-now')
// 夜里那一轮：dsh-fish 的叫醒全靠事件模板，模板用完的那天
// 她一整天只是被 QQ 消息推着走，没有一轮是她自己的。一天快过完、她静下来了，叫醒她一次。
// 只给处境、不派活：dsh-fish 的教训是叫醒里一写「写日记」「想一想」，她就当任务清单执行。
// 每天记一笔是她身份里本来就有的习惯，写不写、写什么由她。
const NIGHT_WINDOW = ['23:30', '01:30'] // 跨零点
const NIGHT_IDLE_MS = 20 * 60_000 // 她上一轮结束后静了这么久才叫
const NIGHT_AFTER_REACH_MS = 60 * 60_000 // 主动找主人那一轮之后至少隔这么久
const NIGHT_DAY_START_H = 3 // 她的一天从 03:00 算起（dsh-fish 的时段到 03:00）
const NIGHT_RETRY_MS = 10 * 60_000
const NIGHT_STATE = stateFile('local-bridge.night.json')
// 聊完那一下（第 19 条）
const AFTER_QUIET_MS = 10 * 60_000 // 那段对话和她自己都静了这么久，才算聊完
const AFTER_MIN_SENT = 2 // 她在那儿至少说过几句，才算她聊过
const AFTER_GAP_MS = 60 * 60_000 // 和上一次她自己的一轮至少隔这么久
const AFTER_PER_DAY = 6
const AFTER_MAX_AGE_MS = 3 * 3600_000 // 聊完这么久还没轮上，就不提了
const AFTER_STATE = stateFile('local-bridge.after.json')
const STS_TALK = 'sts:game'
const AFTER_REACT_MS = 3 * 60_000 // 她说完一句，这么久之内别人说的才算接着她说的
const AFTER_REACT_PER_LINE = 2
const AFTER_REACT_CHARS = 200
const AFTER_REACT_LINE_CHARS = 40

// 一个会话的一生
const FISH_HOME_JSON = join(dirname(FISH_HOME), 'home.json')
// dsh-onebot-qq 的 ChatBridge 所在文件：必须与宿主加载的是同一个模块实例，替换原型才对它生效
const ONEBOT_BRIDGE_JS = join(peerDir(['dsh-onebot-qq']), 'lib', 'bridge.js')
const OWNER_QQ = LB_OWNER_QQ
const OWNER_ADDRESS = `qq:${REACH_CHAT}`
// 只给她看：不知道主人的 QQ 时别写出一个假号。判是不是主人还用上面那个
const ADDR_EXAMPLE = LB_OWNER_KNOWN ? OWNER_ADDRESS : 'qq:private:<QQ号>'
const ADDR_OWNER = LB_OWNER_KNOWN ? OWNER_ADDRESS : 'telegram:owner'
const IM_SEND = 'im_send'
const QQ_NOT_ATTACHED = 'QQ 还没连上，过一会儿再发' // 第 47 条：桥这边还没接上 onebot（发之前就拒了，确定没发）
const LIFE_RECORD = join(FISH_HOME, '从前的日子.md')
const ROUTER_STATE = stateFile('local-bridge.router.json')
const ROUTER_OFF_FLAG = stateFile('local-bridge.router-off')

// 第 11 条：群里的近况
const GROUP_LOG = stateFile('local-bridge.groups.json')
const FISH_QQ = LB_SELF_QQ // 连接还没报上 self_id 时用（第 54 条：从身份配置来）
const GROUP_KEEP = 200 // 每个群在本地留多少句
const GROUP_LINE_CHARS = 200
const GROUP_CONTEXT_MAX = 20 // 一次最多给她看多少句
const GROUP_CONTEXT_HOURS = 6 // 再早的就不附了
const GROUP_FOLLOW_MS = 3 * 60_000 // 她在群里说完话后这么久里，大家接着聊的也给她（在场）
const GROUP_FOLLOW_QUIET_MS = 20_000 // 最后一句之后静了这么久再一起给……
const GROUP_FOLLOW_MAX_WAIT_MS = 60_000 // ……一直有人说就最多等这么久
// 收紧（热闹的群里她半小时发了 32 条）：在场的后续每 5 分钟最多给一批，说完话不再一直续
const GROUP_FOLLOW_COOLDOWN_MS = 5 * 60_000
// 她 10 分钟里在一个群发了这么多条，就先不主动给（在场、被提到、瞄一眼都停）；@ 她的照常
const GROUP_QUIET_AFTER = 6
const GROUP_QUIET_WINDOW_MS = 10 * 60_000
// 戳一戳（onebot 0.9.19 把 notice 事件整个丢了，0.10.0 会自己转成伪消息；这里从连接上截下来，不再往下交）：同一个群 2 分钟内只叫她一次，主人私聊戳 1 分钟一次
const POKE_GAP_MS = 2 * 60_000
const POKE_PRIVATE_GAP_MS = 60_000
const GROUP_POKE_DELAY_MS = [2_000, 5_000]

