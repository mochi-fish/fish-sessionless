// audience.mjs —— P1「工具的门」的纯函数核心（门怎么判见 docs/zh/audience-gate.md）。
//
// 规矩：
// - 不写任何 import；不碰 fs、不读环境变量、不要盐、不取「现在几点」（时刻都从事件里来）；路径函数由调用方放在 ctx.path 里给。
// - 只用语言自带的东西（Map、Set、JSON、RegExp、URL）。顶层只有 const / function 声明，导出一律写在行首的 `export const` / `export function`。
// - 也能整段嵌进别的文件：把行首的 `export ` 去掉、包进一个立即执行的函数（返回 AUDIENCE_EXPORTS 列的那些名字），
//   内部名字就不会和外面的同名常量撞上（测试核这种写法）。公开的桥直接 import 这个包，插件 fish-ledger 动态载入它。
// - 所有导出函数都不抛：出错回约定的「严」值（判定回 deny，归约丢掉那个会话的表，读开关按坏文件算）。
// - 给她看的字里不提主人的私名，也不用「他」指代主人；主人的规范角色键为 'owner'（兼容旧别名）。

// ---------------------------------------------------------------- 常量

export const AUDIENCE_VERSION = '1.5.0'
// 1.5.0：认直播弹幕（fish-live 递的，信封 live:danmaku）：归新种类 'live'（受门管，缺省 gate）；fish-live 的六样工具有明行，出声、屏蔽、下播、玩游戏那五样
//        只在这一轮的话全是弹幕（可以掺主人和她自己的）时放，turnGate 的结果多一个 onlyLive；宿主自己塞的纯通知（改审批方式、/技能名带进来的说明这些）不算来信；
//        dsh-fish 漏写的十样、宿主派活的几样和 skill 补了明行。别的判定、给她看的字和 1.4.8 相同。
// 1.4.5：补三行可选工具明行（缺省均未开，开了不再落 table-miss）：dsh-fish 1.3.0 的 her_archive（原文档案，群与来客轮挡）；
//        fish-ledger 0.2.7 的 context_search、context_aggregate（工具内部已在只读 SQLite 层强制执行 readers ⊆ currentAudience
//        与撤回墓碑遮罩、未知受众 Fail-Closed 返回 0 行，门放行让群轮也能安全查该群自身历史）。其余判定与 1.4.4 逐字相同。
// 1.4.4：认 VRChat（桥第 33 条，可选模块）：信封 vrc:chatbox 的消息归新种类 'vrc'（受门管，缺省 gate）；工具表多一行 vrc（按参数判：
//        free / stop / leave 一律放，交还身体、停下动作不拦；join / do / look 只在这一轮受门管的种类全是 vrc、而且没有认不清的时候放）。
//        turnGate 的结果多一个 onlyVrc。不涉及 vrc 的判定、导出的别的常量、给她看的字和 1.4.3 逐字相同（测试和差分核）。
// 1.4.3：图名表只收结构化附件：消息和 qq_history 结果里 image / file 块的 attachment.name，以及调用方经 ctx.mediaOf 交来的附件名
//        （见 turnReduce 的说明）。别的判定、导出、给她看的字和 1.4.2 相同。
// 1.4.2：只改注释（去掉开发记录式的日期和来由），判定、导出、给她看的字都和 1.4.1 逐字相同。
// 1.4.1：合入 qq 操作工具行（别人引起的那一轮也放），主人的规范角色键统一为 'owner'（兼容旧配置与桥状态里的旧别名），url-public 先解析再判与 1.4.0 一致。
// 1.3.0：MCP 资源三件有明行；sessionRec 认 onebot 另起的带 36 进制后缀的会话 id；
// memeHit 正向认图库根 ctx.memeDirs、图名后缀照实写成 image-shrink 的 -c<数字>。判定只看受众的事实、不看消息正文（测试核）。
// 1.4.0：url-public 先解析再判。网址里写的是域名时，要调用方先用 resolveUrlPublic
// （解析器由调用方注入，A 和 AAAA 都问，带超时，任何错都按「不是公网」）拿到这一次调用的记录、放进 ctx.urlCheck，判定才可能是 allow；
// 没有记录、记录不是这个主机的、解析出任何一个非公网地址，一律 deny。toolVerdict 照旧是同步的：缺记录时判定里带 resolveUrl（要解析的网址），
// 调用方解析完再判一次。字面的 IP 不用解析，分类收严（文档段、6to4、Teredo、3fff::/20 等也算非公网），1.3.0 挡的这一版都照挡（测试核）。
// 全模块只有 resolveUrlPublic、lookupResolver 返回 Promise（不写 async / await，整段仍能原样嵌进桥）；计时器由调用方给（opts.setTimer / clearTimer），
// 不给就用宿主的 setTimeout，都没有就按解析失败算。

/** 导出的名字（桥里那份按这张表拼回对象；测试核两边一致）。 */
export const AUDIENCE_EXPORTS = Object.freeze([
  'AUDIENCE_VERSION', 'AUDIENCE_EXPORTS', 'GATE_TEXT', 'GATE_TEXT_ID', 'TOMBSTONE_TEXT', 'GATE_INFO', 'GATE_CODES',
  'AUDIENCE_KINDS', 'KNOWN_GATED', 'CLASS_RANK', 'POLICY_DEFAULT', 'MODES', 'AUTO_AUDIT', 'NOTE_OWN_RE', 'LIMITS',
  'GATE_TABLE', 'BRIDGE_DOORS',
  'audienceOfMessage', 'newState', 'turnReduce', 'turnOf', 'turnGate', 'mergeTurns', 'disagreeOf',
  'rowOf', 'toolVerdict', 'finalVerdict', 'blockClassOf', 'noteAddOnly', 'heardHard', 'gateConfig', 'selfTest',
  'URL_RESOLVE', 'addrClass', 'urlTarget', 'resolveUrlPublic', 'lookupResolver',
])

/**
 * 门那句话（见 docs/zh/audience-gate.md「挡下时回什么」）。她看到的是宿主拼上的「Error: 」再接这一句。
 * 不点名「这个工具」：按参数判的那几样换个参数同一轮照样能用，「这个工具在这一轮不开」对它们不是真话（gate-v1 的第一句）。
 * 编号记进账本的 textId，一个编号只对一句话：gate-v2 是更早那句提到主人的话，这句不提主人，编号是 gate-v3（1.4.3 起；1.4.1、1.4.2 沿用过 gate-v2）。
 */
export const GATE_TEXT = '这一下在这一轮不开（这一轮里有别人的话，或者认不清是谁的话），没有结果给你。没拿到不等于没有，别把这一下记成「查过、没有」。'
export const GATE_TEXT_ID = 'gate-v3'
/** 墓碑（P3.5 才用；P1 只放常量，不接线）。 */
export const TOMBSTONE_TEXT = '这一条后来被撤回了，原话不再提供。'
/** 日志里的机器记号：name 固定，code 由调用方从 GATE_CODES 里挑（见 docs/zh/audience-gate.md「挡下时回什么」）。 */
export const GATE_INFO = Object.freeze({ name: 'FishAudienceGate' })
export const GATE_CODES = Object.freeze({ plugin: 'AUDIENCE_GATE', bridge: 'AUDIENCE_GATE_BRIDGE', post: 'AUDIENCE_GATE_POST' })

/** 一条消息认成的种类（见 docs/zh/audience-gate.md「这一轮谁在听」）。另有两种不算触发的：ignore、retry（retry 换成上一轮的存档）。 */
export const AUDIENCE_KINDS = Object.freeze([
  'owner', 'desk-cmd', 'instructions', 'self', 'note-own', 'sts', 'claude',
  'group', 'guest', 'mc', 'vrc', 'live', 'after', 'note-others', 'helper-reply', 'unknown',
])
/** 「已知该挡的」kind（见 docs/zh/audience-gate.md「主人那一轮被误挡」）：主人轮误挡的判断看并集里有没有它们。 */
export const KNOWN_GATED = Object.freeze(['group', 'guest', 'mc', 'vrc', 'live', 'after', 'note-others', 'helper-reply'])
export const CLASS_RANK = Object.freeze({ open: 0, watch: 1, gate: 2 })
/** 默认策略（见 docs/zh/audience-gate.md「一轮分三类」；gate.json 的 classes 可以逐个改）。 */
export const POLICY_DEFAULT = Object.freeze({
  owner: 'open', 'desk-cmd': 'open', instructions: 'open', self: 'open', 'note-own': 'open', sts: 'open',
  claude: 'watch',
  group: 'gate', guest: 'gate', mc: 'gate', vrc: 'gate', live: 'gate', after: 'gate', 'note-others': 'gate', 'helper-reply': 'gate', unknown: 'gate',
})
export const MODES = Object.freeze(['off', 'audit', 'enforce'])
export const AUTO_AUDIT = Object.freeze(['uncertain-only', 'all'])

/** dsh-fish 自己写的几种交接句（和桥的 FISH_NOTE_OWN 逐字相同，测试核）。 */
export const NOTE_OWN_RE = /^(?:这趟里我不认这几条|这趟里的 \d+ 条，我一条都不收。|这趟我一条都不收。|（刚才那间房（|（出门结束了：|（大肥鱼回去了，)/

export const LIMITS = Object.freeze({
  sessions: 64, // 归约最多记这么多个会话，满了丢最久没动的
  chats: 200, // 每个外人聊天出现过的图：最多记这么多个聊天
  namesPerChat: 2000, // 每个聊天最多记这么多个文件名
  outside: 32, // 一轮里记的外人聊天地址（两个以上 single 就是 null，多记没用）
  uncertainKinds: 50, // 一轮里记的「认不清」的种类名
  calls: 64, // 每个会话记着等结果的调用（只记 qq_history、doubao_paint、send_meme）
  mediaPerMessage: 64, // 一条消息里最多认这么多个图名
  memes: 64, // 一轮里记的 send_meme 给出的 absPath（只在内存里）
  pathMax: 4096, // 路径参数超过这么长一律不认
  nameMax: 128, // 工具名、开关里的名字最长
})

/** url-public 的解析（1.4.0）：超时缺省、上下限；一次最多看这么多个地址（多了按认不得）；主机名最长 */
export const URL_RESOLVE = Object.freeze({
  timeoutMs: 2500,
  minMs: 50,
  maxMs: 10000,
  maxAddrs: 64,
  hostMax: 253,
  /** 记录和判定里出现的 why（判定的 rule 是 `web_fetch:allowTools:<why>`）；记录里别的字一律当 dns-bad */
  whys: Object.freeze(['public', 'public-dns', 'local', 'dns-local', 'dns-odd', 'dns-empty', 'dns-error', 'dns-timeout', 'dns-none', 'dns-bad',
    'unresolved', 'url-bad', 'scheme', 'userinfo', 'host-odd']),
})

// ---------------------------------------------------------------- 白名单表（见 docs/zh/audience-gate.md「工具怎么归类」；按一份真实请求头里的工具清单逐个核过）
// 每行：{ id, match:'exact'|'prefix', name|prefix, origin, v:'allow'|'deny'|'args', check?, open?, hidden? }
//   v 'args' 时 check 是参数检查器的名字；open 是用户把它放进 allowTools 以后改用的检查器（只有 web_fetch 有）；
//   hidden 是桥藏着的名字（她看不到；放出来以后照这一行判）。prefix 行认的名字一律另计 tableMiss（给用户看新名字）。

const exactRow = (name, origin, v, extra) => Object.freeze({ id: name, match: 'exact', name, origin, v, ...(extra ?? {}) })
const prefixRow = (prefix, origin, v) => Object.freeze({ id: prefix + '*', match: 'prefix', prefix, origin, v })
const WINCU = 'mcp__wincu__windows_computer_use_'
const MEM = 'mcp__nowledge_mem__'

export const GATE_TABLE = Object.freeze([
  // dsh-computer-use-win（26）：看的读主人的屏幕和窗口，动手的在主人的桌面上点、打字、开程序
  ...['accessibility_tree', 'activate_window', 'batch', 'click', 'close_window', 'double_click', 'drag', 'element_info', 'find', 'focus',
    'health', 'invoke', 'keypress', 'launch_app', 'list_windows', 'move', 'move_window', 'ocr', 'screenshot', 'scroll', 'set_value',
    'snapshot', 'tools', 'type_text', 'wait', 'wait_for'].map((n) => exactRow(WINCU + n, 'dsh-computer-use-win', 'deny')),
  // DSH 自带（14，另有桥藏着的 MCP 资源三件）
  exactRow('read', 'dsh', 'args', { check: 'path-allow' }),
  exactRow('glob', 'dsh', 'args', { check: 'glob-allow' }),
  exactRow('grep', 'dsh', 'args', { check: 'search-allow' }),
  exactRow('write', 'dsh', 'deny'),
  exactRow('edit', 'dsh', 'deny'),
  exactRow('read_image', 'dsh', 'args', { check: 'media-read' }),
  exactRow('web_fetch', 'dsh', 'deny', { open: 'url-public' }),
  exactRow('web_search', 'dsh', 'deny'),
  exactRow('schedule_create', 'dsh', 'deny'),
  exactRow('schedule_edit', 'dsh', 'deny'),
  exactRow('schedule_list', 'dsh', 'deny'),
  exactRow('schedule_view', 'dsh', 'deny'),
  exactRow('plugin_manager', 'dsh', 'deny'),
  exactRow('list_subagent_models', 'dsh', 'deny'),
  // 1.5.0：派活、接着交代、叫停（外人能借它让另一个会话替他们办事）、看分出去的都有谁、翻技能：群和来客那几轮都挡。以前表里没有，按 table-miss 挡，判定没变
  exactRow('subagent', 'dsh', 'deny'),
  exactRow('send_message', 'dsh', 'deny'),
  exactRow('interrupt_agent', 'dsh', 'deny'),
  exactRow('list_agents', 'dsh', 'deny'),
  exactRow('skill', 'dsh', 'deny'),
  // DSH 自带的 MCP 资源三件（@deepseek-ai/dsh-mcp-resources，rc.3 packages/mcp/mcp-resources/src/tools.ts；配了任何一个 MCP 服务器就有，
  // 她这儿有 nowledge_mem、wincu 两个）：read_mcp_resource 的 server 参数能指到任何一个已配置的服务器（Nowledge 声明了 resources 能力，
  // wincu 有说明文档类的资源）。桥的 FISH_TOOL_HIDDEN 在她的工作区里一直藏着它们（整个工作区、每一轮都拒），藏着时第 2 步 pass；
  // 1.3.0 起有明的一行：哪天放出来，群和来客那几轮照这一行挡、不再落到 table-miss，主人的轮照旧 open
  exactRow('list_mcp_resources', 'dsh', 'deny', { hidden: 'bridge-hidden' }),
  exactRow('list_mcp_resource_templates', 'dsh', 'deny', { hidden: 'bridge-hidden' }),
  exactRow('read_mcp_resource', 'dsh', 'deny', { hidden: 'bridge-hidden' }),
  // dsh-fish（12，另有藏着的 bili_sub）
  exactRow('her_recall', 'dsh-fish', 'deny'),
  exactRow('her_note', 'dsh-fish', 'args', { check: 'note-add' }),
  exactRow('her_diary', 'dsh-fish', 'deny'),
  exactRow('her_appoint', 'dsh-fish', 'deny'),
  exactRow('growth_commit', 'dsh-fish', 'allow'),
  exactRow('her_dream', 'dsh-fish', 'allow'),
  exactRow('her_leave', 'dsh-fish', 'allow'),
  exactRow('ask_owner', 'dsh-fish', 'deny'),
  exactRow('ask_pronoun', 'dsh-fish', 'deny'),
  exactRow('bring_back', 'dsh-fish', 'deny'),
  // 1.4.4：她认识的人。her_people 翻她怎么看一个人、那人说过什么、她拒绝过什么；her_person（dsh-fish 1.1.3 起）记人、看名单、加叫法、并人、放人，
  // 名单上每个人带她私下写的一句话，第一行是主人。都是她私下的，外人借她改名单还会让以后的判断挂错人：群和来客那几轮都挡（以前表里没有，按 table-miss 挡）
  exactRow('her_people', 'dsh-fish', 'deny'),
  exactRow('her_person', 'dsh-fish', 'deny'),
  exactRow('her_archive', 'dsh-fish', 'deny'), // 1.4.5：dsh-fish 1.3.0 原文档案（可选，群和来客轮挡）
  // 1.5.0：以前漏写的十样，一直按表外挡，写明以后判定不变。bili_look、bili_watch 是带着登录的号去看的；
  // bili_speak 拿那个号在外面发评论，外人能借她的嘴说话；her_scene、her_say、her_make 往她的记忆和作品里写；
  // her_soul、her_stance、her_work、her_shelf 翻的是她和主人私下的东西
  ...['bili_look', 'bili_watch', 'bili_speak', 'her_scene', 'her_say', 'her_make', 'her_soul', 'her_stance', 'her_work', 'her_shelf'].map((n) => exactRow(n, 'dsh-fish', 'deny')),
  exactRow('bili_sub', 'dsh-fish', 'allow', { hidden: 'bridge-hidden' }),
  // fish-ledger 原话事实检索与受众裁剪只读快照 SQL 查询（1.4.5，可选：工具内部先按当轮受众与撤回墓碑做物理行裁剪，未知受众回空）
  exactRow('context_search', 'fish-ledger', 'allow'),
  exactRow('context_aggregate', 'fish-ledger', 'allow'),
  exactRow('context_query', 'fish-ledger', 'allow'),
  // local-bridge（12）
  exactRow('im_send', 'local-bridge', 'allow'),
  exactRow('qqbot_send_file', 'local-bridge', 'args', { check: 'media-send' }),
  exactRow('qq_history', 'local-bridge', 'args', { check: 'qq-history' }),
  exactRow('qq_group_switch', 'local-bridge', 'args', { check: 'group-switch' }),
  exactRow('helper', 'local-bridge', 'deny'),
  exactRow('im_review', 'local-bridge', 'deny'),
  exactRow('qzone_read', 'local-bridge', 'deny'),
  exactRow('qzone_write', 'local-bridge', 'deny'),
  exactRow('mc', 'local-bridge', 'args', { check: 'mc-only' }),
  exactRow('vrc', 'local-bridge', 'args', { check: 'vrc-args' }), // 1.4.4：第 33 条（借主人开着的 VRChat）
  exactRow('sts', 'local-bridge', 'allow'),
  exactRow('telegram', 'local-bridge', 'allow'), // 代理工具按当前回合区分群内表态和完整操作。
  exactRow('qq', 'local-bridge', 'args', { check: 'qq-files' }), // 1.4.1（合入 1.3.1）：QQ 操作，别人引起的那一轮也放；1.5.0：带本机文件的照 qqbot_send_file 查
  // fish-live（6，1.5.0）：直播时出声、屏蔽捣乱的人、下播、在游戏里动手和打字。只在这一轮的话全是弹幕（可以掺主人和她自己的）时放：
  // 群友、来客、游戏公屏、认不清的混进来就挡，不然他们能让她在直播里说话、下播、派游戏活。
  // live_peek 是她看自己直播间的情况，fish-live 自己在弹幕那几轮也不放：别人引起的轮都挡
  ...['live_say', 'live_block', 'live_end', 'mc_do', 'mc_chat'].map((n) => exactRow(n, 'fish-live', 'args', { check: 'live-only' })),
  exactRow('live_peek', 'fish-live', 'deny'),
  // trillion-context（billion-context 的 fork；6，名字来自代理的 manifest，随 fork 版本变）
  exactRow('compress', 'trillion-context', 'allow'),
  exactRow('acp_status', 'trillion-context', 'args', { check: 'acp-uncompressed' }),
  exactRow('search_context', 'trillion-context', 'deny'),
  exactRow('decompress', 'trillion-context', 'deny'),
  exactRow('acp_cache', 'trillion-context', 'deny'),
  exactRow('acp_read_original_image', 'trillion-context', 'deny'),
  // dsh-meme（3）
  exactRow('send_meme', 'dsh-meme', 'allow'),
  exactRow('meme_list', 'dsh-meme', 'deny'),
  exactRow('learn_meme', 'dsh-meme', 'args', { check: 'meme-learn' }),
  // dsh-memewiki（2）
  exactRow('search_meme_wiki', 'dsh-memewiki', 'allow'),
  exactRow('feedback_meme_wiki', 'dsh-memewiki', 'deny'),
  // dsh-doubao-painter（2）
  exactRow('doubao_paint', 'dsh-doubao-painter', 'args', { check: 'doubao-refs' }),
  exactRow('doubao_status', 'dsh-doubao-painter', 'allow'),
  // 眼耳嘴（5）
  ...['screen_look', 'hear_now', 'hear_recent', 'hearing', 'mouth_say'].map((n) => exactRow(n, 'dsh-watch-together', 'deny')),
  // dsh-bili-scroll（1）
  exactRow('bili_search', 'dsh-bili-scroll', 'allow'),
  // dsh-bili-humanism（11）
  ...['read', 'visual', 'frames', 'source', 'candidates', 'journal'].map((n) => exactRow('bili_humanism_' + n, 'dsh-bili-humanism', 'allow')),
  ...['inbox', 'memory', 'personality', 'question', 'status'].map((n) => exactRow('bili_humanism_' + n, 'dsh-bili-humanism', 'deny')),
  // Nowledge Mem（她看得到的 11 个 + 桥第 5 条藏的 8 个）：部署方的取舍是 Mem 不按群聊 / 私聊区分开关，
  // 看得到的 11 个每一轮都放（群、来客、Claude 桌都放）；桥第 5 条藏的 8 个照旧藏着、行不变（藏着时第 2 步 pass，调不到）
  ...['find_skills', 'get_memory_by_id', 'library_add', 'mem_fs', 'memory_add', 'memory_search', 'memory_update', 'read_source_content',
    'report_skill_outcome', 'thread_fetch_messages', 'thread_search'].map((n) => exactRow(MEM + n, 'nowledge-mem', 'allow')),
  ...['read_context_bundle', 'sync_thread', 'list_timeline_reviews', 'resolve_timeline_review', 'memory_evolves_revise',
    'trigger_memory_catchup', 'check_claims', 'visibility_reason'].map((n) => exactRow(MEM + n, 'nowledge-mem', 'deny', { hidden: 'bridge-mem' })),
  // 按出处前缀认的动态名字（长的先认）：Mem 的放（同上），别的一律挡；都另计 tableMiss
  prefixRow(WINCU, 'dsh-computer-use-win', 'deny'),
  prefixRow('mcp__wincu__', 'dsh-computer-use-win', 'deny'),
  prefixRow(MEM, 'nowledge-mem', 'allow'),
  prefixRow('mcp__', 'mcp', 'deny'),
  prefixRow('bili_humanism_', 'dsh-bili-humanism', 'deny'),
  prefixRow('acp_', 'trillion-context', 'deny'),
])

/** 桥原有的门：P1 不搬，只登记；桥的测试按它逐格核「门还在、话没变」。 */
export const BRIDGE_DOORS = Object.freeze([
  Object.freeze({ id: 'fish-files', what: '她的文件：身份副本能读不能写、~/.dsh-fish 账本不开、\\\\ 开头的写法、太长的路径、apply_patch 头行', where: 'fishOffLimits、fishFileBlock', who: 'her' }),
  Object.freeze({ id: 'watch-36', what: '第 36 条眼耳嘴：看一眼才开、别人引起的那一轮不用', where: 'watchHook.guard', who: 'her,helper' }),
  Object.freeze({ id: 'helper', what: '帮手只替主人办事、帮手不装插件、帮手不替她看账本', where: 'helper 工具、helperPluginGuard、ledgerGuard', who: 'her,helper' }),
  Object.freeze({ id: 'hidden', what: '藏起来的名字被调就拒（HIDDEN、MEM_FISH_HIDDEN、FISH_TOOL_HIDDEN）', where: '全局 guard 开头', who: 'her' }),
  Object.freeze({ id: 'decompress-tofile', what: 'decompress 带 toFile 不开', where: '全局 guard', who: 'her,helper' }),
  Object.freeze({ id: 'ledger-dir', what: '证据账目录挡板（第 49 条 ledgerGuard；没有第 49 条时第 52 条的 gateDirGuard）', where: 'ledgerGuard、gateDirGuard', who: 'her,helper' }),
  Object.freeze({ id: 'plugin-manager', what: 'plugin_manager 只放 list_', where: '全局 guard', who: 'her' }),
])

// ---------------------------------------------------------------- 小工具（内部）

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const isStr = (x) => typeof x === 'string'
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const intOr = (x) => (Number.isSafeInteger(x) ? x : null)
const numOr = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const sortUniq = (a) => [...new Set(a)].sort()
const addSorted = (arr, x) => (arr.includes(x) ? arr : [...arr, x].sort())
/** 种类名、来源名只留安全的字，最长 40（不记内容） */
const safeName = (s) => (isStr(s) && s !== '' ? s.slice(0, 40).replace(/[^A-Za-z0-9:_.-]/g, '?') : '-')

/** 参数：对象原样；JSON 字符串解开；没有当空对象；别的（解不开、不是对象）回 null */
function argsOf(a) {
  if (a === undefined || a === null) return {}
  if (isObj(a)) return a
  if (isStr(a)) {
    try {
      const v = JSON.parse(a)
      return isObj(v) ? v : null
    } catch {
      return null
    }
  }
  return null
}

function textBlocks(content) {
  if (isStr(content)) return [content]
  if (!Array.isArray(content)) return []
  const out = []
  for (const b of content) if (isObj(b) && b.type === 'text' && isStr(b.text)) out.push(b.text)
  return out
}
const firstText = (content) => textBlocks(content)[0] ?? null
const allText = (content) => textBlocks(content).join('\n')

/** 文件名（win32 的两种分隔符都认；去掉末尾的分隔符） */
function baseName(p) {
  let s = String(p)
  let end = s.length
  while (end > 1 && (s[end - 1] === '/' || s[end - 1] === '\\')) end -= 1
  s = s.slice(0, end)
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return i >= 0 ? s.slice(i + 1) : s
}

const LINE_TERM = new RegExp('[\n\r' + String.fromCharCode(0x2028, 0x2029) + ']')
const ENVELOPE_TAIL = /^([a-z][a-z0-9]*):([^）\s]+)）$/
/** 信封（和 P0 核心 envelopeOf 同一个认法：按行尾认，lastIndexOf，不回溯） */
function envelopeOf(firstLine) {
  if (!isStr(firstLine)) return null
  let line = firstLine
  const nl = line.indexOf('\n')
  if (nl >= 0) line = line.slice(0, nl)
  if (line.endsWith('\r')) line = line.slice(0, -1)
  if (!line.startsWith('（')) return null
  const i = line.lastIndexOf(' · ')
  if (i < 1) return null
  if (LINE_TERM.test(line.slice(1, i))) return null
  const m = ENVELOPE_TAIL.exec(line.slice(i + 3))
  return m ? { channel: m[1], chat: m[2] } : null
}

const TEACH_PREFIX = '（教学模式：'
function teachLines(text) {
  if (!isStr(text)) return 0
  const lines = text.split('\n')
  let n = 0
  for (let i = 1; i < lines.length; i += 1) if (lines[i].startsWith(TEACH_PREFIX)) n += 1
  return n
}

/**
 * onebot 落盘媒体的标准文件名（media_<毫秒时刻>_<uuid 前 8 位>[-c<缩图长边上限>].<扩展名>）。
 * 只把符合这一形状的附件名记入当轮聊天媒体表；豆包当轮生成的图只经 paintedNames 登记。
 */
const ONEBOT_MEDIA_NAME = /^media_\d{1,16}_[0-9a-f]{8}(?:-c\d{2,6})?\.[a-z0-9]{1,5}$/
/** 一串附件名或路径 → 文件名（小写，去重，最多 mediaPerMessage 个；只收 onebot 存图那种名字；最多看 mediaPerMessage × 4 项） */
function mediaNamesOf(list, out = new Set()) {
  if (!Array.isArray(list)) return out
  let seen = 0
  for (const x of list) {
    if (out.size >= LIMITS.mediaPerMessage || seen >= LIMITS.mediaPerMessage * 4) break
    seen += 1
    if (!isStr(x) || x === '' || x.length > LIMITS.pathMax) continue
    const n = baseName(x.trim()).toLowerCase()
    if (ONEBOT_MEDIA_NAME.test(n)) out.add(n)
  }
  return out
}
/** 内容块里的结构化附件：image / file 块的 attachment.name（1.4.3） */
function blockMediaNames(content, out = new Set()) {
  if (!Array.isArray(content)) return out
  const names = []
  for (const b of content) {
    if (!isObj(b) || (b.type !== 'image' && b.type !== 'file') || !isObj(b.attachment) || !isStr(b.attachment.name)) continue
    names.push(b.attachment.name)
    if (names.length >= LIMITS.mediaPerMessage) break
  }
  return mediaNamesOf(names, out)
}
/** 调用方担保的附件名（ctx.mediaOf；没给、抛错、回的不是数组都按没有） */
function hookedMediaNames(ctx, src, out = new Set()) {
  try {
    const f = isObj(ctx) ? ctx.mediaOf : undefined
    if (typeof f !== 'function') return out
    return mediaNamesOf(f(src), out)
  } catch {
    return out
  }
}
/** 一条消息的结构化附件名：内容块 + 调用方担保的 */
function messageMediaNames(d, ctx) {
  const out = blockMediaNames(d.content)
  hookedMediaNames(ctx, Object.freeze({ type: 'message', data: d }), out)
  return [...out]
}
const MEME_LINE = /^\d{1,3}\. [^\n]* \| absPath: ([^\n]{1,4096})$/
/**
 * send_meme 回执（桥 fishSendMemeResult 改写过的样子：每张一行「N. 描述 | absPath: <路径>」）里的绝对路径，原样（去首尾空白），
 * 最多 LIMITS.memes 个。描述里也写了「 | absPath: 」时取一行里最后那一个（贪婪匹配）。比较时再过 normPath。
 */
function memePaths(text) {
  const out = []
  if (!isStr(text) || text === '') return out
  for (const line of text.split('\n')) {
    const m = MEME_LINE.exec(line.endsWith('\r') ? line.slice(0, -1) : line)
    if (m === null) continue
    const p = m[1].trim()
    if ((DRIVE_ABS.test(p) || (p.startsWith('/') && !ODD_PREFIX.test(p))) && p.length <= LIMITS.pathMax && !out.includes(p)) out.push(p)
    if (out.length >= LIMITS.memes) break
  }
  return out
}
const PAINTED = /[^\s,，:：\\/"'`<>|]{1,200}\.(?:png|jpe?g|webp|gif|bmp)(?![A-Za-z0-9])/gi
/** doubao_paint 回执里的图名（回执列的是绝对路径；只取文件名，小写） */
function paintedNames(text) {
  const out = new Set()
  if (!isStr(text) || text === '') return []
  for (const m of text.matchAll(PAINTED)) {
    out.add(m[0].toLowerCase())
    if (out.size >= LIMITS.mediaPerMessage) break
  }
  return [...out]
}

const LEGACY_OWNER_KIND = 'cat'
const normKind = (k) => (k === LEGACY_OWNER_KIND ? 'owner' : k)
const normKinds = (arr) => (Array.isArray(arr) ? sortUniq(arr.filter(isStr).map(normKind)) : [])
const ownerPresentIn = (o) => Boolean(isObj(o) && (o.ownerPresent === true || o.catPresent === true))

// ---------------------------------------------------------------- 一条消息 → 受众记录（见 docs/zh/audience-gate.md「这一轮谁在听」）

// 不算来信的：宿主和插件自己写的上下文、通知。谁引起的这一轮，看同一轮里的那条来信；一轮里只有这些的，照旧按认不清挡。
// 宿主会写进 user/message 的每一种 kind 归哪一类、为什么，见 test/host-kinds.test.mjs 的清单；宿主加了新的，先进清单再进这里。
const IGNORE_KINDS = new Set([
  'time-context', 'model-selection', 'runtime-context', 'tool-jobs', 'repeat-tool-reminder', 'skill-catalog', 'plan-mode', 'ptc-mode', 'compact-checkpoint',
  // 1.5.0
  'user-approval', 'skill-invocation', 'plugin-reference', 'action-cards', 'tool-goal', 'todo-reminder', 'working-directory', 'timeline-priority',
  'tmux-context', 'latest-reminder', 'cua-activity', 'cua-held-inputs', 'cua-inputs-released', 'cordis-host-runner',
  'bili-humanism-post-viewing-question', 'bili-humanism-personality-review', 'bili-humanism-shadow-review',
])
const IM_RE = /^(?:sys-)?im-([a-z][a-z0-9]*)-\d+(?:-\d+)?(?:-([amx]))?$/
const SAY_RE = /^say-/
const SAY_OWNER_RE = /^say-owner-/ // dsh-fish 1.4.6 起，主人那句带 owner；群友、来客的没有
const SELF_RE = /^(?:sys-)?(?:wake|wake-fresh|proactive|reach|night|carry)-/
const AFTER_R_RE = /^(?:sys-)?after-\d+-r$/
const AFTER_RE = /^(?:sys-)?after-/
const HELPER_O_RE = /^(?:sys-)?helper-reply-\d+-o$/
const HELPER_RE = /^(?:sys-)?helper-reply-/
const LIVE_RE = /^sys-im-live-\d+-\d+-m$/

/**
 * 一条 user/message 的 data → 受众记录（只在内存里；地址带号码，不落盘）。
 * ctx：{ ownerChat }（桥在内存里发布的主人私聊地址 qq:private:<号>）。
 * → { kind, address, gate, teach, media, src, why, ownerMismatch, ownerUnverified, ownerHere }
 */
export function audienceOfMessage(data, ctx) {
  let srcName = '-'
  const R = (kind, extra) => ({
    kind, address: null, gate: null, teach: 0, media: [], src: srcName, why: null,
    ownerMismatch: false, ownerUnverified: false, ownerHere: kind === 'owner' || kind === 'desk-cmd',
    ...(extra ?? {}),
  })
  try {
    const d = isObj(data) ? data : {}
    const src = isObj(d.source) ? d.source : {}
    const sk = isStr(src.kind) ? src.kind : ''
    const rpc = isStr(src.rpcId) ? src.rpcId : ''
    const id = isStr(d.id) ? d.id : ''
    srcName = safeName(sk)
    // 1. 宿主和插件自己的上下文、同一轮里插件自己的续问：不算触发
    if (IGNORE_KINDS.has(sk) || sk.startsWith('plugin:') || sk.startsWith('nowledge')) return R('ignore')
    // 1′. 工作区说明文件：不算人，单独计数
    if (sk === 'agent-instructions') return R('instructions')
    // 1″. 宿主写明是别人递的（1.5.0）：LiveShare 开着时，看分享的人也能往会话里说话，也能点「继续」，时区照样带着。宿主只在说话的不是主人时才写 principal
    if (src.principal !== undefined && src.principal !== null && !(isObj(src.principal) && src.principal.kind === 'owner')) return R('unknown', { why: 'principal' })
    // 2. 失败后继续：换成上一轮的存档（turnReduce 做）
    if (sk === 'retry') return R('retry')
    // 3. dsh-fish 直接追加的便条
    if (id.startsWith('fish-note-') && rpc === '') return R(NOTE_OWN_RE.test(allText(d.content).trimStart()) ? 'note-own' : 'note-others')
    // 4 / 4′. 桥路由来的
    const im = IM_RE.exec(rpc)
    if (im) {
      const gate = im[2] ?? null
      const text = firstText(d.content)
      const env = envelopeOf(text)
      if (env === null || env.channel !== im[1]) return R('unknown', { why: 'envelope', gate })
      const teach = teachLines(text)
      const media = messageMediaNames(d, ctx)
      if (env.channel === 'qq') {
        const m = /^(group|private):(\d{1,20})$/.exec(env.chat)
        if (m === null) return R('unknown', { why: 'qq-chat', gate, teach })
        const address = `qq:${m[1]}:${m[2]}`
        if (m[1] === 'group') return R('group', { address, gate, teach, media, ownerHere: gate === 'a' || gate === 'x' })
        if (gate === 'm') return R('guest', { address, gate, teach, media })
        if (gate === null) return R('unknown', { why: 'legacy-private', address, gate, teach, media })
        const owner = isObj(ctx) && isStr(ctx.ownerChat) && ctx.ownerChat !== '' ? ctx.ownerChat : null
        if (owner === null) return R('owner', { address, gate, teach, media, ownerUnverified: true })
        if (address === owner) return R('owner', { address, gate, teach, media })
        return R('guest', { address, gate, teach, media, ownerMismatch: true })
      }
      if (env.channel === 'telegram' && env.chat === 'owner' && sk === 'user' && /^sys-im-telegram-\d+-\d+-a$/.test(rpc)) {
        return R('owner', { address: 'telegram:owner', gate, teach, media, why: 'telegram' })
      }
      if (env.channel === 'telegram' && /^-[1-9]\d*(?::[1-9]\d*)?$/.test(env.chat) && sk === 'user' && /^sys-im-telegram-\d+-\d+-m$/.test(rpc)) {
        return R('group', { address: 'telegram:' + env.chat, gate, teach, media })
      }
      if (env.channel === 'telegram' && /^private:[1-9]\d*$/.test(env.chat) && sk === 'user' && /^sys-im-telegram-\d+-\d+-m$/.test(rpc)) {
        return R('guest', { address: 'telegram:' + env.chat, gate, teach, media })
      }
      if (env.channel === 'claude' && env.chat === 'desk') return R('claude', { gate, teach, media })
      if (env.channel === 'mc' && env.chat === 'chat') return R('mc', { gate, teach, media })
      // 1.4.4：VRChat 头顶聊天框那一路（桥从游戏日志里读出来送的，里面有别人起的名字）
      if (env.channel === 'vrc' && env.chat === 'chatbox') return R('vrc', { gate, teach, media })
      // 1.5.0：直播弹幕（fish-live 递的）。单算一种，不归 group：归了群，弹幕和群消息并进同一轮时 single 会指到那个群，qq_history 就放了
      if (env.channel === 'live' && env.chat === 'danmaku' && sk === 'user' && LIVE_RE.test(rpc)) return R('live', { gate, teach, media })
      if (env.channel === 'sts' && env.chat === 'game') return R('sts', { gate, teach, media })
      return R('unknown', { why: 'channel', gate, teach })
    }
    // 5. 桌面打字
    if (sk === 'user' && Boolean(src.clientTimeZone)) return R('owner', { why: 'desk', media: messageMediaNames(d, ctx) })
    // 5′. dsh-fish 的 /say 递进来的一句。群友、来客的话也走这条路，编号带 owner 的才是主人（1.5.0；以前都算主人）。
    //     1.4.6 以前的 dsh-fish 两种编号一样，分不开，按认不清挡
    if (sk === 'user' && SAY_RE.test(rpc)) return SAY_OWNER_RE.test(rpc) ? R('owner', { why: 'say' }) : R('unknown', { why: 'say' })
    // 5″. /goal 起的每一轮、会话引用
    if (sk === 'goal' || sk === 'session-reference') return R('owner', { why: sk })
    // 5‴. 主人在桌面上用命令带进来的一句（kind user、没 rpcId、没时区、source 上没有 fish）
    if (sk === 'user' && rpc === '' && !src.clientTimeZone && !hasOwn(src, 'fish')) return R('desk-cmd')
    // 6. 她自己起的轮
    if (SELF_RE.test(rpc) || sk === 'fish-wake' || sk === 'schedule') return R('self')
    // 7 / 7′. 「聊完那一下」：有人接话（-r）按外人；没人接话按她自己的
    if (AFTER_R_RE.test(rpc)) return R('after')
    if (AFTER_RE.test(rpc)) return R('self', { why: 'after-quiet' })
    // 8 / 8′. 帮手回话：-o（交代时是只有主人或只有她的那一轮）按她自己的；没记号的按外人
    if (HELPER_O_RE.test(rpc)) return R('self', { why: 'helper-own' })
    if (HELPER_RE.test(rpc)) return R('helper-reply')
    // 9. 别的。宿主的这几种有意留在这里，按认不清挡：
    //    agent-message / subagent-settled：别的会话递来的话。消息上只有对方的会话 id，认不出是哪一轮派的，放了，群里派出去的活会带着群友的话按主人算；
    //    session-auto-resume：重启后宿主自动续跑。被打断的那一轮是谁引起的只记在内存里，重启就没了；
    //    user-question-reply：选项卡片晚到的回答。宿主的 LiveShare 开着时，看分享的人也能答，消息上看不出是谁
    return R('unknown', { why: 'kind' })
  } catch {
    return R('unknown', { why: 'error' })
  }
}

// ---------------------------------------------------------------- 归约：session/event → 轮次表（见 docs/zh/audience-gate.md「门挂在哪」）

const HANDLED = new Set(['turn/start', 'turn/end', 'user/message', 'tool/call', 'tool/result', 'assistant/message'])

/** 一轮（或一份存档、一段轮外的待算）的汇总：只升不降，丢触发不会放松 */
function emptyAgg(n, startSeq) {
  return {
    v: 1, n, startSeq, count: 0, kinds: [], outside: [], ownerPresent: false, retryNoSnap: false,
    ownerMismatch: 0, ownerUnverified: 0, uncertainKinds: [], teach: 0, noteIn: false, memes: [],
  }
}
/** 这一轮 send_meme 给出的 absPath（只在内存里；没有这个键的旧样子当空） */
const memesOf = (a) => (isObj(a) && Array.isArray(a.memes) ? a.memes.filter((p) => isStr(p)) : [])
function isAgg(a) {
  return isObj(a) && a.v === 1 && Array.isArray(a.kinds) && Array.isArray(a.outside) && Array.isArray(a.uncertainKinds)
}
function addRec(agg, rec) {
  const a = { ...agg }
  a.count = agg.count + 1
  a.kinds = addSorted(agg.kinds, normKind(rec.kind))
  if ((rec.kind === 'group' || rec.kind === 'guest') && isStr(rec.address) && !agg.outside.includes(rec.address) && agg.outside.length < LIMITS.outside) {
    a.outside = [...agg.outside, rec.address].sort()
  }
  if (rec.ownerHere === true || rec.catHere === true) a.ownerPresent = true
  if (rec.ownerMismatch === true) a.ownerMismatch = agg.ownerMismatch + 1
  if (rec.ownerUnverified === true) a.ownerUnverified = agg.ownerUnverified + 1
  if (rec.kind === 'unknown') {
    const u = `${rec.why ?? '?'}|${rec.src ?? '-'}`
    if (!agg.uncertainKinds.includes(u) && agg.uncertainKinds.length < LIMITS.uncertainKinds) a.uncertainKinds = [...agg.uncertainKinds, u].sort()
  }
  if (rec.retryNoSnap === true) a.retryNoSnap = true
  if (rec.kind === 'note-others') a.noteIn = true
  if (typeof rec.teach === 'number' && rec.teach > 0) a.teach = agg.teach + rec.teach
  return a
}
function normAgg(x) {
  if (!isAgg(x)) return null
  if (!x.kinds.includes(LEGACY_OWNER_KIND) && hasOwn(x, 'ownerPresent') && x.catPresent !== true) return x
  return { ...x, kinds: normKinds(x.kinds), ownerPresent: ownerPresentIn(x) }
}
function mergeAgg(a, b) {
  const outside = sortUniq([...a.outside, ...b.outside]).slice(0, Math.max(LIMITS.outside, 2))
  return {
    ...a,
    count: a.count + b.count,
    kinds: normKinds([...a.kinds, ...b.kinds]),
    outside,
    ownerPresent: ownerPresentIn(a) || ownerPresentIn(b),
    retryNoSnap: a.retryNoSnap || b.retryNoSnap,
    ownerMismatch: a.ownerMismatch + b.ownerMismatch,
    ownerUnverified: a.ownerUnverified + b.ownerUnverified,
    uncertainKinds: sortUniq([...a.uncertainKinds, ...b.uncertainKinds]).slice(0, LIMITS.uncertainKinds),
    teach: a.teach + b.teach,
    noteIn: a.noteIn || b.noteIn,
    memes: [...new Set([...memesOf(a), ...memesOf(b)])].slice(0, LIMITS.memes),
  }
}

function emptySession() {
  return { turn: null, pending: null, snap: null, noteFresh: false, calls: new Map() }
}

/**
 * onebot 自己的会话 id（dsh-onebot-qq 0.10.0）：chat.js 的 sessionIdForChat 是「onebot-<group|private>-<号>」；registry.js 的 freshSessionId
 * 在它后面再接「-<毫秒时刻的 36 进制>」另起一个（她 home 里就有这种；1.3.0 起认）；两种后面都可能再接「_sub:…」
 * （P0 baseSid 去掉的那一截；rc.3 源码里现在找不到谁造它，照旧认）。36 进制那段最长 16 个字（毫秒时刻现在是 8 个字），只认小写和数字。
 */
const ONEBOT_SID = /^onebot-(group|private)-(\d{1,20})(?:-[0-9a-z]{1,16})?(?:_sub:[\s\S]*)?$/
/**
 * 退回 onebot 自己会话时，按会话 id 认的触发。群的会话不管带不带后缀都按那个群认；私聊的会话按「onebot-private-<号>」那一段
 * 和主人的会话（ctx.ownerSession，桥发布的 onebot-private-<主人的号>，也照同一个正则去掉后缀和 _sub:）比号码：一样是主人，不一样是来客；
 * 认不出主人的会话（没给、不是 onebot 私聊的写法）按认不清。
 */
function sessionRec(sid, ctx) {
  const m = isStr(sid) ? ONEBOT_SID.exec(sid) : null
  if (m === null) return null
  const address = `qq:${m[1]}:${m[2]}`
  const base = { address, gate: null, teach: 0, media: [], src: 'session-id', ownerMismatch: false, ownerUnverified: false }
  if (m[1] === 'group') return { ...base, kind: 'group', why: 'session-id', ownerHere: false }
  const om = isObj(ctx) && isStr(ctx.ownerSession) && ctx.ownerSession !== '' ? ONEBOT_SID.exec(ctx.ownerSession) : null
  if (om === null || om[1] !== 'private') return { ...base, kind: 'unknown', why: 'no-owner-session', ownerHere: false }
  if (om[2] === m[2]) return { ...base, kind: 'owner', why: 'session-id', ownerHere: true }
  return { ...base, kind: 'guest', why: 'session-id', ownerHere: false }
}

const policyOf = (p) => {
  const src = isObj(p) && isObj(p.classes) ? p.classes : p
  if (!isObj(src)) return POLICY_DEFAULT
  const out = { ...POLICY_DEFAULT }
  if (hasOwn(src, LEGACY_OWNER_KIND) && hasOwn(CLASS_RANK, src[LEGACY_OWNER_KIND])) out.owner = src[LEGACY_OWNER_KIND]
  for (const k of AUDIENCE_KINDS) if (hasOwn(src, k) && hasOwn(CLASS_RANK, src[k])) out[k] = src[k]
  return out
}

function addMedia(media, address, names) {
  if (!isStr(address) || names.length === 0) return media
  const old = media.get(address)
  const set = new Set(old ?? [])
  let changed = false
  for (const n of names) {
    if (set.has(n)) continue
    set.add(n)
    changed = true
    if (set.size > LIMITS.namesPerChat) set.delete(set.values().next().value)
  }
  if (!changed) return media
  const out = new Map(media)
  out.delete(address)
  out.set(address, set)
  while (out.size > LIMITS.chats) out.delete(out.keys().next().value)
  return out
}

/** 新的空状态。state：{ v:1, tick, sessions: Map<会话 id, 会话表>, media: Map<地址, Set<小写文件名>> } */
export function newState() {
  return { v: 1, tick: 0, sessions: new Map(), media: new Map() }
}
const isState = (s) => isObj(s) && s.v === 1 && s.sessions instanceof Map && s.media instanceof Map

const QQ_ADDR_LOOSE = /^(?:qq:)?(group|private):(\d{5,12})$/

/**
 * 归约：吃一条 session/event，回新的状态（不改入参）。只管调用方认定的「她的会话」。
 * ctx：{ ownerChat, ownerSession, config, mediaOf }（config 是 gateConfig 的结果，只用它的 classes 算调用那一刻的 single）。
 * 图名表（1.4.3）只收结构化附件：消息里 image / file 块的 attachment.name，加上 ctx.mediaOf 回的名字或路径。
 * mediaOf(src) 由调用方给（可省）：src 是 { type: 'message', data }（一条 user/message 的 data）或
 * { type: 'result', tool: 'qq_history', callId, chat, data }（qq_history 的 tool/result）；回这条消息、这次结果里的附件
 * （宿主或 onebot 交来的附件段）的文件名或路径数组。只收 onebot 存图那种名字；抛错、回的不是数组都按没有。
 * 出错时把这个会话的表整个丢掉（下一次调用落到「表丢了」，按严）。
 */
export function turnReduce(state, sessionId, event, ctx) {
  const st = isState(state) ? state : newState()
  try {
    if (!isStr(sessionId) || sessionId === '' || !isObj(event) || !isStr(event.type) || !HANDLED.has(event.type)) return st
    const prev = st.sessions.get(sessionId) ?? emptySession()
    const d = isObj(event.data) ? event.data : {}
    let S = prev
    let media = st.media
    switch (event.type) {
      case 'turn/start': {
        let t = emptyAgg(intOr(d.turn), numOr(event.seq))
        if (S.pending !== null) t = mergeAgg(t, S.pending)
        if (S.noteFresh) t = addRec(t, { kind: 'note-others', src: 'note-pending', why: 'note-pending' })
        const sr = sessionRec(sessionId, ctx)
        if (sr !== null) t = addRec(t, sr)
        S = { ...S, turn: t, pending: null }
        break
      }
      case 'user/message': {
        let rec = audienceOfMessage(d, ctx)
        if (rec.kind === 'ignore') return st
        if (rec.kind === 'retry') {
          if (S.snap !== null) {
            if (S.turn !== null) S = { ...S, turn: mergeAgg(S.turn, S.snap) }
            else S = { ...S, pending: mergeAgg(S.pending ?? emptyAgg(null, null), S.snap) }
            break
          }
          rec = { ...rec, kind: 'unknown', why: 'retry-no-snap', retryNoSnap: true }
        }
        if (rec.kind === 'note-others') S = { ...S, noteFresh: true }
        if (S.turn !== null) S = { ...S, turn: addRec(S.turn, rec) }
        else S = { ...S, pending: addRec(S.pending ?? emptyAgg(null, null), rec) }
        if ((rec.kind === 'group' || rec.kind === 'guest') && rec.media.length > 0) media = addMedia(media, rec.address, rec.media)
        break
      }
      case 'tool/call': {
        const name = isStr(d.name) ? d.name : ''
        if (name !== 'qq_history' && name !== 'doubao_paint' && name !== 'send_meme') return st
        const callId = isStr(d.callId) && d.callId !== '' ? d.callId : null
        if (callId === null) return st
        let chat = null
        if (name === 'qq_history') {
          const a = argsOf(d.arguments)
          const m = a !== null && isStr(a.chat) ? QQ_ADDR_LOOSE.exec(a.chat.trim()) : null
          chat = m === null ? null : `qq:${m[1]}:${m[2]}`
        }
        const single = name === 'doubao_paint' ? turnGate(S.turn, isObj(ctx) ? ctx.config : undefined).single : null
        const calls = new Map(S.calls)
        calls.delete(callId)
        calls.set(callId, { name, chat, single })
        while (calls.size > LIMITS.calls) calls.delete(calls.keys().next().value)
        S = { ...S, calls }
        break
      }
      case 'tool/result': {
        const msg = isObj(d.message) ? d.message : {}
        const callId = isStr(msg.toolCallId) ? msg.toolCallId : null
        if (callId === null || !S.calls.has(callId)) return st
        const call = S.calls.get(callId)
        const calls = new Map(S.calls)
        calls.delete(callId)
        S = { ...S, calls }
        if (msg.isError === true || d.error !== undefined) break
        const text = allText(msg.content)
        if (call.name === 'qq_history' && call.chat !== null) {
          const got = blockMediaNames(msg.content)
          hookedMediaNames(ctx, Object.freeze({ type: 'result', tool: 'qq_history', callId, chat: call.chat, data: d }), got)
          media = addMedia(media, call.chat, [...got])
        }
        if (call.name === 'doubao_paint' && isStr(call.single)) media = addMedia(media, call.single, paintedNames(text))
        // send_meme：这一轮给出的图库路径记进这一轮（turn/start 开新的一轮就没了），qqbot_send_file 只放正好是它们的
        if (call.name === 'send_meme' && S.turn !== null) {
          const ps = memePaths(text)
          const old = memesOf(S.turn)
          const add = ps.filter((p) => !old.includes(p))
          if (add.length > 0) S = { ...S, turn: { ...S.turn, memes: [...old, ...add].slice(0, LIMITS.memes) } }
        }
        break
      }
      case 'assistant/message': {
        if (d.interrupted !== true && S.turn !== null && S.turn.noteIn && S.noteFresh) S = { ...S, noteFresh: false }
        break
      }
      case 'turn/end': {
        S = S.turn !== null ? { ...S, snap: S.turn, turn: null, pending: null } : { ...S, pending: null }
        break
      }
      default:
        return st
    }
    if (S === prev && media === st.media) return st
    const sessions = new Map(st.sessions)
    sessions.delete(sessionId)
    sessions.set(sessionId, S)
    while (sessions.size > LIMITS.sessions) sessions.delete(sessions.keys().next().value)
    return { v: 1, tick: st.tick + 1, sessions, media }
  } catch {
    try {
      if (!st.sessions.has(sessionId)) return st
      const sessions = new Map(st.sessions)
      sessions.delete(sessionId)
      return { v: 1, tick: st.tick + 1, sessions, media: st.media }
    } catch {
      return newState()
    }
  }
}

/** 这个会话现在这一轮的汇总；没有（没见过 turn/start、表丢了）回 null */
export function turnOf(state, sessionId) {
  try {
    if (!isState(state) || !isStr(sessionId)) return null
    const S = state.sessions.get(sessionId)
    return S !== undefined && isAgg(S.turn) ? S.turn : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 一轮 → 门的类别（见 docs/zh/audience-gate.md「一轮分三类」）

const LOST_GATE = Object.freeze({
  cls: 'gate', kinds: Object.freeze(['unknown']), gatedBy: Object.freeze([]), ownerPresent: false, single: null, uncertain: true,
  lost: true, empty: false, onlyMc: false, onlyVrc: false, onlyLive: false, retryNoSnap: false, n: null, startSeq: null, reasons: Object.freeze(['unknown']),
  outside: Object.freeze([]), uncertainKinds: Object.freeze(['lost|-']), memes: Object.freeze([]),
})
const isGate = (g) => isObj(g) && hasOwn(CLASS_RANK, g.cls) && Array.isArray(g.kinds) && Array.isArray(g.gatedBy)

/**
 * 一轮的汇总 → { cls, kinds, gatedBy, ownerPresent, single, uncertain, lost, empty, onlyMc, onlyVrc, onlyLive, retryNoSnap, n, startSeq, reasons, outside, uncertainKinds, memes }。
 * onlyMc / onlyVrc：这一轮受门管的种类全是 mc（全是 vrc），而且没有认不清的（1.4.4 起有 onlyVrc）。
 * onlyLive（1.5.0）：受门管的种类全是 live，别的只有主人和她自己的（缺省是 open 的那几种）。比上面两个严：gate.json 把群改成 open 或 watch 也不算，Claude 桌在场也不算。
 * policy：classes 映射（或带 classes 的 gateConfig 结果）；缺省 POLICY_DEFAULT。turn 是 null → 「表丢了」：gate、uncertain、lost。
 * 一轮里还没有任何触发 → 按认不清算（unknown，empty:true）。
 */
export function turnGate(turn, policy) {
  try {
    if (!isAgg(turn)) return LOST_GATE
    const pol = policyOf(policy)
    const norm = normKinds(turn.kinds)
    const empty = norm.length === 0
    const kinds = empty ? ['unknown'] : norm
    const clsOf = (k) => (hasOwn(pol, k) ? pol[k] : 'gate')
    let cls = 'open'
    for (const k of kinds) if (CLASS_RANK[clsOf(k)] > CLASS_RANK[cls]) cls = clsOf(k)
    const gatedBy = kinds.filter((k) => k !== 'unknown' && clsOf(k) === 'gate')
    // 有弹幕在场就不算「只有那一个聊天」：gate.json 把 live 改成 open、watch，观众也还在听，那个群的记录照旧不能翻
    const breaksSingle = kinds.some((k) => k !== 'group' && k !== 'guest' && (k === 'live' || clsOf(k) === 'gate'))
    const single = turn.outside.length === 1 && !breaksSingle ? turn.outside[0] : null
    const uncertain = kinds.includes('unknown')
    return {
      cls, kinds, gatedBy, ownerPresent: ownerPresentIn(turn), single, uncertain, lost: false, empty,
      onlyMc: gatedBy.length > 0 && gatedBy.every((k) => k === 'mc') && !uncertain,
      onlyVrc: gatedBy.length > 0 && gatedBy.every((k) => k === 'vrc') && !uncertain,
      onlyLive: gatedBy.length > 0 && gatedBy.every((k) => k === 'live') && kinds.every((k) => k === 'live' || POLICY_DEFAULT[k] === 'open'),
      retryNoSnap: turn.retryNoSnap === true, n: turn.n ?? null, startSeq: turn.startSeq ?? null,
      reasons: kinds.filter((k) => clsOf(k) === cls), outside: turn.outside.slice(),
      uncertainKinds: empty ? ['empty|-', ...turn.uncertainKinds] : turn.uncertainKinds.slice(),
      memes: memesOf(turn),
    }
  } catch {
    return LOST_GATE
  }
}

/**
 * 两边的表合起来（插件自己的 + 桥发布的，见 docs/zh/audience-gate.md「门挂在哪」）：同一轮（startSeq 相同）取并集；不是同一轮取 startSeq 大的那份、标 skew；
 * 一边没有就用另一边；都没有回 null。
 */
export function mergeTurns(a, b) {
  try {
    const A = normAgg(a)
    const B = normAgg(b)
    if (A === null) return B
    if (B === null) return A
    if (A.startSeq !== null && B.startSeq !== null && A.startSeq !== B.startSeq) return { ...(B.startSeq > A.startSeq ? B : A), skew: true }
    return mergeAgg(A, B)
  } catch {
    return null
  }
}

/** 两边判的类别不一样（同一轮才比；有一边没有不算） */
export function disagreeOf(a, b, policy) {
  try {
    if (!isAgg(a) || !isAgg(b)) return false
    if (a.startSeq !== null && b.startSeq !== null && a.startSeq !== b.startSeq) return false
    return turnGate(a, policy).cls !== turnGate(b, policy).cls
  } catch {
    return true
  }
}

// ---------------------------------------------------------------- 工具表查找、参数检查（见 docs/zh/audience-gate.md「判定次序」「工具怎么归类」）

const ROW_BY_NAME = new Map(GATE_TABLE.filter((r) => r.match === 'exact').map((r) => [r.name, r]))
const PREFIX_ROWS = GATE_TABLE.filter((r) => r.match === 'prefix').slice().sort((x, y) => y.prefix.length - x.prefix.length)

/** 名字 → { row, prefix }：精确的先认，再按前缀（长的先），都没有 row 是 null */
export function rowOf(name) {
  try {
    if (!isStr(name) || name === '') return { row: null, prefix: false }
    const exact = ROW_BY_NAME.get(name)
    if (exact !== undefined) return { row: exact, prefix: false }
    for (const r of PREFIX_ROWS) if (name.length > r.prefix.length && name.startsWith(r.prefix)) return { row: r, prefix: true }
    return { row: null, prefix: false }
  } catch {
    return { row: null, prefix: false }
  }
}

const FILE_KEYS = ['file_path', 'path', 'filePath', 'notebook_path']
const ODD_PREFIX = /^[\\/]{2}|^[\\/][?]{2}[\\/]/
const TILDE = /^~(?:$|[\\/])/
const DRIVE_ABS = /^[A-Za-z]:[\\/]/
const DRIVE_REL = /^[A-Za-z]:(?![\\/])/

/** 每段末尾的点和空格去掉（照桥 fishTrimSegEnds：线性，按段从尾巴往前扫） */
function trimSegEnds(s) {
  return s.split(/([\\/])/).map((seg, i) => {
    if (i % 2 === 1) return seg
    let t = seg.length
    while (t > 0 && (seg[t - 1] === '.' || seg[t - 1] === ' ')) t -= 1
    if (t === seg.length) return seg
    if (t > 0) return seg.slice(0, t)
    const sp = seg.indexOf(' ')
    return sp < 0 || sp === seg.length - 1 ? seg : seg.slice(0, sp + 1)
  }).join('')
}

/**
 * 路径 → 比较用的绝对写法；认不得回 null（只比字符串、不碰盘）。
 * opts：{ tilde: 展开 ~（read 一类）, base: 相对路径的起点（缺省 ctx.fishHome） }。
 */
function normPath(p, c, opts) {
  if (!isStr(p) || p === '' || p.length > LIMITS.pathMax) return null
  const P = isObj(c) && isObj(c.path) ? c.path : null
  if (P === null || typeof P.resolve !== 'function') return null
  if (ODD_PREFIX.test(p) || DRIVE_REL.test(p)) return null
  const win = P.sep === '\\'
  let s = p
  if (TILDE.test(s)) {
    if (!(opts && opts.tilde === true) || !isStr(c.home) || !(win ? DRIVE_ABS.test(c.home) : c.home.startsWith('/'))) return null
    s = c.home + s.slice(1)
  }
  let abs
  if (win ? DRIVE_ABS.test(s) : s.startsWith('/')) abs = P.resolve(s)
  else if (s.startsWith('/') || s.startsWith('\\')) return null // win32 上「\foo」是当前盘的根：认不得，挡
  else {
    const base = opts && isStr(opts.base) ? opts.base : isStr(c.fishHome) ? c.fishHome : null
    if (base === null || !(win ? DRIVE_ABS.test(base) : base.startsWith('/'))) return null
    abs = P.resolve(base, s)
  }
  if (!isStr(abs)) return null
  if (win) {
    if (!DRIVE_ABS.test(abs)) return null
    abs = abs.slice(0, 2) + abs.slice(2).replace(/:[^\\/]*/g, '')
    abs = trimSegEnds(abs)
  }
  return abs
}
function inside(abs, root, c) {
  if (!isStr(abs) || !isStr(root) || root === '') return false
  const win = isObj(c) && isObj(c.path) && c.path.sep === '\\'
  const norm = (x) => {
    let y = win ? x.replace(/\//g, '\\').toLowerCase() : x
    const sep = win ? '\\' : '/'
    while (y.length > 3 && y.endsWith(sep)) y = y.slice(0, -1)
    return y
  }
  const a = norm(abs)
  const r = norm(root)
  const sep = win ? '\\' : '/'
  return a === r || a.startsWith(r.endsWith(sep) ? r : r + sep)
}
const isAbsFor = (s, c) => {
  const win = !(isObj(c) && isObj(c.path) && c.path.sep === '/')
  return win ? DRIVE_ABS.test(s) : (s.startsWith('/') && !ODD_PREFIX.test(s))
}
function rootsOf(list, c) {
  const out = []
  for (const r of list) {
    if (!isStr(r) || !isAbsFor(r, c)) continue
    const n = normPath(r, c, { tilde: false })
    if (n !== null) out.push(n)
  }
  return out
}

/** 这个聊天自己的图：路径在给定的目录里，并且文件名在这一轮那一个外人聊天的 chatMedia 里。回 null 表示可以；否则回原因 */
function mediaWhy(p, g, c, dirKeys) {
  if (!isStr(g.single)) return 'no-single'
  if (!isStr(p)) return 'not-string'
  const s = p.trim()
  if (!isAbsFor(s, c)) return 'not-abs'
  const abs = normPath(s, c, { tilde: false })
  if (abs === null) return 'odd'
  const roots = rootsOf(dirKeys.map((k) => (isObj(c) ? c[k] : undefined)), c)
  if (!roots.some((r) => inside(abs, r, c))) return 'outside-dirs'
  const name = baseName(abs).toLowerCase()
  const set = isObj(c) && c.media instanceof Map ? c.media.get(g.single) : undefined
  return set instanceof Set && set.has(name) ? null : 'other-chat'
}

/**
 * qqbot_send_file 的路径正好是这一轮 send_meme 给出的某个 absPath（两边都过 normPath 再比），而且：
 * - 在图库根 ctx.memeDirs 里（1.3.0 起正向认）。调用方给的是 dsh-meme 的两个缺省图库根：<DSH_MEME_HOME 或家目录>\.dsh\meme-packs
 *   （.send-cache 也在它下面）、<DSH_HOME>\profiles\desktop\node_modules\dsh-meme\memes。只比字符串、不碰盘：描述里带换行多造出来的一行，
 *   指到老 junction（C:\Documents and Settings\…）、.. 绕回豆包目录、8.3 短名，字面上都不在图库根里，不放；门的结论不再靠上游 send_meme
 *   把描述截到 80 字。设置里另配的 packsDir / memeRoot 不认（往严的方向错）；ctx 没给 memeDirs 的（旧调用方）一律不放；
 * - 不在 mediaDir / doubaoDir 里（那两个目录照「本聊天的图」认，原来那一句留着）。
 * read_image、doubao_paint 的参考图不走这一条。
 */
function memeHit(p, g, c) {
  const memes = isObj(g) ? memesOf(g) : []
  if (memes.length === 0 || !isStr(p)) return false
  const s = p.trim()
  if (!isAbsFor(s, c)) return false
  const abs = normPath(s, c, { tilde: false })
  if (abs === null) return false
  const galleries = rootsOf(isObj(c) && Array.isArray(c.memeDirs) ? c.memeDirs.slice(0, 8) : [], c)
  if (!galleries.some((r) => inside(abs, r, c))) return false
  if (rootsOf([isObj(c) ? c.mediaDir : undefined, isObj(c) ? c.doubaoDir : undefined], c).some((r) => inside(abs, r, c))) return false
  return memes.some((m) => {
    const n = normPath(m, c, { tilde: false })
    return n !== null && inside(abs, n, c) && inside(n, abs, c)
  })
}

/**
 * 「qq」的参数里，哪些键装的是什么。正文（只看里面的 CQ 码）；人写的短字（名片、标题、理由，斜杠是平常字）；群文件里的目录；
 * 装文件的键（协议端会照着去读，所以只认网址、base64、光一个文件名，其余都当本机文件）。别的键带斜杠就当本机文件。
 */
const QQ_TEXT_KEYS = new Set(['text', 'content', 'message', 'raw_message'])
const QQ_LABEL_KEYS = new Set(['name', 'title', 'card', 'nickname', 'group_name', 'special_title', 'reason', 'comment', 'remark', 'summary', 'prompt', 'source', 'desc'])
const QQ_FOLDER_KEYS = new Set(['folder', 'folder_id', 'parent_id', 'parent_directory', 'target_directory', 'current_parent_directory'])
const QQ_FILE_KEY = /^(?:files?|url|uri|src|images?|img|pics?|picture|paths?|file_?path|thumb|cover|video|audio|record|voice|avatar|icon)$/
const cqPlain = (s) => s.replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&')
/** 网上的、写在参数里的（base64）。大小写、前后空白都要正好：协议端认不出来就会当本机路径 */
const QQ_REMOTE = /^(?:https?:\/\/[^\\/.\s]|base64:\/\/)/
/** 一看就是本机文件：file: 地址、盘符、/ \ ~ 开头、任何一段是 .. */
const localLike = (s) => /^(?:file:|[a-z]:|[\\/]|~)/i.test(s) || /(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(s)
/**
 * 「qq」的参数里提到的本机文件，一个不漏地收出来；太深、太多、不是对象时回 null（当成查不了，挡）。
 * 能按 JSON 解开的字符串解开再看：协议端收到字符串的消息段数组也会解。
 * 上传类的动作（upload_ 开头）里，光一个文件名也算：协议端按自己的工作目录去找。
 */
function qqLocalFiles(a) {
  const params = argsOf(a.params)
  if (params === null) return null
  const upload = isStr(a.action) && /^[._]*(?:nc_)?upload_/i.test(a.action.trim())
  const out = []
  let seen = 0
  const isLocal = (v, key) => {
    if (QQ_REMOTE.test(v) || v.trim() === '') return false
    const s = v.trim()
    if (QQ_FILE_KEY.test(key)) return upload || /[\\/:%~]/.test(s) || localLike(s)
    if (key === 'file_id' && /^\/?[\w-]{8,}$/.test(s)) return false // 群文件的编号常以 / 开头
    return localLike(s) || (!QQ_LABEL_KEYS.has(key) && /[\\/]/.test(s))
  }
  const visit = (v, key, depth) => {
    if (depth > 32) return false
    if (isStr(v)) {
      if ((seen += 1) > 4096) return false
      if (/^\s*[[{"]/.test(v)) {
        let inner
        try { inner = JSON.parse(v) } catch { /* 不是 JSON，照平常的字看 */ }
        if (inner !== undefined) return visit(inner, key, depth + 1)
      }
      for (const m of v.matchAll(/\[CQ:[^\],]*((?:,[^\]]*)?)\]/gi)) {
        for (const pair of m[1].split(',')) {
          const eq = pair.indexOf('=')
          if (eq > 0 && !visit(cqPlain(pair.slice(eq + 1)), pair.slice(0, eq).trim().toLowerCase(), depth + 1)) return false
        }
      }
      if (!QQ_TEXT_KEYS.has(key) && !QQ_FOLDER_KEYS.has(key) && isLocal(v, key)) out.push(v)
      return true
    }
    if (Array.isArray(v)) return v.every((x) => visit(x, key, depth + 1))
    if (v !== null && typeof v === 'object') return Object.entries(v).every(([k, x]) => visit(x, k.trim().toLowerCase(), depth + 1))
    return true
  }
  return visit(params, '', 0) ? out : null
}

const ok = (why) => ({ ok: true, why })
const no = (why) => ({ ok: false, why })
const NOTE_ACTIONS = new Set(['add', 'list', 'update', 'log', 'drop', 'done'])
/** vrc 的 action（1.4.4）：交还身体、停下动作的三样；接上、看、动身体的三样（借主人的号） */
const VRC_RELEASE = new Set(['free', 'stop', 'leave'])
const VRC_BORROW = new Set(['join', 'do', 'look'])

// ---------------------------------------------------------------- url-public（1.4.0：先解析再判）
// 同步的一半（urlTarget、addrClass）只看字；异步的一半（resolveUrlPublic）问调用方注入的解析器。判定（CHECKS['url-public']）只认
// resolveUrlPublic 造出来的记录（URL_RECS），不认手写的对象。

/** 严格的点分 IPv4（解析器给的地址用它）：四段十进制、每段 0–255、不带前导 0 → 32 位无符号数；认不得回 null */
function ip4Strict(s) {
  if (!isStr(s) || s.length > 15) return null
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (m === null) return null
  let n = 0
  for (let i = 1; i <= 4; i += 1) {
    const p = m[i]
    if (p.length > 1 && p[0] === '0') return null
    const v = Number(p)
    if (v > 255) return null
    n = n * 256 + v
  }
  return n
}

/**
 * 网址主机名按 inet_aton 的老写法认 IPv4：一到四段，每段十进制 / 0x 十六进制 / 0 开头八进制，最后一段补满剩下的字节（127.1、2130706433、0x7f.1、0177.0.0.1）。
 * WHATWG 已经把 http(s) 网址里的这些写法换成点分，这里再认一遍是为了不靠它；认不得回 null。输入要先小写。
 */
function ip4Loose(s) {
  if (!isStr(s) || s === '' || s.length > 64) return null
  const parts = s.split('.')
  if (parts.length > 4) return null
  const vals = []
  for (const p of parts) {
    let v
    if (/^0x[0-9a-f]*$/.test(p)) v = p.length === 2 ? 0 : parseInt(p.slice(2), 16)
    else if (/^0[0-7]+$/.test(p)) v = parseInt(p.slice(1), 8)
    else if (/^(?:0|[1-9][0-9]*)$/.test(p)) v = Number(p)
    else return null
    if (!Number.isFinite(v)) return null
    vals.push(v)
  }
  const last = vals.pop()
  for (const v of vals) if (v > 255) return null
  const room = 256 ** (4 - vals.length)
  if (last >= room) return null
  let n = 0
  for (const v of vals) n = n * 256 + v
  return n * room + last
}

/**
 * IPv4（32 位数）是不是公网。不算的：0/8、10/8、100.64/10（CGNAT）、127/8、169.254/16、172.16/12、192.0/16（1.3.0 就是整段，只收严不放宽；
 * 里面有 192.0.0/24、192.0.2/24 文档段）、192.88.99/24（6to4 中继）、192.168/16、198.18/15（基准测试，也是一些代理 fake-ip 的段）、
 * 198.51.100/24、203.0.113/24（文档段）、224/4 组播、240/4 保留和广播。
 */
function ip4Public(n) {
  const a = n >>> 24
  const b = (n >>> 16) & 255
  const c = (n >>> 8) & 255
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && (b === 168 || b === 0)) return false
  if (a === 192 && b === 88 && c === 99) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  return true
}

/** IPv6 文本（小写、不带方括号）→ 8 个 16 位数；带区号（%）、写法不对回 null。末尾可以是点分 IPv4（::ffff:1.2.3.4） */
function ip6Words(s) {
  if (!isStr(s) || s.length < 2 || s.length > 45 || !/^[0-9a-f:.]+$/.test(s)) return null
  let body = s
  let tail = []
  if (s.includes('.')) {
    const i = s.lastIndexOf(':')
    if (i < 0) return null
    const v4 = ip4Strict(s.slice(i + 1))
    if (v4 === null) return null
    tail = [v4 >>> 16, v4 & 0xffff]
    body = s.slice(0, i + 1)
    if (!body.endsWith('::')) body = body.slice(0, -1)
  }
  const halves = body.split('::')
  if (halves.length > 2) return null
  const groups = (x) => (x === '' ? [] : x.split(':'))
  const head = groups(halves[0])
  const rest = halves.length === 2 ? groups(halves[1]) : []
  for (const g of [...head, ...rest]) if (!/^[0-9a-f]{1,4}$/.test(g)) return null
  const need = 8 - tail.length
  let words
  if (halves.length === 1) {
    if (head.length !== need) return null
    words = head
  } else {
    const fill = need - head.length - rest.length
    if (fill < 1) return null
    words = [...head, ...new Array(fill).fill('0'), ...rest]
  }
  return [...words.map((g) => parseInt(g, 16)), ...tail]
}

/**
 * IPv6 是不是公网：只认全球单播 2000::/3，里面再去掉 2001::/23（Teredo、基准测试、ORCHID 这些协议段）、2001:db8::/32 和 3fff::/20（文档段）、
 * 2002::/16（6to4，里面嵌着 IPv4）。::1、::、::ffff:…（IPv4 映射）、::a.b.c.d（IPv4 兼容）、64:ff9b::/96（NAT64）、fc00::/7、fe80::/10、
 * ff00::/8 都在 2000::/3 外面。1.3.0 的写法把 2::1、20::1 这类（头一组不足四位）当成了公网，这里改对
 */
function ip6Public(w) {
  const a = w[0]
  const b = w[1]
  if (a < 0x2000 || a > 0x3fff) return false
  if (a === 0x2001 && b < 0x0200) return false
  if (a === 0x2001 && b === 0x0db8) return false
  if (a === 0x2002) return false
  if (a === 0x3fff && b < 0x1000) return false
  return true
}

/**
 * 一个地址（解析器给的字符串或 { address }；也认带方括号的 IPv6）→ 'public' | 'local' | 'odd'。
 * IPv4 只认规范的点分（解析器给的就是这样；八进制、十六进制、带前导 0 的一律 odd），IPv6 认压缩写法和末尾点分；带百分号网卡区号的地址是 odd。
 */
export function addrClass(x) {
  try {
    const raw = isObj(x) ? x.address : x
    if (!isStr(raw) || raw === '' || raw.length > 64) return 'odd'
    let s = raw.toLowerCase()
    if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
    if (s.includes(':')) {
      const w = ip6Words(s)
      return w === null ? 'odd' : ip6Public(w) ? 'public' : 'local'
    }
    const n = ip4Strict(s)
    return n === null ? 'odd' : ip4Public(n) ? 'public' : 'local'
  } catch {
    return 'odd'
  }
}

/** 不问 DNS 就算本机 / 内网的顶级域：localhost（RFC 6761）、mDNS 的 local、内网约定的几种、.arpa（反查、home.arpa）、文档和测试用的几种 */
const LOCAL_TLDS = new Set(['localhost', 'local', 'internal', 'lan', 'intranet', 'corp', 'home', 'localdomain', 'private', 'arpa', 'test', 'invalid', 'example', 'onion', 'alt'])
const NUMERIC_LABEL = /^(?:0x[0-9a-f]*|[0-9]+)$/
const HOST_LABEL = /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/

/**
 * 网址 → 要不要、要问谁（同步的那一半，不碰网络）：
 * - { ok:false, why }：不用问 DNS 就知道不放（url-bad / scheme / userinfo / host-odd / local）；
 * - { ok:true, literal:true, host, key }：主机就是公网 IP（各种老写法、方括号 IPv6 都先认成地址），不用解析；
 * - { ok:true, literal:false, host, key }：要解析的名字。host 交给解析器：就是 WHATWG 的 hostname（小写，末尾一个点照留），
 *   和取网页那一方（DSH 的 http 取网页走 undici → getaddrinfo）解析的是同一个字；key 是记录和判定比对用的（同 host）。
 * 末尾两个以上的点、空段、超长、段里有怪字、末段像数字的，都算 host-odd。
 */
export function urlTarget(raw) {
  try {
    if (!isStr(raw) || raw.length > LIMITS.pathMax) return { ok: false, why: 'url-bad' }
    const s = raw.trim()
    if (s === '') return { ok: false, why: 'url-bad' }
    let u
    try {
      u = new URL(s)
    } catch {
      return { ok: false, why: 'url-bad' }
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, why: 'scheme' }
    if (u.username !== '' || u.password !== '') return { ok: false, why: 'userinfo' }
    const h = u.hostname.toLowerCase()
    if (h.startsWith('[')) {
      if (!h.endsWith(']')) return { ok: false, why: 'url-bad' }
      const c = addrClass(h)
      return c === 'public' ? { ok: true, literal: true, host: h, key: h } : { ok: false, why: c === 'local' ? 'local' : 'host-odd' }
    }
    const bare = h.endsWith('.') ? h.slice(0, -1) : h
    if (bare === '' || bare.length > URL_RESOLVE.hostMax || bare.startsWith('.') || bare.endsWith('.') || bare.includes('..')) return { ok: false, why: 'host-odd' }
    const labels = bare.split('.')
    if (labels.every((l) => NUMERIC_LABEL.test(l))) {
      const n = ip4Loose(bare)
      if (n === null) return { ok: false, why: 'host-odd' }
      return ip4Public(n) ? { ok: true, literal: true, host: h, key: h } : { ok: false, why: 'local' }
    }
    if (NUMERIC_LABEL.test(labels[labels.length - 1])) return { ok: false, why: 'host-odd' }
    for (const l of labels) if (l.length > 63 || !HOST_LABEL.test(l)) return { ok: false, why: 'host-odd' }
    if (labels.length < 2 || LOCAL_TLDS.has(labels[labels.length - 1])) return { ok: false, why: 'local' }
    return { ok: true, literal: false, host: h, key: h }
  } catch {
    return { ok: false, why: 'url-bad' }
  }
}

/** resolveUrlPublic 造的记录（冻结的；判定只认这里面的） */
const URL_RECS = new WeakSet()
function urlRec(host, okv, why, n) {
  const r = Object.freeze({ v: 1, host: isStr(host) ? host : null, ok: okv === true, why, n: Number.isSafeInteger(n) ? n : 0 })
  URL_RECS.add(r)
  return r
}
const isUrlRec = (r) => isObj(r) && URL_RECS.has(r)

/** 解析器给的结果 → { ok, why, n }：要非空数组、不超过 maxAddrs 个、每一个都是认得的公网地址（有一个非公网就是 dns-local） */
function addrsVerdict(list) {
  if (!Array.isArray(list)) return { ok: false, why: 'dns-odd', n: 0 }
  if (list.length === 0) return { ok: false, why: 'dns-empty', n: 0 }
  if (list.length > URL_RESOLVE.maxAddrs) return { ok: false, why: 'dns-odd', n: list.length }
  let odd = false
  for (const x of list) {
    const c = addrClass(x)
    if (c === 'local') return { ok: false, why: 'dns-local', n: list.length }
    if (c !== 'public') odd = true
  }
  return odd ? { ok: false, why: 'dns-odd', n: list.length } : { ok: true, why: 'public-dns', n: list.length }
}

/**
 * url-public 的异步那一半：网址 → Promise<记录>，永不 reject。记录 { v:1, host, ok, why, n } 冻结、只有这里造得出来，
 * 调用方把它放进 toolVerdict 的 ctx.urlCheck（一次调用一份，不跨调用复用）。
 * resolver(host) → Promise<地址数组>（字符串或 { address }）；A 和 AAAA 都要问到（node:dns 用 lookupResolver 包一下就是）。
 * opts：{ timeoutMs（缺省 URL_RESOLVE.timeoutMs，夹在 minMs..maxMs）, setTimer(fn, ms), clearTimer(h)（不给用宿主的 setTimeout / clearTimeout） }。
 * 字面 IP、不用问就知道不放的网址不调解析器。解析器抛错、reject、超时、给的不是数组、空的、有任何一个认不得或非公网的地址：ok false。
 */
export function resolveUrlPublic(url, resolver, opts) {
  try {
    const t = urlTarget(url)
    if (!t.ok) return Promise.resolve(urlRec(null, false, t.why, 0))
    if (t.literal) return Promise.resolve(urlRec(t.key, true, 'public', 1))
    if (typeof resolver !== 'function') return Promise.resolve(urlRec(t.key, false, 'dns-none', 0))
    const o = isObj(opts) ? opts : {}
    const want = numOr(o.timeoutMs)
    const ms = Math.min(URL_RESOLVE.maxMs, Math.max(URL_RESOLVE.minMs, want === null ? URL_RESOLVE.timeoutMs : want))
    const setT = typeof o.setTimer === 'function' ? o.setTimer : typeof setTimeout === 'function' ? setTimeout : null
    const clearT = typeof o.clearTimer === 'function' ? o.clearTimer : typeof clearTimeout === 'function' ? clearTimeout : null
    if (setT === null) return Promise.resolve(urlRec(t.key, false, 'dns-none', 0))
    return new Promise((done) => {
      let timer = null
      let settled = false
      const fin = (okv, why, n) => {
        if (settled) return
        settled = true
        if (timer !== null && clearT !== null) {
          try {
            clearT(timer)
          } catch {
            // 清不掉就让它到点空跑一次（settled 已经是 true）
          }
        }
        done(urlRec(t.key, okv, why, n))
      }
      try {
        timer = setT(() => fin(false, 'dns-timeout', 0), ms)
      } catch {
        fin(false, 'dns-none', 0)
        return
      }
      let p
      try {
        p = resolver(t.host)
      } catch {
        fin(false, 'dns-error', 0)
        return
      }
      Promise.resolve(p).then((list) => {
        let v
        try {
          v = addrsVerdict(list)
        } catch {
          v = { ok: false, why: 'dns-odd', n: 0 }
        }
        fin(v.ok, v.why, v.n)
      }, () => fin(false, 'dns-error', 0))
    })
  } catch {
    return Promise.resolve(urlRec(null, false, 'dns-error', 0))
  }
}

/**
 * node:dns 的 lookup 里「这个名字没有这一族的记录」的几种错（Node 把 getaddrinfo 的 EAI_NONAME / EAI_NODATA 都报成 ENOTFOUND）。
 * 另外补了 Windows 的两种：GetAddrInfoW 的 WSANO_DATA（名字在、没有这一族的记录，只认 A 的名字单问 AAAA 时）libuv 不当 EAI 错，
 * 照系统错译成 UV_ENOENT，Node 报 ENOENT（「getaddrinfo ENOENT」）；IPv6 协议栈不在时单问 AAAA 报 EAI_FAMILY（这一族连都连不上）。
 * 不补的话，Windows 上只有 A 的公网名字（很多）三问里 AAAA 那一问必错，整个按 dns-error 挡，web 开了也用不上（往严里错）。
 * 三问都没拿到照旧 reject；别的错（EAI_AGAIN、EAI_FAIL、超时……）照旧整个 reject。
 */
const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA', 'EAI_NONAME', 'EAI_NODATA', 'ENOENT', 'EAI_FAMILY', 'EAI_ADDRFAMILY'])

/**
 * 给 resolveUrlPublic 用的解析器：lookup 是 node:dns 的 promises.lookup（getaddrinfo，和 DSH 取网页的那一方是同一套，hosts 文件也算）。
 * 同时问三次：不限族、只要 IPv4（A）、只要 IPv6（AAAA），合起来给。某一族「没有这一族的记录」不算错；别的错（超时、服务器失败、EAI_AGAIN……）
 * 整个 reject（resolveUrlPublic 记成 dns-error、不放）；三次都没拿到也 reject。
 */
export function lookupResolver(lookup) {
  return (host) => {
    if (typeof lookup !== 'function' || !isStr(host) || host === '') return Promise.reject(new Error('lookupResolver: bad input'))
    const one = (o) => {
      try {
        return Promise.resolve(lookup(host, o))
      } catch (e) {
        return Promise.reject(e)
      }
    }
    return Promise.allSettled([one({ all: true }), one({ all: true, family: 4 }), one({ all: true, family: 6 })]).then((rs) => {
      const out = []
      let got = 0
      for (const r of rs) {
        if (r.status === 'fulfilled') {
          if (!Array.isArray(r.value)) throw new Error('lookupResolver: not an array')
          got += 1
          for (const x of r.value) out.push(isObj(x) ? x.address : x)
        } else {
          const code = isObj(r.reason) ? r.reason.code : undefined
          if (!(isStr(code) && NO_RECORD.has(code))) throw new Error('lookupResolver: lookup failed')
        }
      }
      if (got === 0) throw new Error('lookupResolver: no records')
      return out
    })
  }
}

/** 参数检查器（见 docs/zh/audience-gate.md「工具怎么归类」里的「按参数判」）。a：最后的参数；given：她填的原参数（learn_meme 按它判）；g：turnGate；c：ctx；cfg：开关 */
const CHECKS = Object.freeze({
  'path-allow': (a, given, g, c, cfg) => {
    const ps = FILE_KEYS.filter((k) => hasOwn(a, k)).map((k) => a[k])
    if (ps.length === 0) return no('no-path')
    const roots = rootsOf(cfg.allowPaths, c)
    if (roots.length === 0) return no('no-allow-paths')
    for (const p of ps) {
      const abs = normPath(p, c, { tilde: true })
      if (abs === null) return no('path-odd')
      if (!roots.some((r) => inside(abs, r, c))) return no('path-outside')
    }
    return ok('path-allowed')
  },
  // grep：起点（path，缺省是会话目录）在 allowPaths 里；pattern 是正文，不看
  'search-allow': (a, given, g, c, cfg) => {
    const roots = rootsOf(cfg.allowPaths, c)
    if (roots.length === 0) return no('no-allow-paths')
    const p = a.path === undefined || a.path === null ? '.' : a.path
    if (!isStr(p)) return no('path-odd')
    if (TILDE.test(p)) return no('tilde')
    const abs = normPath(p, c, { tilde: false })
    if (abs === null) return no('path-odd')
    if (!roots.some((r) => inside(abs, r, c))) return no('path-outside')
    return ok('path-allowed')
  },
  // glob：同上，另外 pattern 像路径（绝对的、~ 开头、带 ..）时，通配符前那段也要在 allowPaths 里
  'glob-allow': (a, given, g, c, cfg) => {
    const r0 = CHECKS['search-allow'](a, given, g, c, cfg)
    if (!r0.ok) return r0
    const pt = a.pattern
    if (pt !== undefined && pt !== null && !isStr(pt)) return no('pattern-odd')
    if (isStr(pt) && (DRIVE_ABS.test(pt) || ODD_PREFIX.test(pt) || TILDE.test(pt) || /^[\\/]/.test(pt) || DRIVE_REL.test(pt) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(pt))) {
      const roots = rootsOf(cfg.allowPaths, c)
      const start = normPath(a.path === undefined || a.path === null ? '.' : a.path, c, { tilde: false })
      const head = pt.split(/[*?[{]/)[0]
      const pa = head === '' || start === null ? null : normPath(head, c, { tilde: false, base: start })
      if (pa === null || !roots.some((r) => inside(pa, r, c))) return no('pattern-outside')
    }
    return ok('path-allowed')
  },
  'media-read': (a, given, g, c) => {
    const ps = ['file_path', 'path'].filter((k) => hasOwn(a, k)).map((k) => a[k])
    if (ps.length === 0) return no('media:no-path')
    for (const p of ps) {
      const why = mediaWhy(p, g, c, ['mediaDir', 'doubaoDir'])
      if (why !== null) return no('media:' + why)
    }
    return ok('media:this-chat')
  },
  'media-send': (a, given, g, c) => {
    if (/^tg-sticker-[a-f0-9]{16}$/.test(a.file_path) && /^(?:telegram:|(?:qq:)?(?:private|group):)/.test(a.chat)) return ok('media:sticker')
    // 正好是这一轮 send_meme 给出的某个 absPath、又不在两个媒体目录里（那两个目录照「本聊天的图」认）：放，不看 single
    if (memeHit(a.file_path, g, c)) return ok('media:meme-this-turn')
    const why = mediaWhy(a.file_path, g, c, ['mediaDir', 'doubaoDir'])
    return why === null ? ok('media:this-chat') : no('media:' + why)
  },
  // QQ 操作里带着本机文件的（传群文件、图片消息）：和 qqbot_send_file 同一把尺子，这个聊天自己的图、这一轮的表情包才放。不带文件的照放
  'qq-files': (a, given, g, c) => {
    const files = qqLocalFiles(a)
    if (files === null) return no('args-bad')
    for (const f of files) {
      if (memeHit(f, g, c)) continue
      const why = mediaWhy(f, g, c, ['mediaDir', 'doubaoDir'])
      if (why !== null) return no('file:' + why)
    }
    return ok(files.length === 0 ? 'no-files' : 'files-this-chat')
  },
  'doubao-refs': (a, given, g, c) => {
    const refs = a.ref_images
    if (refs === undefined || refs === null || (Array.isArray(refs) && refs.length === 0)) return ok('no-refs')
    if (!Array.isArray(refs)) return no('refs-bad')
    for (const r of refs) {
      const why = mediaWhy(r, g, c, ['mediaDir', 'doubaoDir'])
      if (why !== null) return no('ref:' + why)
    }
    return ok('refs-this-chat')
  },
  'meme-learn': (a, given, g, c) => {
    const src = given === undefined ? a : argsOf(given)
    if (src === null) return no('args-bad')
    const u = src.imageUrl
    if (u === undefined || u === null) return no('empty')
    if (!isStr(u)) return no('not-string')
    const s = u.trim()
    if (s === '') return no('empty')
    if (/^https?:/i.test(s)) return no('url')
    if (!isStr(g.single)) return no('no-single')
    const inner = s.replace(/^\[(?:图片|表情包):/, '').replace(/\]$/, '')
    if (/[\\/]/.test(inner)) {
      if (!isAbsFor(inner, c)) return no('not-abs')
      const abs = normPath(inner, c, { tilde: false })
      if (abs === null) return no('odd')
      const roots = rootsOf([isObj(c) ? c.mediaDir : undefined], c)
      if (!roots.some((r) => inside(abs, r, c))) return no('outside-dirs')
    }
    const name = baseName(inner).toLowerCase()
    if (name === '') return no('empty')
    const set = isObj(c) && c.media instanceof Map ? c.media.get(g.single) : undefined
    return set instanceof Set && set.has(name) ? ok('this-chat') : no('other-chat')
  },
  'note-add': (a) => {
    if (noteAddOnly(a)) return ok('add')
    const act = a.action
    if (act === undefined || act === null || (isStr(act) && (act.trim() === '' || act.trim() === 'add'))) return no('closing')
    return no(isStr(act) && NOTE_ACTIONS.has(act.trim()) ? 'action:' + act.trim() : 'action:other')
  },
  'qq-history': (a, given, g) => {
    const chat = a.chat
    if (chat === undefined || chat === null || (isStr(chat) && chat.trim() === '')) return no('list')
    if (!isStr(chat)) return no('chat-bad')
    const s = chat.trim()
    if (!/^qq:(group|private):\d{5,12}$/.test(s)) return no('chat-form')
    if (!isStr(g.single)) return no('no-single')
    return s === g.single ? ok('this-chat') : no('other-chat')
  },
  'group-switch': (a, given, g) => {
    const chat = a.chat
    if (chat === undefined || chat === null || (isStr(chat) && chat.trim() === '')) return no('list')
    if (!isStr(chat)) return no('chat-bad')
    const s = chat.trim()
    if (!/^qq:group:\d{1,20}$/.test(s)) return no('chat-form')
    if (!isStr(g.single)) return no('no-single')
    return s === g.single ? ok('this-group') : no('other-chat')
  },
  'mc-only': (a, given, g) => (g.onlyMc === true ? ok('mc-round') : no('not-mc-round')),
  // 1.4.4：vrc。free / stop / leave 哪一轮都放（交还和停下不拦）；join / do / look 只在 onlyVrc 的轮放。
  // action 要是字符串、正好是这六个词之一（桥按原样比，不去空白、不改大小写）。别的键桥不看，这里也不看：
  // 多写一个键就挡住交还，违反「交还和停下不拦」。
  'vrc-args': (a, given, g) => {
    const act = a.action
    if (act === undefined || act === null) return no('action:none')
    if (!isStr(act)) return no('action:type')
    if (VRC_RELEASE.has(act)) return ok('vrc-release')
    if (VRC_BORROW.has(act)) return g.onlyVrc === true ? ok('vrc-round') : no('not-vrc-round')
    return no('action:other')
  },
  'live-only': (a, given, g) => (g.onlyLive === true ? ok('live-round') : no('not-live-round')),
  'acp-uncompressed': (a) => {
    const KEYS = ['scope', 'view', 'sort', 'limit', 'tool']
    for (const k of Object.keys(a)) if (!KEYS.includes(k)) return no('keys')
    if (!hasOwn(a, 'scope')) return no('scope:none')
    if (typeof a.scope !== 'string') return no('scope:type')
    if (a.scope !== 'uncompressed') return no(a.scope === 'compressed' ? 'scope:compressed' : 'scope:other')
    for (const k of ['view', 'sort', 'tool']) if (hasOwn(a, k) && typeof a[k] !== 'string') return no('types')
    if (hasOwn(a, 'limit') && !(typeof a.limit === 'number' && Number.isFinite(a.limit))) return no('types')
    return ok('scope:uncompressed')
  },
  // 1.4.0：字面先判（urlTarget），再问调用方的 isLocalUrl；写的是公网 IP 直接放；写的是名字要 ctx.urlCheck 里有 resolveUrlPublic 给这一次造的、
  // 主机对得上的记录，记录说全是公网才放。没有记录（或不是这个主机的）回 unresolved，并带上 resolveUrl 让调用方解析完再判一次
  'url-public': (a, given, g, c) => {
    const t = urlTarget(a.url)
    if (!t.ok) return no(t.why)
    if (isObj(c) && typeof c.isLocalUrl === 'function') {
      try {
        if (c.isLocalUrl(a.url)) return no('local')
      } catch {
        return no('local')
      }
    }
    if (t.literal) return ok('public')
    const rec = isObj(c) ? c.urlCheck : undefined
    if (!isUrlRec(rec) || rec.host !== t.key) return { ok: false, why: 'unresolved', resolveUrl: a.url }
    if (rec.ok === true) return ok('public-dns')
    return no(isStr(rec.why) && rec.why.startsWith('dns-') && URL_RESOLVE.whys.includes(rec.why) ? rec.why : 'dns-bad')
  },
})

/**
 * her_note 这次是不是「记一张」（白名单）：action 缺省、空串、去掉首尾空白后正好是 add，
 * 而且参数不是「划掉」的形状（status 去空白后是 done，或者给了 id 而 text 是空的）。
 * 放行的一定满足：dsh-fish 0.9.9 和 1.0.2 的 noteAction 都回 add（测试核）。
 */
export function noteAddOnly(args) {
  try {
    const a = argsOf(args)
    if (a === null) return false
    const act = a.action
    if (!(act === undefined || act === null || (isStr(act) && (act.trim() === '' || act.trim() === 'add')))) return false
    if (String(a.status ?? '').trim() === 'done') return false
    if (String(a.id ?? '').trim() !== '' && String(a.text ?? '').trim() === '') return false
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- 一次调用的判定（见 docs/zh/audience-gate.md「判定次序」）

const V = (verdict, rule, extra) => ({
  verdict, rule, needArgs: false, hard: false, miss: false, failClosed: false, step: null, row: null, origin: null, ...(extra ?? {}),
})
const DEFAULT_CFG_LISTS = Object.freeze({ allowTools: Object.freeze([]), blockTools: Object.freeze([]), allowPaths: Object.freeze([]) })

function visibleOf(name, c) {
  try {
    const hidden = c.hidden
    if (hidden instanceof Set && hidden.has(name)) return false
    if (Array.isArray(hidden) && hidden.includes(name)) return false
    if (typeof c.visible === 'function') return c.visible(name) === true
    return true
  } catch {
    return true // 问不出来按看得到（按表判，偏严）
  }
}

/**
 * 一次工具调用 → { verdict:'allow'|'deny'|'pass', rule, needArgs, hard, miss, failClosed, step, row, origin }。
 * exec：{ name, arguments }（arguments 是最后的参数：插件在 next() 之后、桥在 guard 里看到的）；
 * gate：turnGate 的结果（两边合起来的那一份）；given：她填的原参数（learn_meme 按它判；没有给 undefined）。
 * ctx：{ config, heard, visible(name), hidden, media, path:{resolve,sep}, home, fishHome, mediaDir, doubaoDir, memeDirs（1.3.0 起；图库根的数组）, isLocalUrl,
 *        urlCheck（1.4.0 起；resolveUrlPublic 给这一次调用的记录） }。
 * 按参数判的那几行 needArgs 是 true：调用方先记下原参数、等里面的监听者跑完，再拿最后的参数调一次。
 * 1.4.0：url-public 缺解析记录时判定是 deny、rule 以 :unresolved 结尾，并多一个键 resolveUrl（要解析的网址）。调用方要放这一次，就
 * 等 resolveUrlPublic(resolveUrl, 解析器) 给出记录、放进 ctx.urlCheck、再调一次 toolVerdict；不解析就按这次的 deny 算（往严里错）。
 * 这里不管档位、watch、自动退回：那些在 finalVerdict。
 */
export function toolVerdict(exec, gate, ctx, given) {
  try {
    const name = isObj(exec) && isStr(exec.name) ? exec.name : ''
    const g = isGate(gate) ? gate : LOST_GATE
    const c = isObj(ctx) ? ctx : {}
    const cfg = isObj(c.config) ? { ...DEFAULT_CFG_LISTS, ...c.config } : DEFAULT_CFG_LISTS
    const allowTools = Array.isArray(cfg.allowTools) ? cfg.allowTools : []
    const blockTools = Array.isArray(cfg.blockTools) ? cfg.blockTools : []
    const allowPaths = Array.isArray(cfg.allowPaths) ? cfg.allowPaths : []
    // 0. heard 真写过：her_recall 在默认策略下是 gate 或 watch 的那几轮一律挡，不看档位、allowTools、classes、自动退回
    if (c.heard === true && name === 'her_recall' && g.kinds.some((k) => { const nk = normKind(k); return (hasOwn(POLICY_DEFAULT, nk) ? POLICY_DEFAULT[nk] : 'gate') !== 'open' })) {
      return V('deny', 'her_recall:heard', { hard: true, step: 0, row: 'her_recall', origin: 'dsh-fish' })
    }
    // 1. 只有主人和她的轮：不看工具和参数
    if (g.cls === 'open') return V('pass', 'open', { step: 1 })
    // 2. 她看不到的名字：照旧由宿主报 unknown tool、由桥的 HIDDEN 那几道门回原话
    if (!visibleOf(name, c)) return V('pass', 'invisible', { step: 2 })
    const hit = rowOf(name)
    const row = hit.row
    const base = { step: 3, row: row === null ? null : row.id, origin: row === null ? null : row.origin, miss: row === null || hit.prefix }
    // 3. 用户手加的（第 0 步在它们前面）
    if (blockTools.includes(name)) return V('deny', 'blockTools', base)
    if (allowTools.includes(name)) {
      if (row !== null && isStr(row.open)) {
        const a = argsOf(isObj(exec) ? exec.arguments : undefined)
        if (a === null) return V('deny', `${row.id}:allowTools:args-bad`, { ...base, needArgs: true })
        const r = CHECKS[row.open](a, given, g, c, { allowTools, blockTools, allowPaths })
        return V(r.ok ? 'allow' : 'deny', `${row.id}:allowTools:${r.why}`, { ...base, needArgs: true, ...(isStr(r.resolveUrl) ? { resolveUrl: r.resolveUrl } : {}) })
      }
      return V('allow', 'allowTools', base)
    }
    // 4. 查表
    const b4 = { ...base, step: 4 }
    if (row === null) return V('deny', 'table-miss', b4)
    if (row.v === 'allow') return V('allow', `${row.id}:allow`, b4)
    if (row.v === 'deny') return V('deny', `${row.id}:${hit.prefix ? 'prefix' : 'deny'}`, b4)
    const check = CHECKS[row.check]
    if (typeof check !== 'function') return V('deny', `${row.id}:no-check`, { ...b4, needArgs: true })
    const a = argsOf(isObj(exec) ? exec.arguments : undefined)
    if (a === null) return V('deny', `${row.id}:args-bad`, { ...b4, needArgs: true })
    const r = check(a, given, g, c, { allowTools, blockTools, allowPaths })
    return V(r.ok ? 'allow' : 'deny', `${row.id}:${r.why}`, { ...b4, needArgs: true, ...(isStr(r.resolveUrl) ? { resolveUrl: r.resolveUrl } : {}) })
  } catch {
    return V('deny', 'internal-error', { failClosed: true })
  }
}

/**
 * 档位、watch、自动退回 → 这次调用最后怎么办：'pass'|'allow'|'deny'|'would-deny'|'off'（见 docs/zh/audience-gate.md「三档开关」「主人那一轮被误挡」）。
 * opts：{ mode:'off'|'audit'|'enforce'（认不得按 enforce）, downgrade: null|'uncertain-only'|'all' }。
 * 第 0 步（hard）永远是 deny。
 */
export function finalVerdict(v, gate, opts) {
  try {
    const g = isGate(gate) ? gate : LOST_GATE
    const o = isObj(opts) ? opts : {}
    const mode = MODES.includes(o.mode) ? o.mode : 'enforce'
    if (!isObj(v)) return mode === 'off' ? 'off' : 'deny'
    if (v.hard === true) return 'deny'
    if (mode === 'off') return 'off'
    if (v.verdict === 'pass') return 'pass'
    if (v.verdict === 'allow') return 'allow'
    if (g.cls === 'watch') return 'would-deny'
    if (mode === 'audit') return 'would-deny'
    if (o.downgrade === 'all') return 'would-deny'
    if (o.downgrade === 'uncertain-only' && g.gatedBy.length === 0) return 'would-deny'
    return 'deny'
  } catch {
    return 'deny'
  }
}

/**
 * 一次真挡（action 是 'deny'）归哪一类计数（见 docs/zh/audience-gate.md「主人那一轮被误挡」）：
 * 'ownerMisblock'（这一轮有主人这一侧的话、两边并集里没有已知该挡的 kind，只因为认不清 / 表丢了 / 两边不一致 / 出错而挡）、
 * 'ownerPresentBlocked'（主人也在、按设计挡）、'uncertainBlocked'（没有主人的话、只因为认不清而挡）、null（别的真挡）。
 * gate 要传两边合起来的那一份。
 */
export function blockClassOf(action, v, gate) {
  try {
    if (action !== 'deny') return null
    const g = isGate(gate) ? gate : LOST_GATE
    const op = ownerPresentIn(g)
    if (isObj(v) && v.hard === true) return op ? 'ownerPresentBlocked' : null
    if (g.gatedBy.length > 0) return op ? 'ownerPresentBlocked' : null
    return op ? 'ownerMisblock' : 'uncertainBlocked'
  } catch {
    return null
  }
}

/**
 * heard 是不是真写过 / 正在真写（见 docs/zh/audience-gate.md「heard 真写过以后」）。
 * input：{ sticky: gate.json 的 heardSticky, gateState: bridge/gate-state.json 的内容 | null（不存在）| 'bad'（读不出）,
 *          published: 桥发布的 heard（{ present, mode, written }）| null }。
 */
export function heardHard(input) {
  try {
    const x = isObj(input) ? input : {}
    if (x.sticky === true) return true
    if (x.gateState === 'bad') return true
    if (isObj(x.gateState) && x.gateState.heardWritten === true) return true
    if (isObj(x.published) && x.published.present === true && x.published.mode === 'write') return true
    return false
  } catch {
    return true
  }
}

// ---------------------------------------------------------------- gate.json（见 docs/zh/audience-gate.md「三档开关」）

const NAME_RE = /^[A-Za-z0-9_.:-]{1,128}$/
/**
 * 读 gate.json 的结果 → 生效的开关。raw：文件内容（字符串）、已经解开的对象、null/undefined（文件不存在）、别的（读不出来）。
 * opts：{ why: 根判定的词（'live' 时读不出按 enforce，别的按 off）, rootMissing: 线上根的目录不在 }。
 * → { schema, mode, source:'gate.json'|'default-live'|'bad'|'no-root'|'not-live', classes, allowTools, blockTools, allowPaths,
 *     autoAudit, rearm(毫秒|null), heardSticky, bad(坏了几处), by, at }
 */
export function gateConfig(raw, opts) {
  const o = isObj(opts) ? opts : {}
  const live = o.why === 'live'
  const base = (mode, source, bad, sticky) => ({
    schema: 1, mode, source, classes: { ...POLICY_DEFAULT }, allowTools: [], blockTools: [], allowPaths: [],
    autoAudit: 'uncertain-only', rearm: null, heardSticky: sticky, bad, by: null, at: null,
  })
  try {
    if (live && o.rootMissing === true) return base('enforce', 'no-root', 0, false)
    if (raw === undefined || raw === null) return live ? base('enforce', 'default-live', 0, false) : base('off', 'not-live', 0, false)
    let obj = raw
    if (isStr(raw)) {
      try {
        obj = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
      } catch {
        obj = undefined
      }
    }
    if (!isObj(obj) || obj.schema !== 1 || !MODES.includes(obj.mode)) return live ? base('enforce', 'bad', 1, true) : base('off', 'bad', 1, true)
    const out = base(obj.mode, 'gate.json', 0, false)
    if (hasOwn(obj, 'classes')) {
      if (!isObj(obj.classes)) out.bad += 1
      else {
        for (const k of Object.keys(obj.classes)) {
          const nk = normKind(k)
          if (!hasOwn(POLICY_DEFAULT, nk)) { out.bad += 1; continue }
          if (!hasOwn(CLASS_RANK, obj.classes[k])) { out.bad += 1; continue }
          if (k === 'owner' || !hasOwn(obj.classes, 'owner')) out.classes[nk] = obj.classes[k]
        }
      }
    }
    for (const key of ['allowTools', 'blockTools']) {
      if (!hasOwn(obj, key)) continue
      const v = obj[key]
      if (!Array.isArray(v)) { out.bad += 1; continue }
      for (const n of v) {
        if (isStr(n) && NAME_RE.test(n)) { if (!out[key].includes(n)) out[key].push(n) } else out.bad += 1
      }
    }
    if (hasOwn(obj, 'allowPaths')) {
      const v = obj.allowPaths
      if (!Array.isArray(v)) out.bad += 1
      else for (const p of v) {
        if (isStr(p) && p.length <= LIMITS.pathMax && (DRIVE_ABS.test(p) || p.startsWith('/')) && !ODD_PREFIX.test(p)) { if (!out.allowPaths.includes(p)) out.allowPaths.push(p) } else out.bad += 1
      }
    }
    if (hasOwn(obj, 'autoAudit')) {
      if (AUTO_AUDIT.includes(obj.autoAudit)) out.autoAudit = obj.autoAudit
      else out.bad += 1
    }
    if (hasOwn(obj, 'rearm') && obj.rearm !== null) {
      const t = isStr(obj.rearm) ? Date.parse(obj.rearm) : NaN
      if (Number.isFinite(t)) out.rearm = t
      else out.bad += 1
    }
    if (hasOwn(obj, 'heardSticky')) {
      if (obj.heardSticky === true || obj.heardSticky === false) out.heardSticky = obj.heardSticky
      else { out.heardSticky = true; out.bad += 1 }
    }
    if (isStr(obj.by)) out.by = obj.by.slice(0, 40)
    if (isStr(obj.at)) out.at = obj.at.slice(0, 40)
    return out
  } catch {
    return live ? base('enforce', 'bad', 1, true) : base('off', 'bad', 1, true)
  }
}

// ---------------------------------------------------------------- 自检（启动时走一遍，不经宿主的管线）

/** → 'ok' | 'fail'：一轮合成的群消息 + 一次 her_recall 必须 deny；一轮合成的主人私聊 + 一次 her_recall 必须 pass；另核网址、vrc、直播弹幕那几样 */
export function selfTest() {
  try {
    const ctx = { ownerChat: 'qq:private:10002' }
    let s = newState()
    s = turnReduce(s, 'self-test-g', { type: 'turn/start', seq: 1, data: { turn: 1 } }, ctx)
    s = turnReduce(s, 'self-test-g', { type: 'user/message', seq: 2, data: { id: 'st-1', content: [{ type: 'text', text: '（自检 · qq:group:10001）\n自检' }], source: { kind: 'user', rpcId: 'sys-im-qq-1-1-m' } } }, ctx)
    s = turnReduce(s, 'self-test-c', { type: 'turn/start', seq: 1, data: { turn: 1 } }, ctx)
    s = turnReduce(s, 'self-test-c', { type: 'user/message', seq: 2, data: { id: 'st-2', content: [{ type: 'text', text: '（自检 · qq:private:10002）\n自检' }], source: { kind: 'user', rpcId: 'sys-im-qq-1-2-a' } } }, ctx)
    const call = { name: 'her_recall', arguments: {} }
    const gg = turnGate(turnOf(s, 'self-test-g'), POLICY_DEFAULT)
    const gc = turnGate(turnOf(s, 'self-test-c'), POLICY_DEFAULT)
    const vg = toolVerdict(call, gg, { visible: () => true }, undefined)
    const vc = toolVerdict(call, gc, { visible: () => true }, undefined)
    const fine = gg.cls === 'gate' && vg.verdict === 'deny' && finalVerdict(vg, gg, { mode: 'enforce' }) === 'deny' &&
      gc.cls === 'open' && vc.verdict === 'pass' && finalVerdict(vc, gc, { mode: 'enforce' }) === 'pass' &&
      turnGate(null).cls === 'gate' && GATE_TEXT.startsWith('这一下在这一轮不开') && !GATE_TEXT.includes(String.fromCharCode(0x4ed6))
    // 1.4.0：url-public（web_fetch 放进 allowTools 的群轮）：回环 IP 挡；域名缺记录挡并要求取回地址；记录含内网地址挡；全公网放；别的主机的记录不算
    const wcfg = { allowTools: ['web_fetch'], blockTools: [], allowPaths: [] }
    const wv = (url, urlCheck) => toolVerdict({ name: 'web_fetch', arguments: { url } }, gg, { visible: () => true, config: wcfg, urlCheck }, undefined)
    const rebindHost = 'rebind.example.org'
    const rebindUrl = 'http://' + rebindHost + '/'
    const w1 = wv('http://0x7f.1/')
    const w2 = wv(rebindUrl)
    const w3 = wv(rebindUrl, urlRec(rebindHost, false, 'dns-local', 1))
    const w4 = wv('http://example.com/', urlRec('example.com', true, 'public-dns', 2))
    const w5 = wv(rebindUrl, urlRec('example.com', true, 'public-dns', 2))
    const w6 = wv(rebindUrl, { v: 1, host: rebindHost, ok: true, why: 'public-dns', n: 1 })
    const web = w1.verdict === 'deny' && w1.resolveUrl === undefined && w2.verdict === 'deny' && w2.resolveUrl === rebindUrl &&
      w3.verdict === 'deny' && w4.verdict === 'allow' && w5.verdict === 'deny' && w6.verdict === 'deny' &&
      addrClass('::ffff:127.0.0.1') === 'local' && addrClass(['10', '1', '2', '3'].join('.')) === 'local' && addrClass('2606:4700::1111') === 'public'
    // 1.4.4：vrc 交还不拦（群轮也放），借号的几样群轮挡
    const vv = (action) => toolVerdict({ name: 'vrc', arguments: { action } }, gg, { visible: () => true }, undefined).verdict
    const vrcFine = vv('free') === 'allow' && vv('stop') === 'allow' && vv('leave') === 'allow' && vv('join') === 'deny' && vv('do') === 'deny'
    // 1.5.0：弹幕那一轮能出声、看不了直播间；同一轮混进群消息，出声和翻那个群的记录都挡
    let l = turnReduce(newState(), 'self-test-l', { type: 'turn/start', seq: 1, data: { turn: 1 } }, ctx)
    l = turnReduce(l, 'self-test-l', { type: 'user/message', seq: 2, data: { id: 'st-3', content: [{ type: 'text', text: '（直播 · live:danmaku）\n自检' }], source: { kind: 'user', rpcId: 'sys-im-live-1-1-m' } } }, ctx)
    const lv = (name, args) => toolVerdict({ name, arguments: args }, turnGate(turnOf(l, 'self-test-l'), POLICY_DEFAULT), { visible: () => true }, undefined).verdict
    const alone = lv('live_say', { text: '自检' }) === 'allow' && lv('live_peek', {}) === 'deny' && lv('her_recall', {}) === 'deny'
    l = turnReduce(l, 'self-test-l', { type: 'user/message', seq: 3, data: { id: 'st-4', content: [{ type: 'text', text: '（自检 · qq:group:10001）\n自检' }], source: { kind: 'user', rpcId: 'sys-im-qq-1-3-m' } } }, ctx)
    const liveFine = alone && lv('live_say', { text: '自检' }) === 'deny' && lv('qq_history', { chat: 'qq:group:10001' }) === 'deny'
    return fine && web && vrcFine && liveFine ? 'ok' : 'fail'
  } catch {
    return 'fail'
  }
}
