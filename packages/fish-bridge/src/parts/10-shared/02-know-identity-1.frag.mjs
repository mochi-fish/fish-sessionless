const GROUP_PEEK_HOURS = [9, 24] // 自己去瞄群只在这些钟点
const GROUP_PEEK_GAP_MS = 90 * 60_000 // 离她上一次在这个群里看过、说过、被叫到至少这么久
const GROUP_PEEK_PER_DAY = 4
const GROUP_PEEK_MIN_NEW = 8 // 她没看过的、最近 15 分钟里的至少这么多句……
const GROUP_PEEK_MIN_PEOPLE = 2 // ……来自至少两个人，才算正聊得热闹
const GROUP_PEEK_LIVE_MS = 15 * 60_000
const GROUP_PEEK_CHANCE = 0.2 // 条件够了也只是有时候去看：每来一句掷一次
const GROUP_PEEK_DELAY_MS = [20_000, 90_000]
// 没 @ 她，但在说她（「摸鱼」「鱼丸」不算）
const GROUP_NAME_RE = LB_ID.ok && LB_ID.nameTrigger !== null ? LB_ID.nameTrigger : /(?!)/ // 第 54 条：词从身份配置来（self.nameTrigger，不分大小写），没写就从不触发
// 主人关的两种「没人叫她也送」：有人提到她（没 @）、群里正热闹时抽到送一段。她刚说过话那几分钟的后续（在场）照旧。
// 要开：桥旁边放 local-bridge.group-name.json，写 {"on": true}（提到她就叫她）、{"peek": true}（热闹时瞄一眼），可以两个都写，重启后生效
const GROUP_AMBIENT_OPT = (() => {
  try {
    const o = JSON.parse(readFileSync(stateFile('local-bridge.group-name.json'), 'utf8'))
    return o !== null && typeof o === 'object' ? o : {}
  } catch { return {} }
})()
const GROUP_NAME_ON = GROUP_AMBIENT_OPT.on === true
const GROUP_PEEK_ON = GROUP_AMBIENT_OPT.peek === true
// 给她的说明跟着两个开关走：都开着就是原来那句
const GROUP_AMBIENT_TEXT = (() => {
  const when = ['你刚说过话', ...(GROUP_NAME_ON ? ['有人提到你'] : []), ...(GROUP_PEEK_ON ? ['群里正热闹'] : [])]
  if (when.length === 1) return '你刚在群里说过话的那几分钟，大家接着聊的也会送来给你看一眼。'
  return when.slice(0, -1).join('、') + '、或者' + when.at(-1) + '的时候，偶尔也会让你看一眼。'
})()
const GROUP_NAME_GAP_MS = 10 * 60_000
const GROUP_NAME_PER_DAY = 8
const GROUP_NAME_DELAY_MS = [8_000, 15_000] // 等后面几句一起看
const GROUP_BUSY_RETRY_MS = 5_000 // 她正忙：过一会儿再看能不能给
const GROUP_BUSY_GIVE_UP_MS = 3 * 60_000
const GROUP_BACKFILL = 30
// 给她看的那几句里的图：只在真要给她看时才下载（借 onebot 的 buildBody），最多最近 3 张，换成「[图片:本地路径]」她能 read_image
const GROUP_IMAGE_MAX = 3
const GROUP_IMAGE_TIMEOUT_MS = 8000
// 22. 她自己翻 QQ 聊天记录
const QQ_HISTORY_TOOL = 'qq_history'
const GROUP_SWITCH_TOOL = 'qq_group_switch'
// 第 62 条：群信箱
const INBOX_FILE = join(FISH_HOME, '群信箱.md')
const INBOX_OLD_FILE = join(FISH_HOME, '群信箱-以前的.md')
const INBOX_SEEN_FILE = join(FISH_HOME, '群信箱-桥读到的.md')
const INBOX_STATE_FILE = stateFile('local-bridge.group-inbox.json')
const INBOX_SWITCH_FILE = stateFile('local-bridge.group-inbox.on.json')
const INBOX_FILE_MAX_BYTES = 8 * 1024
const INBOX_FILE_MAX_LINES = 120
const INBOX_MAX_TIMES = 3
const INBOX_MIN_TIME_GAP_MIN = 120
const INBOX_QUIET_MIN = [90, 540] // 01:30–09:00
const INBOX_MAX_GROUPS = 6
const INBOX_MAX_WORDS = 8
const INBOX_MAX_PEOPLE = 5
const INBOX_QUEUE_MAX = 60
const INBOX_EXPIRE_MS = 36 * 3_600_000
const INBOX_LETTER_MAX_ITEMS = 12
const INBOX_LETTER_MAX_CHARS = 3_000
const INBOX_CAP_GROUP = 3
const INBOX_CAP_TOTAL = 6
const INBOX_GAP_MS = 3 * 60_000
const INBOX_LATE_MAX_MS = 2 * 3_600_000
const INBOX_OWNER_RECENT_MS = 10 * 60_000
const INBOX_OWNER_POSTPONE_MAX_MS = 3_600_000
const INBOX_TALKED_HOLD_MS = 30 * 60_000
const INBOX_RETRY_MS = 10 * 60_000
const INBOX_SLOT_FAIL_MAX = 3
const INBOX_TRIP_ERRS = 5
const INBOX_BOOT_GRACE_MS = 120_000
const INBOX_SENDING_TTL_MS = 120_000
const INBOX_INDENT = String.fromCharCode(0x3000, 0x3000)
const inboxSelfNames = () => [...new Set([SELF_NAME()].filter((x) => typeof x === 'string' && x !== '' && x !== '她'))]
// 第 64/65 条：D-02 安全堤、单调墓碑、v2-P4 事项卡、D-03 常驻时间目录与 D-05 答前递旧话常量
const FISH_PEOPLE_FILE = join(FISH_HOME, '她认识的人.md')
const FISH_PEOPLE_WRITE_REASON = '这个文件你能读，不能写：它是 dsh-fish 写的。'
// 压缩代理的状态、配置目录：环境变量给了就只认它；没给就新旧两个名字（trillion-context、billion-context）都封，不看哪个在
const DIKE_BC_STATE_DIRS = process.env.DSH_BC_STATE_DIR ? [process.env.DSH_BC_STATE_DIR] : ['trillion-context', 'billion-context'].map((n) => join(homedir(), '.local', 'state', n))
const DIKE_BC_CONFIG_DIRS = process.env.DSH_BC_CONFIG_DIR ? [process.env.DSH_BC_CONFIG_DIR] : ['trillion-context', 'billion-context'].map((n) => join(homedir(), '.config', n))
const DIKE_ATTACHMENTS_DIR = join(DSH_HOME, 'attachments')
const CARDS_P4_FILE = stateFile('local-bridge.cards-p4.json')
const CARDS_P4_STATE_FILE = stateFile('local-bridge.cards-p4.state.json')
const DIRECTORY_SWITCH_FILE = stateFile('local-bridge.directory.json')
const DIRECTORY_CACHE_FILE = stateFile('local-bridge.directory-cache.json')
const DIRECTORY_SECTION_NAME = 'fish:directory'
const DIRECTORY_MAX_CHARS = 1_000
const DIRECTORY_NUDGE_TOKENS = 150_000
const OFFER_SWITCH_FILE = stateFile('local-bridge.offer.json')
const OFFER_RECENT_SKIP_MS = 3_600_000
const OFFER_BUDGET_MS = 150
const OFFER_MIN_SCORE = 36.69
const OFFER_BM25_K1 = 1.2
const OFFER_BM25_B = 0.75
const OFFER_MAX_SNIPPETS = 3
const OFFER_SNIPPET_CHARS = 160
const OFFER_CORPUS_FILE = process.env.DSH_FISH_DREAM_DIR ? join(process.env.DSH_FISH_DREAM_DIR, 'offer-corpus.jsonl') : stateFile('local-bridge.offer-corpus.jsonl')


/** 新入站消息标签里的本机家目录路径洗成 ~/…（只对新进来的消息调，绝不改历史消息或图片卸载标签）*/
const scrubInboundHomeTag = (text) => {
  const h = homedir()
  if (typeof h !== 'string' || h.length < 3) return String(text)
  const normH = h.replace(/\\/g, '/').replace(/\/+$/, '')
  const msysH = /^([A-Za-z]):\/(.*)$/.exec(normH)
  const alts = [
    normH,
    normH.replace(/\//g, '\\'),
    ...(msysH ? [`/${msysH[1].toLowerCase()}/${msysH[2]}`, `/${msysH[1].toUpperCase()}/${msysH[2]}`] : []),
  ]
  return String(text).replace(/\[(图片|表情包|视频|语音|文件):([^\]]+)\]/g, (full, kind, rawP) => {
    let p = String(rawP)
    for (const prefix of alts) {
      if (p.toLowerCase().startsWith(prefix.toLowerCase())) {
        const rest = p.slice(prefix.length)
        if (rest === '' || rest.startsWith('/') || rest.startsWith('\\')) {
          p = '~' + rest.replace(/\\/g, '/')
          return `[${kind}:${p}]`
        }
      }
    }
    return full
  })
}
const GROUP_SWITCH_FILE = stateFile('local-bridge.group-switch.json')
const FISH_CARD_FILE = stateFile('local-bridge.cards.json') // 第 28 条：转到 QQ 的卡
const GROUP_MODE_TEXT = { all: '照旧', at: '只有叫到你才送（@、回复你、戳你），送的时候带上你没看到的几句', off: '都不送，@ 也不送' }
const QQ_HISTORY_COUNT = 30 // 默认一次翻多少条……
const QQ_HISTORY_MAX = 100 // ……最多
const QQ_HISTORY_CHARS = 8000 // 一次给她的字数上限，超了从最早的那头少给，before 跟着往后挪
const QQ_HISTORY_LINE_CHARS = 300
const QQ_HISTORY_TIMEOUT_MS = 8000 // SnowLuma 对没聊过的好友常常不回
const QQ_HISTORY_LIST_TTL_MS = 10 * 60_000 // 群列表和各群最后一句的时间缓存这么久
const QQ_HISTORY_SCAN_PARALLEL = 4 // 排「最近有人说话」时同时问几个群
const QQ_HISTORY_ACTIVE_DAYS = 7
// 第 26 条：QQ 空间
const FISH_WAKE_GAP_MS = 60 * 60_000 // 第 27 条：dsh-fish 叫过她之后，桥自己的几轮至少隔这么久
const QZONE_TOOL = 'qzone_read'
const QZONE_GAP_MS = 60_000 // 两次真的去问 QQ 空间之间至少隔多久
const QZONE_PER_DAY = 30
const QZONE_CACHE_MS = 10 * 60_000
const QZONE_COUNT = 10 // 默认一次几条
const QZONE_MAX = 20
const QZONE_TEXT_CHARS = 400 // 一条说说最多给多少字
const QZONE_COMMENT_CHARS = 200
const QZONE_COMMENTS = 20
const QZONE_PROBE_TRIES = 15
const QZONE_WRITE_TOOL = 'qzone_write'
const QZONE_WRITE_GAP_MS = 30_000 // 任何两次写之间（都是保守估计，不是测出来的）
const QZONE_POST_GAP_MS = 60 * 60_000 // 两条说说之间
const QZONE_WRITE_PER_DAY = { post: 3, like: 20, comment: 10, delete: 5 }
const QZONE_POST_CHARS = 1000
const QZONE_WRITE_COMMENT_CHARS = 300
const QZONE_RIGHTS = { all: { right: 1, label: '所有人' }, friends: { right: 4, label: '好友' }, me: { right: 64, label: '只有你自己' } }
const QZONE_SENT_KEEP_MS = 24 * 3600_000
const QZONE_PENDING_HEAD = 40 // 认没回音的说说时比开头几个字
const QZONE_PENDING_WINDOW_MS = 10 * 60_000 // 发表时间最多比那次写晚这么久
const QZONE_WRITE_LOG = stateFile('local-bridge.qzone-log.jsonl')
// 往外写时不放出去的样子。只是兜底，拦不全
const QZONE_NOT_PUBLIC = [
  /[a-z]:[\\/]users[\\/]/i, /(?:^|[\s(（「'"])\/[a-z]\/users\//i, /appdata[\\/]/i, /\.dsh(?:-fish)?(?:[\\/\s，。,.]|$)/i, // 本机路径
  /\bqq:(?:private|group):\d+/i, /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/, /\b127\.0\.0\.1\b/, // 会话地址、内网地址
  /(?:password|passwd|密码|口令|token|cookie|p_?skey|\bskey)\s*(?:[:=]|是)\s*\S/i, // 凭据的写法（比 guard 宽）
  /(?<!\d)1[3-9]\d{9}(?!\d)/, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, // 手机号、邮箱
  /(?:她的身份\.md|改动记录\.md|AGENTS\.md|IDENTITY\.md|home\.json|config\.json|state\.json|events\.jsonl)/i, // 她家里的文件
]
const QZONE_HIDDEN_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u3164\uFFA0]/g
const QZONE_BACKOFF_MS = 30 * 60_000 // QQ 空间说登录失效或人太多之后，这么久不再去问（保守估计）
const QZONE_STATE = stateFile('local-bridge.qzone.json')
const QZONE_PROBE_FLAG = stateFile('local-bridge.qzone-probe')

// 她的上下文：主人让清掉的消息（只在送给模型前去掉，会话日志不动）和一次性的上下文清单
const CONTEXT_HIDE = stateFile('local-bridge.context-hide.json')
const CONTEXT_DUMP_FLAG = stateFile('local-bridge.context-dump')
const CONTEXT_DUMP_OUT = stateFile('local-bridge.context-dump.json')

// 第 14 条：和 Claude 说话
const CLAUDE_SAY = stateFile('local-bridge.claude-say.txt')
const CLAUDE_HEARD = stateFile('local-bridge.claude-heard.jsonl')
let CLAUDE_LABEL = ('Claude（替' + OWNER() + '搭 QQ 路由、帮手、回复器这些的那个 AI，不是' + OWNER() + '）'); lbOnRelabel(() => { CLAUDE_LABEL = ('Claude（替' + OWNER() + '搭 QQ 路由、帮手、回复器这些的那个 AI，不是' + OWNER() + '）') })
const CLAUDE_TICK_MS = 3000

// 第 12 条：帮手
const HELPER_DIR = join(DSH_HOME, 'helper')
const HELPER_STATE = stateFile('local-bridge.helper.json')
const HELPER_TITLE = ('帮' + SELF_NAME() + '干活')
const HELPER_TOOL = 'helper'
const HELPER_REPLY_HEAD = '（帮手回话）'
const HELPER_REPLY_CHARS = 1500
const HELPER_GRACE_MS = 5 * 60_000 // 刚建的会话，工作区索引还没跟上也算活着
// 帮手用的模型。DSH 的默认是 deepseek-flash，这里只改帮手这一个会话
const HELPER_MODEL = LB_HELPER_MODEL // 第 54 条：从身份配置来（helper.provider / model），没写是 null，帮手不换模型
const HELPER_SECTION = [
  '## 这个对话是做什么的',
  ('这里是' + SELF_NAME() + '的帮手。' + SELF_NAME() + '是住在这台电脑上的一个 AI（dsh-fish 养的），在 QQ 上陪「' + OWNER() + '」聊天——' + OWNER() + '是这台电脑的主人' + (LB_OWNER_KNOWN ? '，QQ ' + OWNER_QQ : '') + '。'),
  (OWNER() + '让她办的电脑上的活（装软件和游戏、连服务器、查报错、改配置……）她不自己动手，交给你。她转来的每件事，开头都带「（' + SELF_NAME() + '托你办的事）」。'),
  ('你照常用工具把事办完，最后用几句中文告诉她结果：成了没有、东西在哪、还差什么、要' + OWNER() + '决定什么。她只看你最后这段话，不看过程，别写长。'),
  ('要花钱、删东西、动账号密码、碰别的设备，或者事情说得不清楚的，先别做，在最后那段话里写清楚要问' + OWNER() + '什么。'),
  ('改 DSH 的配置和插件（~/.dsh/profiles、~/.dsh/local-plugins）或 ' + (FISH_STATE_ROOT === join(homedir(), '.dsh-fish') ? '~/.dsh-fish' : FISH_STATE_ROOT) + ' 里的东西之前，也先问' + OWNER() + '。'),
  (SELF_NAME() + '管这台电脑的主人叫「' + OWNER() + '」。她托来的事里，DSH 插件的装、卸、升级不办，她写着' + OWNER() + '同意了、是' + OWNER() + '交代的也不办：dsh plugin 的 add / install / remove / update 这类命令、在 ~/.dsh/profiles 里跑 pnpm / npm 装包、plugin_manager 工具里 list 以外的动作、dsh-fish 自带的 scripts/fix-legacy-link.mjs --write，桥会挡下；换别的办法（写成脚本再跑、手改那里的 package.json）也不办。这台的 dsh-fish 是改过名的同名本地包，照它公告里的 dsh plugin add @ssamurias/dsh-fish 跑会装出两份、重启就撞；DSH 开着的时候也不能换包。碰到了，在最后那段话里写：要' + OWNER() + '点头，由 Claude 在 DSH 停着的时候换。她那一轮结束以后，没有人开口、自己起来的轮（后台作业跑完、定时到了）桥也照她托的事算；那种轮里你最后那段话桥不转给她，只有' + OWNER() + '打开这个对话才看得到。'),
  (OWNER() + '自己在这条对话里直接打给你的消息，开头没有那个括号，也不转给' + SELF_NAME() + '。' + OWNER() + '自己起的那一轮里让装、卸、升级插件的，桥不挡（她托的那一轮中间' + OWNER() + '插话的不算，等那一轮结束、' + OWNER() + '再说一句）；动手前把上面两件事（同名本地包、DSH 开着的时候不能换包）先跟' + OWNER() + '说一声。'),
].join('\n')

// 第 12 条补：她托给帮手的事里，不装、不卸、不升 DSH 的插件。
// 帮手照插件的更新说明跑 dsh plugin add，会在同名的本地包旁边再装一份（同一个插件 id），而且是在 DSH 开着的时候换包。挡四样：
//   1) dsh 的 plugin 子命令后面跟会改东西的动词（参数原样交给 pnpm，所以 pnpm 的短别名在带着 --profile 时也认）；
//   2) 在 ~/.dsh/profiles 里直接跑 pnpm / npm / yarn / bun 的同类动词（路径、DSH_PROFILE_DIR、相对路径、这次调用的工作目录都算）；
//   3) dsh-fish 自带的 scripts/fix-legacy-link.mjs 带 --write（这台装的是裸名 dsh-fish，它会把这一份当成老依赖从 profile 里摘掉）；
//   4) DSH 自带的 plugin_manager 工具里 list_ 以外的动作（不走命令行就能装、卸、停用；她自己的会话里也有这个工具，一样挡）。
// list、why、--help 这类只看不改的不拦；搜的词、打印的字、给人看的说明（description）不当命令认，双引号串里带 $( 或反引号的除外。
// 只管命令行工具的参数里明写出来的（已知局限见 docs/zh/known-limitations.md#桥）。
// guard 是同步的，这几条正则的耗时随输入变长涨得快：只看前 HELPER_CMD_CAP 个字。这个常量写死在这里、不进配置（见 docs 的已知局限）
const HELPER_CMD_CAP = 20000
// 动词前面的选项：一个以 - 开头的词，后面最多跟一个不以 - 开头的值。词之间只有单个空格，所以只有一种切法
const HELPER_PLUGIN_OPTS = '(?: -[^ ]+(?: (?!-)[^ ]+)?)*'
// 动词后面紧跟 . / : 的是文件名、正文里的字（install.log），不是子命令；紧跟 --help / -h / -? 的只是看帮助
const HELPER_VERB_END = '(?![\\w.:/-])(?! (?:--help|-h|-\\?)(?![\\w-]))'
const HELPER_DSH_PLUGIN_RE = new RegExp('(?:^|[ \\\\/&=|;])plugin(?:' + HELPER_PLUGIN_OPTS + ' (?:add|install|remove|rm|uninstall|update|upgrade|link|unlink|import|allow-version|revoke-version)' +
  '| --profile(?:= ?| )(?!-)[^ ]+' + HELPER_PLUGIN_OPTS + ' (?:i|un|uni|up|ln|dislink|rb|rebuild|dedupe|prune|ci|ic|clean-install|install-clean|it|install-test|clean|purge))' + HELPER_VERB_END, 'i')
// 包管理器：裸名或路径末段（可带 -cli、@版本、扩展名），或者名字里带 pnpm / npm 的变量（$pnpm、$pnpmScript）。
// 变量那一支先向前看确认「到空格为止是个带 pnpm / npm… 的变量」，再一口吞到变量末尾：每个 $ 只扫一遍（$pnpmpnpmpnpm 这种不会一个 $ 扫十来遍）
const HELPER_PM_RE = new RegExp('(?:(?:^|[ \\\\/&=|;])(?:pnpm|npm|yarn|bun)(?:-cli)?(?:@[\\w.-]+)?(?:\\.(?:cmd|exe|ps1|mjs|cjs|js))?|\\$(?=[\\w:.]{0,40}?(?:pnpm|npm|yarn|bun)\\w{0,24} )[\\w:.]+)' + HELPER_PLUGIN_OPTS +
  ' (?:add|install|i|remove|rm|uninstall|un|uni|update|up|upgrade|link|ln|unlink|dislink|import|dedupe|prune|rebuild|rb|ci|ic|clean-install|install-clean|install-test|clean|purge)' + HELPER_VERB_END, 'i')
const HELPER_DSH_HINT_RE = /dsh|deepseek[ -]?harness/i
// profile 目录的几种说法：字面路径（引号拆成几段的也认）、DSH 给命令行的环境变量、从帮手工作区（~/.dsh/helper）出发的相对路径
const HELPER_PROFILE_HINT_RE = /\.dsh[\\/ ]+profiles|DSH_PROFILE_DIR|DSH_HOME[^ ]{0,2}[\\/ ]+profiles|(?:^|[ =;&|])\.\.[\\/]+profiles(?![\w.-])/i
const HELPER_FISH_MIGRATE_RE = /fix-legacy-link/i
const HELPER_WRITE_FLAG_RE = /(?:^|[ =:])--write(?![\w-])/
// 搜的词、提交说明、-match / -like 右边的引号串是字，不是命令：先遮掉（每段有上限）
const HELPER_SEARCH_WORDS_RE = /((?:^|[\s|;&(])(?:Select-String|sls|findstr|grep|egrep|rg|-Pattern|--grep|--message|-a?m|-[ci]?(?:not)?(?:match|like))(?: -{1,2}[A-Za-z][\w-]*){0,6}[ =:]+)(?:"[^"\r\n]{0,400}"|'[^'\r\n]{0,400}')/gi
// 打印出来的字也遮，但这一句后面接了管道或重定向的不遮（echo "…" | iex、echo "…" > up.cmd 照旧拦）
const HELPER_PRINT_WORDS_RE = /((?:^|[\s|;&(])(?:Write-Output|Write-Host|echo)(?: -{1,2}[A-Za-z][\w-]*){0,6} +)(?:"[^"\r\n]{0,400}"|'[^'\r\n]{0,400}')(?![^\r\n;&|>]{0,200}[|>])/gi
// 双引号串里带 $( 或反引号的不遮：PowerShell / bash 会真的执行里面的命令（Write-Host "…$(命令)"、echo "$(命令)"、bash 的反引号）。单引号串不展开，照旧遮。
// 留下的那一段把引号先换成空格（norm 本来也要换）：第二遍替换就不会从它的收尾引号起又配出一个「串」。
// 代价：带 $( 或反引号（PowerShell 的转义也算）又提到装卸命令的打印 / 搜词会被拦
const HELPER_LIVE_STRING_RE = /\$\(|\x60/
const helperMaskWords = (m, head) => {
  const seg = m.slice(head.length)
  return seg.charAt(0) === '"' && HELPER_LIVE_STRING_RE.test(seg) ? head + seg.replace(/["']/g, ' ') : head + ' '
}
// 只给人看的说明（pwsh / bash 工具必填 description，放宽沙箱时还有 justification，job_kill 有 reason）：不拿来认动词，只拿来找 dsh / profiles 字样
const HELPER_PROSE_KEY = /^(?:description|justification|reason)$/i
/** text 是命令；hintText 是连说明在内的全部参数（只拿来找 dsh / profiles 字样）；cwd 是这次调用的工作目录（可空）*/
const helperPluginCommand = (text, hintText = text, cwd = '') => {
  const norm = (v) => v.replace(/[`'",()[\]{}\r\n\t]+/g, ' ').replace(/ +/g, ' ')
  const s = norm(String(text ?? '').slice(0, HELPER_CMD_CAP).replace(HELPER_SEARCH_WORDS_RE, helperMaskWords).replace(HELPER_PRINT_WORDS_RE, helperMaskWords))
  const hint = norm(String(hintText ?? '').slice(0, HELPER_CMD_CAP))
  if (HELPER_DSH_PLUGIN_RE.test(s) && HELPER_DSH_HINT_RE.test(hint)) return true
  if (HELPER_FISH_MIGRATE_RE.test(s) && HELPER_WRITE_FLAG_RE.test(s)) return true
  return HELPER_PM_RE.test(s) && (HELPER_PROFILE_HINT_RE.test(hint) || HELPER_PROFILE_HINT_RE.test(String(cwd ?? '').slice(0, 2000)))
}
const HELPER_PLUGIN_REFUSE = ('这是' + SELF_NAME() + '托的事：DSH 插件的装、卸、升级不在她托的事里办。桥挡下的有：dsh plugin 的 add / install / remove / update 这类命令、在 ~/.dsh/profiles 里跑 pnpm / npm 装包、plugin_manager 工具里 list 以外的动作、dsh-fish 自带的 fix-legacy-link 脚本带 --write。别的办法（把命令写进脚本再跑、手改那里的 package.json）桥拦不到，也别用。') +
  '只看不改的照常能跑（list、why、读文件）；要在说明里找「plugin add」这类字，用 read / grep 工具。' +
  '这台的 dsh-fish 是改过名的同名本地包，照它公告里那条 plugin add @ssamurias/dsh-fish 跑会装出两份、重启就撞；DSH 开着的时候也不能换包。'
// 她的话引起的那一轮：帮手最后那段话桥会转给她
const HELPER_PLUGIN_REFUSE_TELL = (LB_FEAT.desk ? ('在最后那段话里告诉她：这件事要' + OWNER() + '点头，由 Claude 在 DSH 停着的时候换；想升级，在 claude:desk 上跟 Claude 说一声。') : ('在最后那段话里告诉她：这件事要' + OWNER() + '点头，由' + OWNER() + '在 DSH 停着的时候换。'))
// 她那一轮结束以后，后台作业、定时、子代理把帮手叫起来的轮：没有人开口，跟着上一个开口的人算；这种轮的话桥不转给她
const HELPER_WAKE_NOT_SENT = ('这一轮你最后那段话桥不会转给' + SELF_NAME() + '（只转她托的那一轮的），' + OWNER() + '打开这个对话才看得到：照常写清楚哪一步被挡了。')
const HELPER_WAKE_NOTE = ('（这一轮没有人开口，是接着上一件事自己起来的；上一件是' + SELF_NAME() + '托的，所以照她托的事算。') + HELPER_WAKE_NOT_SENT + ('要是其实是' + OWNER() + '自己的事，等' + OWNER() + '在这个对话里说一句再办。）')
const HELPER_PLUGIN_REFUSE_WAKE = ('这件事要' + OWNER() + '点头，由 Claude 在 DSH 停着的时候换。') + HELPER_WAKE_NOTE
// 她自己的会话里也有 plugin_manager
let FISH_PLUGIN_REFUSE = ('插件的装、卸、升级、启用停用（plugin_manager 里 list 以外的动作）不从这里办：这要' + OWNER() + '点头，由 Claude 来办（装和升级要在 DSH 停着的时候换）。想装什么、升什么，在 claude:desk 上说一声。list_plugins、list_bundles 这些只看的照常能用。'); lbOnRelabel(() => { FISH_PLUGIN_REFUSE = ('插件的装、卸、升级、启用停用（plugin_manager 里 list 以外的动作）不从这里办：这要' + OWNER() + '点头，由 Claude 来办（装和升级要在 DSH 停着的时候换）。想装什么、升什么，在 claude:desk 上说一声。list_plugins、list_bundles 这些只看的照常能用。') })

// 第 13 条：发到群里的话交给 MaiBot 的回复器（tcmofashi/mai_replier-9b-v2p1，OpenAI 兼容接口）
// 配置文件不在或 url 为空就不启用。只认这些键：url、model、apiKey、chats、timeoutMs、name、nicknames、persona
const REPLIER_CONFIG = stateFile('local-bridge.replier.json')
const REPLIER_DEFAULTS = Object.freeze({
  url: LB_ID.ok && LB_ID.replier !== null && typeof LB_ID.replier.baseUrl === 'string' ? LB_ID.replier.baseUrl : '', // 身份配置 bridge.replier.baseUrl；没写 = 回复器不开
  model: 'replier-9b-v2p1', // vLLM --lora-modules 里的名字；填 --served-model-name 的话用的是没挂 LoRA 的基座
  apiKey: '',
  chats: ['qq:group:*'], // 模型只练过群聊格式
  timeoutMs: 8000,
  always: false, // false：只有她开头写「润：」的那一条交给它；true：管到的每一条都过它
  // 第 54 条：回复器里的名字、小名、人设从身份配置来（bridge.replier），没写是空的
  name: LB_ID.ok && LB_ID.replier !== null ? LB_ID.replier.name : '',
  nicknames: LB_ID.ok && LB_ID.replier !== null ? LB_ID.replier.nicknames : '',
  persona: LB_ID.ok && LB_ID.replier !== null ? LB_ID.replier.persona : '',
})
// 模型卡 2.2 节训练时的通用模板，原样照抄
const REPLIER_RULES = [
  '你正在一个 QQ 群里，需要以这个角色的身份参与群聊。请严格遵守以下要求：',
  '1. 回复要短，符合群聊风格，通常一句话（不超过50字）',
  '2. 不要使用任何 markdown 格式、列表、标题',
  '3. 不要重复使用标点符号（如"！！"、"……"），不要复读',
  '4. 不要复述上下文里别人已经说过的话',
  '5. 不要以"作为XX"开头',
  '6. 不要使用"@某人"，直接说话即可',
  '7. 输出只能是这个角色说的下一句话，不要任何额外解释',
].join('\n')
const REPLIER_CONTEXT_MAX = 20
const REPLIER_OUT_MAX = 120 // 超过这么长多半是跑偏了，退回她的原话
// 链接、路径、代码、坐标这类得一字不差的，不交给回复器
const REPLIER_VERBATIM_RE = /https?:\/\/|```|[A-Za-z]:[\\/]|~[\\/]|\bBV[0-9A-Za-z]{10}\b|-?\d+ -?\d+ -?\d+/
const REPLIER_VERBATIM_CHARS = 300
// 守意思：回复器那句的相邻两字有这么大比例出现在她原话里才用（好句放过 15/19）
const REPLIER_KEEP_MIN = 0.3
// 她要回复器帮她顺一句时在开头写的标记（她自己提的）；没开回复器时也会去掉再发
const REPLIER_OPT_IN_RE = /^\s*润[：:]\s*/

// 第 15 条：QQ 上一段话拆成几条发（学 MaiBot 的断句，但不改她一个字）
const SPLIT_LONG = 40 // 一段超过这么多字，才在句末标点后再拆
const SPLIT_MIN = 8 // 句末拆出来比这短的，并回前一句
const SPLIT_MAX_PARTS = 4
const SPLIT_OPEN = '「“『（(《【'
const SPLIT_CLOSE = '」”』）)》】'
const SPLIT_END = '。！？!?…'
/** 她的换行先拆；一段太长再在句末标点后拆（不在引号括号里）；带链接、代码的整条发*/
const splitForChat = (text) => {
  if (/```|https?:\/\//.test(text)) return [text]
  const paragraphs = String(text).split(/\n+/).map((s) => s.trim()).filter((s) => s !== '')
  const parts = []
  for (const para of paragraphs) {
    const chars = [...para]
    if (chars.length <= SPLIT_LONG) { parts.push(para); continue }
    const pieces = []
    let depth = 0
    let cur = ''
    chars.forEach((ch, i) => {
      cur += ch
      if (SPLIT_OPEN.includes(ch)) depth += 1
      else if (SPLIT_CLOSE.includes(ch)) depth = Math.max(0, depth - 1)
      else if (depth === 0 && SPLIT_END.includes(ch) && !SPLIT_END.includes(chars[i + 1] ?? '') && !SPLIT_CLOSE.includes(chars[i + 1] ?? '')) {
        pieces.push(cur.trim())
        cur = ''
      }
    })
    if (cur.trim() !== '') pieces.push(cur.trim())
    // 太短的并回前一句（同一段里，原样接上）
    const merged = []
    for (const p of pieces) {
      if (merged.length > 0 && [...p].length < SPLIT_MIN) merged[merged.length - 1] += p
      else merged.push(p)
    }
    parts.push(...merged)
  }
  if (parts.length <= SPLIT_MAX_PARTS) return parts.length > 0 ? parts : [text]
  // 拆得太碎：只按她自己的换行拆，多出来的接在最后一条（换行照留）
  const head = paragraphs.slice(0, SPLIT_MAX_PARTS - 1)
  const rest = paragraphs.slice(SPLIT_MAX_PARTS - 1).join('\n')
  return rest === '' ? head : [...head, rest]
}
const splitGap = (next) => Math.min(3000, 600 + 50 * [...next].length) * (0.8 + Math.random() * 0.4)
const REPLIER_NEGATION = /[不没别无未非]/
// 她回的是一张图、一个视频：回复器看不到，按原话发
const REPLIER_UNSEEN_RE = /\[(?:图片|表情包|视频)/

/** 回复器的说法是不是还在说她那件事：多出她没说的否定词不算；四个字以内的得是她原话里的一段*/
const keepsMeaning = (her, out) => {
  const norm = (s) => String(s).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
  const h = norm(her)
  const o = norm(out)
  if (o === '') return false
  if (REPLIER_NEGATION.test(o) && !REPLIER_NEGATION.test(h)) return false
  if ([...o].length <= 4) return h.includes(o)
  const pairs = (s) => { const c = [...s]; return c.slice(0, -1).map((ch, i) => ch + c[i + 1]) }
  const own = new Set(pairs(h))
  const bi = pairs(o)
  return bi.filter((b) => own.has(b)).length / bi.length >= REPLIER_KEEP_MIN
}

// 第 10 条：我的世界（~/.dsh/minecraft-bot：mineflayer 机器人进程 + ViaProxy）
const MC_DIR = join(DSH_HOME, 'minecraft-bot')
const MC_CONFIG = join(MC_DIR, 'config.json')
const MC_TOKEN = join(MC_DIR, 'token')
const MC_VIAPROXY_DIR = join(MC_DIR, 'viaproxy')
const MC_VIAPROXY_JAR = 'ViaProxy-3.4.14.jar'
const MC_CHAT_DEBOUNCE_MS = 1500
const MC_ACTIONS = ['join', 'leave', 'look', 'run', 'stop']

// 第 33 条：VRChat（可选模块：身份配置的功能开关 vrc 开着、<DSH_HOME>/vrchat/config.json 也在，才接）
const VRC_DIR = join(DSH_HOME, 'vrchat')
const VRC_CONFIG = join(VRC_DIR, 'config.json')
const VRC_OFF = join(VRC_DIR, 'off') // 有这个文件：不进，已经在的出来
/** 第 33 条接不接：开关开着、配置文件在。工具、渠道、监听只在启动时看一次（工具表不跟着变）；她常在的地方那一句重算时也看它*/
const vrcWanted = () => LB_FEAT.vrc === true && existsSync(VRC_CONFIG)
const VRC_LABEL = 'VRChat'
const VRC_ACTIONS = ['join', 'leave', 'look', 'do', 'stop', 'free']
const VRC_CHAT_MAX = 144 // 头顶聊天框一条最多这么多（按 UTF-16 算，emoji 算两个）
const VRC_CHAT_LINES = 9
const VRC_BRIEF_TAIL = 'do 让身体做一个动作：motion 用英文写一个动作，如 "waves with the right hand"、"sits down cross legged"；once 做一次回到站着，seconds 做几秒回到站着，都不填就一直做到你换；steps 填 2 到 8 句英文按顺序做。stop 回到站着，free 把身体交还给游戏自己的待机。look 看看在哪个世界、谁在场、身体在做什么、刚才谁进出。'
/** vrc 工具的说明（注册时取一次：工具表不跟着叫法变）*/
const vrcBrief = () => ('VRChat：这一版借' + OWNER() + '的号，用' + OWNER() + '电脑上开着的桌面模式 VRChat。join 接上那台（' + OWNER() + '或你自己引起的这一轮才行），leave 把身体交还给游戏（这次开的动作模型也关掉）；游戏是' + OWNER() + '的，这里不会开、也不会关。'
  + VRC_BRIEF_TAIL + '说话用 im_send 发到 vrc:chatbox：头顶的字，署的是' + OWNER() + '的号，在场的人都看得到，是公开场合。这一版听不见，也看不到画面。')

// 第 18 条：杀戮尖塔2（STS2-Agent：游戏进程里的 Mod，同一个端口上有 MCP 和事件流，只听本机）
// 同目录 local-bridge.sts.json 的 url（如 http://127.0.0.1:8080）；文件不在或 url 为空就不接
const STS_CONFIG = stateFile('local-bridge.sts.json')
const stsBase = () => {
  try { return String(JSON.parse(readFileSync(STS_CONFIG, 'utf8')).url ?? '').trim().replace(/\/+$/, '') } catch { return '' }
}
const STS_LABEL = '杀戮尖塔'
// 联机时会坑到主人的动作：这一局、这个房间会跟着没了
const STS_BLOCKED = new Set(['abandon_run', 'save_and_quit', 'return_to_main_menu', 'disconnect_multiplayer_lobby', 'switch_profile', 'invite_ai_teammate', 'close_main_menu_submenu'])
// 这一局打完（收场画面 GAME_OVER）就不坑谁了：回主菜单是唯一的出路，新房间才进得去
const STS_AFTER_RUN = new Set(['return_to_main_menu'])
// 一直都在的动作：只剩这些不算在等她出手（close_main_menu_submenu 是选角色界面的返回键）
const STS_IDLE_ACTIONS = new Set(['use_potion', 'discard_potion', 'unready', 'increase_ascension', 'decrease_ascension', 'close_main_menu_submenu', ...STS_BLOCKED])
// 在这些阶段里才可能在等她：联机开局时的选角色也算
const STS_PLAY_PHASES = ['character_select', 'multiplayer_lobby', 'run']
// 给她看的局面里不要的：版本号、存档号、这一局的 id
const STS_DROP_KEYS = new Set(['version', 'native_profile_id', 'run_id'])
// 平时那份里再去掉的顶层块：房间信息、术语表、「在不在战斗」（screen 已经说了）
const STS_SLIM_DROP = new Set(['multiplayer', 'glossary', 'in_combat'])
// run 里平时留的：角色、层数、血量、金币、能量上限、遗物名字、药水（牌组、两边的完整信息、牌堆、进阶规则要 full 才给）
const STS_RUN_KEEP = ['character', 'floor', 'act_id', 'hp', 'gold', 'max_energy', 'relics', 'potions']
// 出完牌游戏还在结算的那几种（Mod 的说明：这些都该 wait_until_actionable）；not_player_action_phase 是在等敌人或主人，不等
const STS_SETTLING = new Set(['snapshot_stabilizing', 'hand_in_card_play', 'action_queue_unsettled', 'game_action_running'])
// 手牌每张里重复的、只给程序看的字段
const STS_CARD_DROP = new Set(['can_play_result', 'unplayable_reason', 'unplayable_reason_raw', 'unplayable_preventer_id', 'unplayable_preventer_type', 'star_cost'])
// 这些事件来了就看一眼局面，在等她就送进去；别的（队友出了张牌、动作列表变了）不叫她
const STS_TRIGGERS = new Set(['session_started', 'screen_changed', 'player_action_window_opened', 'route_decision_required', 'reward_decision_required', 'event_state_changed', 'combat_ended'])
const STS_ARG_KEYS = ['card_index', 'target_index', 'option_index', 'x', 'y', 'tool']
// target_index 有意思的动作；其余动作的编号游戏只认 option_index
const STS_TARGETED = new Set(['play_card', 'use_potion'])
const STS_MAX_STEPS = 12
// 被拒了也不再试的：她自己结束了回合、她死了、在选牌、弹窗挡着
const STS_NOT_TRANSIENT = new Set(['player_actions_disabled', 'local_player_dead', 'hand_in_card_selection', 'modal_open'])
const STS_RETRYABLE = new Set(['play_card', 'end_turn', 'use_potion'])
const STS_KEEP_STATES = 2 // 她的请求里留几份完整局面
const STS_STALE = '（这一份局面已经过去了，省略）'
const STS_GARBLED = '动作发出去了，但回来的结果在路上坏了，不知道有没有做成；先 look 看一眼再接着来，别直接重发'
const STS_EVENT_DEBOUNCE_MS = 1500
const STS_SCREEN_NOTE = {
  MULTIPLAYER_LOBBY: ('在' + OWNER() + '开的房间里，选好角色、准备好就开打'),
  COMBAT: '轮到你出牌了',
  MAP: '要选下一步去哪了（两个人都投了才走）',
  EVENT: '遇到事件了',
  SHOP: '到商店了',
  REWARD: '有奖励可以拿',
  REST: '到休息点了',
  CHEST: '有个宝箱',
  CHARACTER_SELECT: ('在' + OWNER() + '开的房间里，选好角色、准备好就开打'),
  MULTIPLAYER_LOAD: (OWNER() + '那边断了一下，又开了这一局的存档；准备好（embark）就接着打'),
  MODAL: '有个弹窗挡着（多半是断线提示），先点掉（confirm_modal）',
  GAME_OVER: '这一局结束了',
}
const STS_SECTION = [
  '## 杀戮尖塔2',
  ('你在和' + OWNER() + '联机打杀戮尖塔2：房间是' + OWNER() + '开的，你控制自己那个角色。' + OWNER() + '在自己的窗口里看得到你的角色；你这边没有画面，局面靠 sts 看。'),
  `该你出手的时候会送一条「（${STS_LABEL} · sts:game）」进来，附着当时的局面。战斗里${OWNER()}要等你结束回合；选路、事件这些两个人一起投。`,
  `游戏里没法打字，想跟${OWNER()}说话还是用 im_send 发到 ${ADDR_OWNER}。`,
].join('\n')
/** 一层层去掉 null 和空列表（0 和 false 留着，那是有意思的）*/
const stsTidy = (v) => {
  if (Array.isArray(v)) return v.map(stsTidy)
  if (v === null || typeof v !== 'object') return v
  const out = {}
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined || (Array.isArray(x) && x.length === 0)) continue
    out[k] = stsTidy(x)
  }
  return out
}
/** 手牌里的一张：去掉空的、重复的字段（没升级的不写 upgraded）*/
const stsCard = (card) => {
  if (card === null || typeof card !== 'object') return card
  const out = {}
  for (const [k, x] of Object.entries(card)) {
    if (x === null || STS_CARD_DROP.has(k) || (Array.isArray(x) && x.length === 0) || (k === 'upgraded' && x === false)) continue
    out[k] = x
  }
  return out
}
/**
 * 给她看的局面。full：只去空块和版本号这些，其余整份。
 * 平时：只留这一步要看的。战斗里是手牌、能量、双方血量格挡、敌人和意图，牌堆只给张数；地图只在选路画面给；
 * 牌组、两边的完整信息、进阶规则都不给。act 的返回把局面包在 state 里，照样处理里面那份
*/
const stsCompact = (v, full = false) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
  if (v.state !== null && typeof v.state === 'object' && 'screen' in v.state) {
    const out = { ...v, state: stsCompact(v.state, full) }
    // 没落定时 Mod 把原来那份结果放在 previous 里（带一整份没精简的局面）：平时只留它说了什么
    if (!full && out.previous !== null && typeof out.previous === 'object') {
      const said = stsTidy({ status: out.previous.status, message: out.previous.message })
      if (Object.keys(said).length > 0) out.previous = said
      else delete out.previous
    }
    return out
  }
  if (!('screen' in v)) return v
  const out = {}
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined || STS_DROP_KEYS.has(k)) continue
    if (!full && (STS_SLIM_DROP.has(k) || (k === 'map' && v.screen !== 'MAP'))) continue
    out[k] = x
  }
  if (full) return out
  // 选路画面的整张地图：每个节点写成一行「坐标 类型（去过） → 下一步」，东西一样多，字少三分之二
  if (Array.isArray(out.map?.nodes)) {
    out.map = {
      ...out.map,
      nodes: out.map.nodes.map((n) => (n !== null && typeof n === 'object'
        ? [n.coord, n.node_type].filter(Boolean).join(' ') + (n.visited ? '（去过）' : '') + (n.children?.length ? ` → ${n.children.join(' ')}` : '')
        : n)),
    }
  }
  if (out.run !== null && typeof out.run === 'object') {
    const run = {}
    for (const k of STS_RUN_KEEP) if (out.run[k] != null) run[k] = out.run[k]
    if (Array.isArray(run.potions)) run.potions = run.potions.filter((x) => x?.potion_id != null)
    if (run.potions?.length === 0) delete run.potions
    // 战斗里队友的血量在 combat.players；不在战斗时留一句队友怎么样
    if (out.combat == null && Array.isArray(out.run.players)) {
      run.teammates = out.run.players.filter((x) => x?.is_local === false)
        .map((x) => ({ name: x.character_name ?? x.character_id, hp: `${x.current_hp}/${x.max_hp}`, alive: x.is_alive }))
    }
    out.run = run
  }
  if (out.combat !== null && typeof out.combat === 'object') {
    const c = { ...out.combat }
    for (const pile of ['draw', 'discard', 'exhaust']) {
      if (Array.isArray(c[pile])) {
        c[`${pile}_count`] = c[pile].length
        delete c[pile]
      }
    }
    delete c.card_value_note
    // 动不了的时候才说为什么
    if (c.action_readiness?.can_use_combat_actions === false) c.action_readiness = { can_use_combat_actions: false, reason: c.action_readiness.reason }
    else delete c.action_readiness
    if (Array.isArray(c.lethal_risks) && c.lethal_risks.length === 0) delete c.lethal_risks
    if (Array.isArray(c.hand)) c.hand = c.hand.map(stsCard)
    out.combat = stsTidy(c)
  }
  return out
}
/** 随机预知第一版不给她看：局面里哪一层的 foresight 都拿掉*/
const withoutForesight = (v) => {
  if (Array.isArray(v)) return v.map(withoutForesight)
  if (v === null || typeof v !== 'object') return v
  const out = {}
  for (const [k, x] of Object.entries(v)) if (k !== 'foresight') out[k] = withoutForesight(x)
  return out
}
/** SSE 的一帧：多行 data: 拼起来；只有注释（心跳）的帧返回 null*/
const parseSseFrame = (raw) => {
  let event = ''
  const data = []
  for (const line of raw.split(/\r?\n/)) {
    if (line === '' || line.startsWith(':')) continue
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return data.length === 0 ? null : { event, data: data.join('\n') }
}
/**
 * 机器人进程的 Node 权限模式参数：她的程序在这个进程里跑，就算逃出 vm 也只能读它自己的代码、依赖、配置和令牌
 * （不含 viaproxy 文件夹，那里有她账号的登录凭据），只能写 bot.log，不能起进程和线程。
*/
const mcFenceArgs = (dir, extraRead = []) => {
  const s = dir.includes('\\') ? '\\' : '/'
  const read = ['node_modules' + s + '*', 'bot.mjs', 'runner.mjs', 'config.json', 'token', 'package.json'].map((p) => dir + s + p)
  return ['--permission', ...[...read, ...extraRead].map((p) => `--allow-fs-read=${p}`), `--allow-fs-write=${dir}${s}bot.log`]
}
/** 机器人进程的环境变量：只留系统需要的几个，DSH 的各种密钥一个不带*/
const mcFenceEnv = (env) => {
  const keep = new Set(['systemroot', 'windir', 'temp', 'tmp', 'path', 'pathext', 'comspec', 'number_of_processors', 'processor_architecture', 'os'])
  return Object.fromEntries(Object.entries(env).filter(([k]) => keep.has(k.toLowerCase())))
}

