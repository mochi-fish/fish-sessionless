// 第 48 条：主人在 QQ 上的话记成 heard 之前，从桥送进她会话的一条 -a 里取出主人自己说的字（交给 dsh-fish 的 pickHearSentence 之前）。
// 行内的媒体、卡片这类标签（onebot cq.js 的 [图片] [表情包:…] [语音] [视频] [文件:…] [卡片:…] [分享:…] [联系人:…] [位置] [戳一戳]，
// 桥补成 [图片:路径] 的、第 38 条的 [引用里的图片:…]），先整个去掉再看这一行还剩什么：onebot 把图和字拼在同一行（「[图片:x.jpg]你看这个」），不能整行扔
const HEARD_INLINE_RE = /\[(?:图片|表情包|语音|视频|文件|卡片|分享|联系人|位置|戳一戳|引用里的图片)(?:[:：][^\]\n]*)?\]/g
// 行首的 @号 / @全体成员（cq.js 拼成 `@${qq}`、'@全体成员'）
const HEARD_AT_RE = /^(?:@(?:\d+|全体成员)\s*)+/
// onebot 的信封（chat.js wrapUserMessage：<user_message qq="协议给的数字号" nickname="…" mid="…">\n正文\n</user_message>）
const HEARD_ENVELOPE_RE = /<user_message\b([^>]*)>([\s\S]*?)<\/user_message>/g
const HEARD_QQ_RE = /\bqq="([^"]*)"/
const HEARD_PLAIN_QUOTE_RE = /^引用了(?: [^\n]{1,80}? 的话|一句)：/
/**
 * 纯函数，不抛。label 是 route 的 label，text 是 route 收到的正文（还没加抬头、没附教学结果），
 * quotes 是第 38 条这一条消息展开引用时交给 onebot 的原串（可以没有），owner 是主人的 QQ 号（缺省 OWNER_QQ）。
 * 返回 { skip: 'teach' | 'no-envelope' | 'not-owner' | 'forward' }，或 { text: 主人自己的字（可能是空串）, quote: 'none' | 'exact' | 'guess' }
*/
/**
 * onebot 说发话人是 admin（在它的 adminUsers 里）时再核一遍：主人的私聊算；别处要每段信封 / 平常话抬头上的 qq 都是配置的主人号（至少一段）。
 * 没有主人一律不算。纯函数，不抛
*/
const lbAdminRole = (chatId, text, role) => {
  if (role !== 'admin') return role
  if (!LB_OWNER_KNOWN) return 'member'
  if (chatId === REACH_CHAT) return 'admin'
  try {
    const t = String(text ?? '')
    const found = [...t.matchAll(HEARD_ENVELOPE_RE)]
    const plain = found.length === 0 ? qqPlainMessages(t) : []
    if (found.length === 0 && plain.length === 0) return 'member'
    if (found.some((m) => HEARD_QQ_RE.exec(m[1])?.[1] !== String(OWNER_QQ)) || plain.some((m) => m.qq !== String(OWNER_QQ))) return 'member'
    return 'admin'
  } catch {
    return 'member'
  }
}
/** 证据账是不是这位主人的（ledger-core 0.2.6 的 ownerMatches）：号对得上；或者身份配置能用、主人没写 QQ，账里也写明没有。别的都不算*/
const lbLedgerOwnerOk = (core, key, meta) => LB_ID.ok === true && core?.ownerMatches?.(key, meta, LB_ID.ownerQq) === true
const heardBodyOf = (label, text, quotes, owner = OWNER_QQ) => {
  if (/^教学模式/.test(String(label ?? ''))) return { skip: 'teach' }
  // 合并投递时可能几段信封
  const found = [...String(text ?? '').matchAll(HEARD_ENVELOPE_RE)]
  const plain = found.length === 0 ? qqPlainMessages(text) : []
  if (found.length === 0 && plain.length === 0) return { skip: 'no-envelope' }
  // -a 只说明 onebot 把发消息的人认成了管理员。每段信封上的 qq 都得是主人的号才算主人的话：adminUsers 以后多一个号，
  // 或者开了 onebot 的 inboxQueueEnabled（按群合并、发送人取第一条，群友跟着说的会并进来），有一段不是主人的就整条不记
  if (found.some((m) => HEARD_QQ_RE.exec(m[1])?.[1] !== String(owner)) || plain.some((m) => m.qq !== String(owner))) return { skip: 'not-owner' }
  const envs = found.length > 0 ? found.map((m) => m[2].replace(/\r/g, '').replace(/^\n/, '').replace(/\n$/, '')) : plain.map((m) => m.body.replace(/\r/g, ''))
  // 合并转发：展开段「[合并转发 id=…]」在最前面，主人那条正文里还有占位「[合并转发]」
  if (envs.some((e) => e.includes('[合并转发]') || e.split('\n').some((s) => s.trim().startsWith('[合并转发') || s.trim().startsWith('一段合并转发（编号')))) return { skip: 'forward' }
  const known = (Array.isArray(quotes) ? quotes : []).filter((q) => typeof q === 'string' && q !== '').map((q) => q.replace(/\r/g, ''))
  let quote = 'none'
  const own = []
  for (const env of envs) {
    let body = env
    // onebot 拼的是 [转发, 引用, 正文].join('\n')：正文正好以引用原串开头就整段裁掉
    const hit = known.find((q) => body === q || body.startsWith(`${q}\n`))
    if (hit !== undefined) {
      body = body.slice(hit.length + 1)
      quote = 'exact'
    } else {
      // 拿不到原串：最后一个以「[引用]」开头的行之前都算被引用的那段（引用展开失败时只有主人那条的占位）
      const lines = body.split('\n')
      const at = lines.map((s, i) => (s.trim().startsWith('[引用]') || (plain.length > 0 && HEARD_PLAIN_QUOTE_RE.test(s.trim())) ? i : -1)).filter((i) => i >= 0)
      if (at.length > 0) {
        body = lines.slice(at.at(-1)).join('\n')
        if (at.length > 1 && quote === 'none') quote = 'guess'
      }
    }
    for (const line of body.split('[引用]').join('').split('\n')) {
      const kept = (plain.length > 0 ? line.trim().replace(HEARD_PLAIN_QUOTE_RE, '') : line).replace(HEARD_INLINE_RE, '').trim().replace(HEARD_AT_RE, '').trim()
      if (kept !== '') own.push(kept)
    }
  }
  return { text: own.join('\n'), quote }
}
// 第 48 条：her_recall 的结果里，dsh-fish 1.0 起 recall.js 的 labelled 给 heard 写「{T}说：」「{T}在群里说：」，出口（renderRecall 的 fillOwner、use.js 的 withUse）
// 按她 config.json 的 owner.pronoun 填成 主人 / 她 / TA（0.9.9 写死「他」）。她的代称是「她」，主人的话于是写成「她说：」，和她自己分不清。
// 认的是 renderRecall 的两种行：列表行「- 日期 钟点（N 天前）｜她说：…（id）」，改口关系那几行「 这句改的是：她说：…（id）」。
// 行尾的 id 要在事件流里真是一条 heard 才换。代称三种都认，没填上的 {T} 也认；换上去的一律是「主人」
// （id）后面的栏：1.1.5–1.1.7 是一栏来路「｜亲见」这样；1.2.0 起是「｜记法：…」「｜来路：…」两栏（各自可能没有）；1.3.0 起带词翻找（有 query、
// 不是 brief、不是时间线）时最后再接一栏「｜覆盖 N%」。几种都认，没有栏的老写法照旧认。
// 1.2.0 起带 relay 记号的那句写「{T}说（转来的）：」「{T}在群里说（转来的）：」，也认，换上去的是「主人说（转来的）：」这样
const RECALL_HEARD_RE = /^(- [^｜\n]*｜| {2}(?:(?:这句推翻的是|这句确认的是|这句改的是)(?:（\d{4}-\d{2}-\d{2}）)?|后来你推翻了这句，改说|后来你又确认过这句|后来你改过这句，改说)：)(?:他|她|TA|\{T\})(说：|在群里说：|说（转来的）：|在群里说（转来的）：)(.*（([^（）\n]+)）(?:｜(?:亲见|转述|我推的|自记|未验)|(?:｜记法：[^｜（）\n]+)?(?:｜来路：[^｜（）\n]+)?)(?:｜覆盖 \d{1,3}%)?)$/
// 1.0.2 起 heard 的短状态句带 re（hear.js latestHeardId），renderRecall 在那一条列表行下面多两种接续行：「 接的是她说过的「…」（日期）」「 日期 钟点，她后来接着说：…」。
// 行尾没有 id，这两行只跟在 heard 的列表行后面：上面那一条列表行的 id 是 heard 才换
const RECALL_HEARD_LINK_RE = /^( {2}接的是)(?:他|她|TA|\{T\})(说过的「.*)$|^( {2}(?:\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?，)?)(?:他|她|TA|\{T\})(后来接着说：.*)$/
// 先看一眼有没有可能要换的（没有就不读事件流）
const RECALL_HEARD_HINT = /(?:他|她|TA|\{T\})(?:说：|在群里说：|说（转来的）：|在群里说（转来的）：|说过的「|后来接着说：|说的 \d+ 条)/
// 第 66 条：dsh-fish 1.1.5 起 heard 那一行被截过时（id）前面多一句（recall.js HEARD_EXCERPT_MARK），随那一行一起换成主人的叫法；
// 结果第二行的来源计数（recall.js sourceTally）不看 id，那个代称一律换
const RECALL_HEARD_EXCERPT_RE = /（只记了(?:他|她|TA|\{T\})当时那句话的开头这一段）(?=（[^（）\n]+）(?:｜(?:亲见|转述|我推的|自记|未验)|(?:｜记法：[^｜（）\n]+)?(?:｜来路：[^｜（）\n]+)?)(?:｜覆盖 \d{1,3}%)?$)/
const RECALL_HEARD_EXCERPT_TRUE = () => '（只记了' + OWNER() + '当时那句话的开头这一段）'
const RECALL_TALLY_RE = /^（这次摆出来的：你说的 (\d+) 条、(?:他|她|TA|\{T\})说的 (\d+) 条((?:、别的 \d+ 条)?)。）$/
/**
 * 纯函数，不抛。text 是 her_recall 交回的正文，isHeard(id) 说这个 id 在事件流里是不是一条 heard。
 * 返回 { text, changed（换了几行）, kept（像是 heard 的行、可 id 不是 heard 而没换的几行） }
*/
const heardRecallRelabel = (text, isHeard) => {
  let changed = 0
  let kept = 0
  let tally = 0
  let rowHeard = false
  const out = String(text ?? '').split('\n').map((line) => {
    // 列表行开一条新的；缩进两格的是挂在它下面的；别的行（开头那句、便条那一段的标题、「这不是全部」）把它断掉
    if (line.startsWith('- ')) {
      const id = /（([^（）\n]+)）(?:｜(?:亲见|转述|我推的|自记|未验)|(?:｜记法：[^｜（）\n]+)?(?:｜来路：[^｜（）\n]+)?)(?:｜覆盖 \d{1,3}%)?$/.exec(line)?.[1] // 第 66 条：1.1.5 起（id）后面多一个来路；1.2.0 起是记法、来路两栏，1.3.0 起可能再接覆盖率
      rowHeard = id !== undefined && isHeard(id) === true
    } else if (!line.startsWith('  ')) rowHeard = false
    const t = RECALL_TALLY_RE.exec(line)
    if (t !== null) { tally += 1; return `（这次摆出来的：你说的 ${t[1]} 条、${OWNER()}说的 ${t[2]} 条${t[3]}。）` }
    const m = RECALL_HEARD_RE.exec(line)
    if (m !== null) {
      if (isHeard(m[4]) !== true) { kept += 1; return line }
      changed += 1
      return `${m[1]}${OWNER()}${m[2]}${m[3].replace(RECALL_HEARD_EXCERPT_RE, () => RECALL_HEARD_EXCERPT_TRUE())}` // m[2] 是「说：」「在群里说：」或带「（转来的）」的那两种
    }
    const k = RECALL_HEARD_LINK_RE.exec(line)
    if (k !== null) {
      if (!rowHeard) { kept += 1; return line }
      changed += 1
      return k[1] !== undefined ? `${k[1]}${OWNER()}${k[2]}` : `${k[3]}${OWNER()}${k[4]}`
    }
    return line
  })
  return { text: out.join('\n'), changed, kept, tally }
}
// 第 48 条：开关在证据账根里（heard-switch.json，第 49 条的路径挡板挡着她、帮手、她托的事）。
// 纯函数，不抛；读盘的两样由调用方给（io.stat、io.read，单测换成假的）。root 是第 49 条算出来的证据账根（没有是 null），file 是开关文件。回 { mode, why }：
//   'off-no-ledger'：没有根、根不在、根不是目录、stat 出错；'dry'：根在、开关文件不在（只有 ENOENT 算不在）；
//   'off-bad-file'：读开关出了 ENOENT 以外的任何错（EBUSY、EPERM、EISDIR、EMFILE…）、超过 1 KB、不是 JSON、不是只由 write / off / dry 三个布尔值组成的对象、
//     三个都不是 true、write 和 dry 同时是 true；'off'：{"off": true}（别的键是什么都一样）；'write'：{"write": true}；'dry'：{"dry": true}。
// 写进事件流的 heard 删不掉，所以拿不准一律不写：只有 'write' 才写，'dry' 只数、只挑，别的什么都不做
const HEARD_SWITCH_KEYS = new Set(['write', 'off', 'dry'])
const heardErrCode = (err) => (typeof err?.code === 'string' && /^[A-Z0-9_]{1,24}$/.test(err.code) ? err.code : 'error')
const heardSwitchAt = (root, file, io) => {
  try {
    if (typeof root !== 'string' || root === '') return { mode: 'off-no-ledger', why: 'no-root' }
    let st
    try { st = io.stat(root) } catch (err) { return { mode: 'off-no-ledger', why: err?.code === 'ENOENT' ? 'no-dir' : `dir-${heardErrCode(err)}` } }
    if (st?.isDirectory?.() !== true) return { mode: 'off-no-ledger', why: 'not-dir' }
    let raw
    try { raw = io.read(file) } catch (err) { return err?.code === 'ENOENT' ? { mode: 'dry', why: 'no-file' } : { mode: 'off-bad-file', why: heardErrCode(err) } }
    if (typeof raw !== 'string') return { mode: 'off-bad-file', why: 'not-text' }
    if (raw.length > 1024) return { mode: 'off-bad-file', why: 'too-long' }
    let j
    try { j = JSON.parse(raw.replace(/^﻿/, '')) } catch { return { mode: 'off-bad-file', why: 'not-json' } }
    if (j === null || typeof j !== 'object' || Array.isArray(j)) return { mode: 'off-bad-file', why: 'not-object' }
    const keys = Object.keys(j)
    if (keys.length === 0 || keys.some((k) => !HEARD_SWITCH_KEYS.has(k) || typeof j[k] !== 'boolean')) return { mode: 'off-bad-file', why: 'unknown-shape' }
    if (j.off === true) return { mode: 'off', why: 'file' }
    if (j.write === true && j.dry === true) return { mode: 'off-bad-file', why: 'write-and-dry' }
    if (j.write === true) return { mode: 'write', why: 'file' }
    if (j.dry === true) return { mode: 'dry', why: 'file' }
    return { mode: 'off-bad-file', why: 'no-true' }
  } catch {
    return { mode: 'off-bad-file', why: 'error' }
  }
}
// 第 48 条：dsh-fish 1.0 起身份段里两段按代称填的、指主人的字：persona.js buildSections 的「{T}说过的话，和你的判断」
// （主人私聊的一句和她认领的判断同话题、方向相反时才有），speechanchor.js anchorSection 的「关于把话说到具体处」（config 的 chat.anchor 开着才有）。
// {T} 由 personaLine 出口填成 主人 / 她 / TA，她的代称是「她」，于是读成「她说过的话，和你的判断」「- 她 11 月 14 日说：「…」」，和她自己分不清。
// 系统提示一侧换成「主人」（照第 51 条 her_leave 那几处的办法：认上游原文、几种代称都认、换上去的是主人）。只换这几行开头指主人的那个字：
// 引号里的原话（主人的话、她的判断）一个字不动；她那一行（「- 你 …」）、看过的（「- 你看过…」）不动；dsh-fish 填进 dsh-fish 别的段里的代称不换（第 51 条「不做的」）
const HEARD_CONFLICT_RE = lbDynRe(() => String.raw`^## (?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))说过的话，和你的判断$`, "")
const HEARD_CONFLICT_SAID_RE = lbDynRe(() => String.raw`^- (?:他|她|TA|\{T\}|(?:${OWNER_ALT()})) ((?:\d{1,2} 月 \d{1,2} 日)?说：「)`, "")
const HEARD_ANCHOR_RE = /^## 关于把话说到具体处$/
const HEARD_ANCHOR_RULE_RE = lbDynRe(() => String.raw`^(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))私下跟你说话的时候：能挂到具体一句上就挂——(?:他|她|TA|\{T\}|(?:${OWNER_ALT()}))刚说的那句、你以前说过的、你看过的那条。$`, "")
const HEARD_ANCHOR_LIST_RE = /^(?:最近几天能引的有|最近能引到的)：$/ // 1.0 / 1.1 的抬头
const HEARD_ANCHOR_OWN_RE = /^你自己认领过的：$/ // 1.1：她自己的话单列一节，这一行起列表就完了
const HEARD_ANCHOR_SAID_RE = lbDynRe(() => String.raw`^- (?:他|她|TA|\{T\}|(?:${OWNER_ALT()})) ((?:\d{1,2} 月 \d{1,2} 日)?说过：「)`, "")
const HEARD_ANCHOR_END_RE = /^(?:这些是最近几天的，能用就用，用不上别硬套。|这些都能用就用，用不上别硬套。|（最近没有能引的东西。想不出就直说，别编一句来引。）)$/
/**
 * 纯函数，不抛。text 是 fish:identity 那一段。只认两段的固定位置：冲突那段标题和它下面第一行；「关于把话说到具体处」标题、下面第一行（规矩那句）、
 * 列表抬头（1.0「最近几天能引的有：」、1.1「最近能引到的：」）之后、到空行 /「你自己认领过的：」/ 结尾句为止不以「- 你」开头的列表行。
 * 回 { text, changed（换了几行）, missed（位置对、可行的样子认不出的几行） }
*/
const heardIdentityFix = (text) => {
  let changed = 0
  let missed = 0
  let at = '' // conflict-1 / anchor-1 / anchor / anchor-list / ''
  const out = String(text ?? '').split('\n').map((line) => {
    if (line.startsWith('## ')) {
      at = HEARD_CONFLICT_RE.test(line) ? 'conflict-1' : HEARD_ANCHOR_RE.test(line) ? 'anchor-1' : ''
      if (at !== 'conflict-1') return line
      const t = ('## ' + OWNER() + '说过的话，和你的判断')
      if (t !== line) changed += 1
      return t
    }
    if (at === 'conflict-1' || (at === 'anchor-list' && line.startsWith('- ') && !line.startsWith('- 你'))) {
      const m = (at === 'conflict-1' ? HEARD_CONFLICT_SAID_RE : HEARD_ANCHOR_SAID_RE).exec(line)
      if (at === 'conflict-1') at = ''
      if (m === null) { missed += 1; return line }
      const t = `- ${OWNER()} ${m[1]}${line.slice(m[0].length)}`
      if (t !== line) changed += 1
      return t
    }
    if (at === 'anchor-1') {
      at = 'anchor'
      if (!HEARD_ANCHOR_RULE_RE.test(line)) { missed += 1; return line }
      const t = (OWNER() + '私下跟你说话的时候：能挂到具体一句上就挂——' + OWNER() + '刚说的那句、你以前说过的、你看过的那条。')
      if (t !== line) changed += 1
      return t
    }
    if (at === 'anchor' && HEARD_ANCHOR_LIST_RE.test(line)) at = 'anchor-list'
    else if ((at === 'anchor' || at === 'anchor-list') && HEARD_ANCHOR_END_RE.test(line)) at = ''
    else if (at === 'anchor-list' && (line === '' || HEARD_ANCHOR_OWN_RE.test(line))) at = 'anchor' // 列表完了（1.1 后面接她自己那一节）
    return line
  })
  return { text: out.join('\n'), changed, missed }
}
