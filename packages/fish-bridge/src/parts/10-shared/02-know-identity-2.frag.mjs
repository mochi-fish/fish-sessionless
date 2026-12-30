const STATUS_FILE = stateFile('local-bridge.status.json')
const MAX_RECENT = 30

const samePath = (a, b) => {
  const norm = (p) => resolve(String(p)).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}
// 根的真位置两种写法都认：realpathSync（JS 版）不展开 8.3 短名（PROGRA~1 这种）、不把 subst 出来的盘换成底下那块盘；
// 要比的路径经 fishRealish 走的是 realpathSync.native，短名展开了、盘换了。只认 JS 版那一种的话，根写成短名或在 subst 盘上时，根下面的路径和根对不上
const realsOf = (root) => {
  const reals = []
  try { reals.push(realpathSync(root)) } catch { return reals }
  try { const n = realpathSync.native(root); if (n !== reals[0]) reals.push(n) } catch { /* 只有 JS 版那一种*/ }
  return reals
}
/** 在 root 里面（不含 root 自己）*/
const isInside = (file, root) => {
  const win = process.platform === 'win32'
  const f = win ? file.toLowerCase() : file
  return realsOf(root).some((real) => {
    const prefix = real.endsWith(sep) ? real : real + sep
    return f.startsWith(win ? prefix.toLowerCase() : prefix)
  })
}
const agentCwd = (agent) => agent?.session?.header?.cwd ?? agent?.header?.cwd ?? agent?.session?.cwd
// 数据目录是个链接（挪到别的盘再链回来）时，宿主记的 cwd 是真地址：正好是家的真地址也算
const isFishAgent = (agent) => {
  const cwd = agentCwd(agent)
  return typeof cwd === 'string' && cwd !== '' && (samePath(cwd, FISH_HOME) || realsOf(FISH_HOME).some((real) => samePath(cwd, real)))
}
// 工作区里的会话：cwd 就是 ~/.dsh-fish/home 或在它下面（她自己的 her 目录等）。补上分隔符再比，家的真地址自己也算在里面（和 fish-ledger 一个认法）
const inFishWorkspace = (agent) => {
  const cwd = agentCwd(agent)
  return typeof cwd === 'string' && cwd !== '' && (samePath(cwd, FISH_HOME) || isInside(resolve(cwd) + sep, FISH_HOME))
}
/** 她用这个工具碰不碰得了这个路径，碰不了就返回拒绝理由：身份副本能读不能写；~/.dsh-fish 里 home 以外的地方都不行*/
/**
 * 照 DSH 文件工具（dsh-fs-local）在 Windows 上落到盘上的规则认路径：开头的 ~ / ~/ / ~\ 换成家目录，
 * 整串按字面 resolve（.. 先化掉），再对存在的那一段取 realpath（junction、C:\Documents and Settings、末尾的点都化掉），
 * 不存在的那段原样接上。以前只比字面，~/.dsh-fish/home/她的身份.md 这种写法认不出来，写得进去。
*/
const fishExpandHome = (p) => (p === '~' || p.startsWith('~/') || (process.platform === 'win32' && p.startsWith('~\\')) ? homedir() + p.slice(1) : p)
let FISH_NET_PATH_REASON = ('\\\\ 开头的路径（网络路径、\\\\?\\、\\??\\ 这类写法）在你这儿不开：网络盘用' + OWNER() + '电脑上映射的盘符写（比如 N:\\…），本机文件用 C:\\… 这种写法。'); lbOnRelabel(() => { FISH_NET_PATH_REASON = ('\\\\ 开头的路径（网络路径、\\\\?\\、\\??\\ 这类写法）在你这儿不开：网络盘用' + OWNER() + '电脑上映射的盘符写（比如 N:\\…），本机文件用 C:\\… 这种写法。') })
// grep / glob 把 path 原样交给 rg（DSH 不替它展开 ~），rg 把 ~ 当成她 home 下一个叫「~」的目录：~\..\.. 就出了 home。
// 桥要是照家目录算就对不上，所以 grep / glob 的 path 以 ~ 开头一律不开
const FISH_TILDE_SEARCH_REASON = 'grep / glob 不认 ~ 开头的写法：写相对路径（比如 sub）或者 C:\\… 这种完整路径。'
const fishTilde = (p) => /^~(?:$|[\\/])/.test(p)
/** \\…（UNC、\\?\、\\.\）和 \??\（NT 路径，rg 照样打得开）：她用不着*/
const fishOddPrefix = (p) => /^[\\/]{2}/.test(p) || /^[\\/][?]{2}[\\/]/.test(p)
// 只在她的东西所在的盘上取 realpath：家目录所在的盘，加上桥要挡的那些目录所在的盘（dsh-fish 的根和她的 home、桥目录、状态目录、
// 会话目录、压缩代理的状态目录、身份配置里的 privateDirs；证据账的根由路径挡板另给）。别的盘（映射的网络盘、SSHFS、
// 移动盘）不去碰：掉线的远端盘在 guard 里同步 realpath 会卡住整个 DSH
const fishDriveOf = (p) => (/^([a-z]):/i.exec(p)?.[1] ?? '').toUpperCase()
const fishHomeDrive = fishDriveOf(homedir())
const fishLiteralOnly = (abs, alsoRoots = []) => {
  const d = fishDriveOf(abs)
  if (d === '' || d === fishHomeDrive) return false
  // 数据目录是个链接时，她的东西其实在它指到的那块盘上，那块盘也要取
  return ![FISH_STATE_ROOT, FISH_HOME, ...realsOf(FISH_STATE_ROOT), ...realsOf(FISH_HOME), LB_BRIDGE_DIR, LB_STATE_DIR, SESSIONS_DIR, ...DIKE_BC_STATE_DIRS, ...LB_PRIVATE_DIRS, ...alsoRoots]
    .some((r) => typeof r === 'string' && r !== '' && fishDriveOf(resolve(r)) === d)
}
// 第 43 条：去每段末尾的点和空格不再用 /(?<=[^\\/.])[. ]+(?=[\\/]|$)/g：一串空格后面跟一个字，每个起点都要扫到头，耗时是平方的
// （guard 是同步的，「*** Add File:」后面 19 万个空格能卡住整个 DSH 半分钟）。改成按段从尾巴往前扫，去掉的和原来那个正则一样：
// 这一段末尾连着的点和空格整串去掉；整段都是点和空格时，从第一个空格后面起去
const fishTrimSegEnds = (s) => s.split(/([\\/])/).map((seg, i) => {
  if (i % 2 === 1) return seg
  let t = seg.length
  while (t > 0 && (seg[t - 1] === '.' || seg[t - 1] === ' ')) t -= 1
  if (t === seg.length) return seg
  if (t > 0) return seg.slice(0, t)
  const sp = seg.indexOf(' ')
  return sp < 0 || sp === seg.length - 1 ? seg : seg.slice(0, sp + 1)
}).join('')
// Windows 上一个路径最长 32767 个字符；比这还长的不碰盘、不再化（fishOffLimits 在 4096 就拒了，这里管的是别的门顺路调到的）
const FISH_REALISH_MAX = 32767
// alsoRoots：调用方另外要挡的根（证据账的根），它们所在的盘也取 realpath
const fishRealish = (absIn, alsoRoots) => {
  if (absIn.length > FISH_REALISH_MAX) return absIn
  // Windows 的路径规则会去掉每段末尾的点和空格（rg 这类程序照这个走；node 自己写文件不去，会另建一个文件）：两种都按去掉的算，偏严
  const abs = process.platform === 'win32' ? fishTrimSegEnds(absIn) : absIn
  if (fishLiteralOnly(abs, alsoRoots)) return abs
  const missing = []
  let cur = abs
  for (let i = 0; i < 128; i += 1) {
    try { return join(realpathSync.native(cur), ...missing) } catch { /* 这一段还不存在：往上一层*/ }
    const parent = dirname(cur)
    if (parent === cur) return abs
    missing.unshift(basename(cur))
    cur = parent
  }
  return abs
}
// 第 43 条：路径参数超过这么长一律不开（Windows 上用得着的路径远短于这个；再长核起来费时，guard 是同步的）
const FISH_PATH_MAX = 4096
// abs 已经展开链接。只认状态根真正的 media 子目录，不跟随 media 本身指到的别处。
const fishMediaImage = (tool, abs) => {
  if (tool !== 'read_image') return false
  const prefix = join(fishRealish(FISH_STATE_ROOT), 'media') + sep
  return process.platform === 'win32' ? abs.toLowerCase().startsWith(prefix.toLowerCase()) : abs.startsWith(prefix)
}
const FISH_PATH_TOO_LONG = '这个路径太长（超过 4096 个字符），桥核不了，这次没开。'
const fishOffLimits = (p, cwd, tool) => {
  if (typeof p !== 'string' || p === '') return undefined
  if (p.length > FISH_PATH_MAX) return FISH_PATH_TOO_LONG
  // \\?\、\\.\、\??\、网络路径这类写法她用不着，不开
  if (fishOddPrefix(p)) return FISH_NET_PATH_REASON
  if ((tool === 'grep' || tool === 'glob') && fishTilde(p)) return FISH_TILDE_SEARCH_REASON
  // 先整串 resolve（.. 化掉，和 DSH 落盘的规则一样），再把每一段的「:流」去掉（她的身份.md::$DATA、
  // 目录::$INDEX_ALLOCATION\… 指的都是去掉流名以后的那个文件 / 目录）
  let abs0 = resolve(typeof cwd === 'string' && cwd !== '' ? cwd : FISH_HOME, fishExpandHome(p))
  if (process.platform === 'win32') abs0 = abs0.slice(0, 2) + abs0.slice(2).replace(/:[^\\/]*/g, '')
  const abs = fishRealish(abs0)
  if (samePath(abs, fishRealish(FISH_SELF_DOC))) return FISH_READ_TOOLS.has(tool) ? undefined : FISH_IDENTITY_WRITE_REASON
  if (samePath(abs, fishRealish(FISH_RULES_FILE))) return FISH_READ_TOOLS.has(tool) ? undefined : FISH_RULES_WRITE_REASON // 第 51 条
  if (samePath(abs, fishRealish(FISH_PEOPLE_FILE))) return FISH_READ_TOOLS.has(tool) ? undefined : FISH_PEOPLE_WRITE_REASON // 第 64 条
  if ([...DIKE_BC_STATE_DIRS, SESSIONS_DIR, LB_STATE_DIR, ...LB_PRIVATE_DIRS].some((d) => samePath(abs, fishRealish(resolve(d))) || isInside(abs, resolve(d)))) return FISH_FILE_REASON // 第 64 条
  const inState = samePath(abs, fishRealish(FISH_STATE_ROOT)) || isInside(abs, FISH_STATE_ROOT)
  const inHome = samePath(abs, fishRealish(FISH_HOME)) || isInside(abs, FISH_HOME)
  // 第 54 条：privacy.blockBridgeDir（身份配置读不出时也是开的）：桥所在的目录（身份配置、叫法、状态文件都在这里）她读写都不开
  if (LB_BLOCK_BRIDGE_DIR && (samePath(abs, fishRealish(LB_BRIDGE_DIR)) || isInside(abs, LB_BRIDGE_DIR))) return FISH_FILE_REASON
  if (LB_STATE_DIR !== LB_BRIDGE_DIR && (samePath(abs, fishRealish(LB_STATE_DIR)) || isInside(abs, LB_STATE_DIR))) return FISH_FILE_REASON // 状态目录（开关、状态文件）一律不开
  // 第 54 条：grep / glob 从桥目录的上层起搜会一路搜进桥目录，起点是它的上层也不开
  if (((LB_BLOCK_BRIDGE_DIR && isInside(fishRealish(LB_BRIDGE_DIR), abs)) || (LB_STATE_DIR !== LB_BRIDGE_DIR && isInside(fishRealish(LB_STATE_DIR), abs))) && (tool === 'grep' || tool === 'glob')) return '从这里搜会搜进不对你开放的目录，换个小一点的目录。'
  if (!inState || inHome || fishMediaImage(tool, abs)) return undefined
  if (FISH_READ_TOOLS.has(tool)) {
    const dir = relative(fishRealish(FISH_STATE_ROOT), abs).split(sep, 1)[0]
    const name = process.platform === 'win32' ? dir.toLowerCase() : dir
    if (name === 'diary') return '回看自己的日记，用 her_diary。'
    if (name === 'works') return '回看自己的作品，用 her_work。'
  }
  return FISH_FILE_REASON
}
// 第 41 条：DSH 的 apply_patch（dsh-tool-fs；rc.1、rc.2 的 dsh-base 里 applyPatch 默认关，防着以后开）参数只有 input（补丁正文），
// 路径写在正文的「*** Add File: / *** Update File: / *** Delete File: / *** Move to:」行里（dsh-fs-patch 的 parsePatch，相对路径从会话目录算，
// 和 write / edit 走同一个 ctx.fs.resolve）。上面按参数键认路径的那道门管不到：逐行认出来，每个路径过同一个 fishOffLimits。
// 认得比 parsePatch 宽（行首行尾空白、大小写、冒号前后的空白都放过去认；路径原样的和去掉两头空白的都查）：正文里碰巧有这种行的补丁会多拦，不会少拦
const FISH_PATCH_HEAD = /^\*\*\*[\s\p{White_Space}]*(?:add[\s\p{White_Space}]*file|update[\s\p{White_Space}]*file|delete[\s\p{White_Space}]*file|move[\s\p{White_Space}]*to)[\s\p{White_Space}]*:([\s\S]*)$/iu
// 第 42 条：去两头空白不再用 /^[…]+|[…]+$/ 那个正则：一行里一长串空白后面跟一个字，后半个分支在每个起点都要回溯，耗时是平方的（guard 是同步的，会卡住整个 DSH）。
// 改成从两头往里扫（认的字和原来一样：\s 加 \p{White_Space}，所以 U+0085 也算，单靠 trimStart / trimEnd 不认它）
const FISH_PATCH_WS = /[\s\p{White_Space}]/u
const fishPatchTrim = (line) => {
  let i = 0
  let j = line.length
  while (i < j && FISH_PATCH_WS.test(line[i])) i += 1
  while (j > i && FISH_PATCH_WS.test(line[j - 1])) j -= 1
  return line.slice(i, j)
}
// 第 42 条：补丁正文超过这么长（UTF-16 字符数）一律不开：桥是逐行核路径的，太长核不过来
const FISH_PATCH_MAX = 200_000
const FISH_PATCH_TOO_LONG = 'apply_patch 这次没开：补丁太长（超过 20 万字符），桥核不了里面的路径。分成几个小一点的补丁就能过。'
// 第 43 条：一个补丁里的头行（*** Add File: 这类）超过这么多一律不开：每个路径都要过一遍 fishOffLimits（几次 realpath），多了核不过来
const FISH_PATCH_HEADS_MAX = 300
const FISH_PATCH_TOO_MANY = 'apply_patch 这次没开：一个补丁里的文件头行超过 300 个，桥核不过来。分成几个小一点的补丁就能过。'
const fishPatchPaths = (patch) => {
  if (typeof patch !== 'string') return []
  const out = []
  let heads = 0
  for (const raw of patch.split(/\r?\n/)) {
    const m = FISH_PATCH_HEAD.exec(fishPatchTrim(raw))
    if (m === null) continue
    heads += 1
    const rest = m[1].replace(/^ /, '')
    for (const p of new Set([rest, rest.trim()])) if (p !== '') out.push(p)
  }
  out.heads = heads // 第 43 条：认出了几个头行
  return out
}
// 第 41 条：trillion-context（billion-context 的 fork）的 decompress 带 toFile 时，它的代理进程自己往那个路径写（绝对路径、..、不存在的目录都行，已有的文件直接覆盖），
// 不经过宿主的写文件工具，这道门和宿主的限制都管不到。她的工作区、帮手那边一律不开（第 1 条的 guard）；不带 toFile 照常
const DECOMPRESS_TOFILE_REASON = 'decompress 带 toFile 在这里不开：toFile 由上下文代理直接往盘上写文件，会绕过文件的门。不填 toFile 也能把原文取回来。'
const decompressToFile = (exec) => {
  let a = exec?.arguments
  if (typeof a === 'string') { try { a = JSON.parse(a) } catch { return a.includes('toFile') } }
  if (a === null || typeof a !== 'object') return false
  const t = a.toFile
  return !(t === undefined || t === null || (typeof t === 'string' && t.trim() === ''))
}
/** 她这次调用要读写的是不是身份副本或 dsh-fish 的账本；是就返回拒绝理由*/
const fishFileBlock = (exec) => {
  let args = exec?.arguments
  if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
  if (args === null || typeof args !== 'object') return undefined
  const cwd = agentCwd(exec.agent)
  if (exec.name === 'pwsh' || exec.name === 'bash') return FISH_SHELL_OFF_LIMITS.some((re) => re.test(String(args.command ?? ''))) ? FISH_FILE_REASON : undefined
  // 第 41 条：apply_patch 的路径在补丁正文里（参数 input），一个不行就整个拒
  if (exec.name === 'apply_patch') {
    // 第 42 条：太长的补丁一律不开（逐行核路径的时间跟着涨，guard 是同步的）
    if ([exec.arguments, args.input, args.patch].some((x) => typeof x === 'string' && x.length > FISH_PATCH_MAX)) return FISH_PATCH_TOO_LONG
    const raw = typeof exec.arguments === 'string' ? fishPatchPaths(exec.arguments) : []
    const lists = [fishPatchPaths(args.input), fishPatchPaths(args.patch), raw]
    // 第 43 条：头行太多一律不开（先数，不逐个核）
    if (lists.some((x) => (x.heads ?? 0) > FISH_PATCH_HEADS_MAX)) return FISH_PATCH_TOO_MANY
    for (const p of lists.flat()) {
      const reason = fishOffLimits(p, cwd, exec.name)
      if (reason !== undefined) return reason
    }
  }
  for (const key of FISH_FILE_ARG_KEYS) {
    const reason = fishOffLimits(args[key], cwd, exec.name)
    if (reason !== undefined) return reason
  }
  // glob 的 pattern 本身可能带着路径（../*.json、C:/…/.dsh-fish/**）：取通配符之前那段
  if (exec.name === 'glob' && typeof args.pattern === 'string') {
    const base = args.pattern.split(/[*?[{]/)[0]
    if (base !== '') return fishOffLimits(base, cwd, exec.name)
  }
  return undefined
}
const isOnebotAgent = (agent) => String(agent?.session?.id ?? '').startsWith('onebot-')
const isOnebotGroupAgent = (agent) => String(agent?.session?.id ?? '').startsWith('onebot-group-')

/** dsh-meme 的图库位置（与 dsh-meme/memes.js 同一套规则）：图库父目录 + 当前激活的图库*/
const memeLocations = () => {
  const home = process.env.DSH_MEME_HOME || homedir()
  let settings = {}
  try { settings = JSON.parse(readFileSync(join(home, '.dsh', 'dsh-expression.json'), 'utf8')) } catch { /* 没有设置文件就用默认*/ }
  const bundled = join(peerDir(['dsh-meme']), 'memes')
  const parents = [bundled, settings.packsDir || join(home, '.dsh', 'meme-packs')]
  const active = [settings.memeRoot, join(bundled, 'dafeiyu-001')].filter((p) => typeof p === 'string' && p !== '')
  return { parents, active, roots: [...parents, ...active] }
}

/**
 * send_meme / meme_list 给的 path 有三种：绝对路径、当前图库内的相对路径（memes/happy/x.jpg）、
 * 其他图库带包前缀的相对路径（<包 id>/memes/...）。逐个试，返回第一个存在的；最终仍要过图库白名单校验。
*/
const resolveMemePath = (raw) => {
  if (isAbsolute(raw)) return raw
  const rel = raw.replace(/^[\\/]+/, '')
  const { parents, active } = memeLocations()
  const packDirs = parents.flatMap((parent) => {
    try { return readdirSync(parent, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(parent, d.name)) } catch { return [] }
  })
  for (const base of [...active, ...packDirs, ...parents]) {
    const candidate = join(base, rel)
    if (existsSync(candidate)) return candidate
  }
  return raw
}

/** 按文件头判断图片真实格式，认不出返回 null*/
const sniffImageExt = (file) => {
  const head = Buffer.alloc(12)
  let fd
  try {
    fd = openSync(file, 'r')
    readSync(fd, head, 0, 12, 0)
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
  if (head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG') return '.png'
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return '.jpg'
  if (head.toString('latin1', 0, 4) === 'GIF8') return '.gif'
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return '.webp'
  return null
}
const READ_IMAGE_PATH_KEYS = ['file_path', 'path']

/**
 * DSH 会话日志 session.v4.jsonl.zstd 是逐段追加的多个 zstd 帧。按帧头切开逐帧解压；
 * 压缩数据里偶然出现帧头字节时那一段会解压失败，就和下一段并起来再试。
*/
const readZstdJsonl = (file) => {
  const buf = readFileSync(file)
  const starts = []
  for (let i = buf.indexOf(ZSTD_MAGIC); i >= 0; i = buf.indexOf(ZSTD_MAGIC, i + 4)) starts.push(i)
  const chunks = []
  for (let k = 0; k < starts.length;) {
    let decoded = null
    let end = k + 1
    for (; end <= starts.length && decoded === null; end++) {
      try { decoded = zlib.zstdDecompressSync(buf.subarray(starts[k], end < starts.length ? starts[end] : buf.length)) } catch { /* 并入下一段*/ }
    }
    if (decoded !== null) chunks.push(decoded.toString('utf8'))
    k = decoded === null ? k + 1 : end - 1
  }
  const events = []
  for (const line of chunks.join('').split('\n')) {
    if (line === '') continue
    try { events.push(JSON.parse(line)) } catch { /* 跳过坏行*/ }
  }
  return events
}
/** 群会话日志 → [{ time, who, text }]：onebot 投进来的群消息（可能一条里批了几句）与她的回复*/
const parseGroupMessages = (events) => {
  const out = []
  const clip = (s) => {
    const t = s.replace(/\[表情:[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
    return t.length > GROUP_DIGEST_CHARS ? t.slice(0, GROUP_DIGEST_CHARS) + '…' : t
  }
  for (const e of events) {
    const time = Number(e?.time)
    if (!Number.isFinite(time)) continue
    if (e.type === 'user/message' && e.data?.source?.kind === 'plugin:dsh-onebot') {
      const text = (e.data.content ?? []).map((b) => (typeof b?.text === 'string' ? b.text : '')).join('\n')
      const envs = [...text.matchAll(/<user_message[^>]*?nickname="([^"]*)"[^>]*>([\s\S]*?)<\/user_message>/g)].map((m) => [m[1], m[2]])
      for (const [nick, body] of envs.length > 0 ? envs : qqPlainMessages(text).map((m) => [m.nick, m.body])) {
        const said = clip(body)
        if (said !== '') out.push({ time, who: nick || '群友', text: said })
      }
    } else if (e.type === 'assistant/message') {
      const said = clip((e.data?.message?.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join(' '))
      if (said !== '') out.push({ time, who: '你', text: said })
    }
  }
  return out
}

/** bili-scroll 判重表 seen.md 的「看过的视频」：| 日期 | BV | 标题 | UP | 挑了/跳过 |，按追加顺序，最新的在最后*/
const parseScrollSeen = (text) => {
  const start = text.indexOf('## 看过的视频')
  if (start < 0) return []
  const rows = []
  for (const line of text.slice(start).split(/\r?\n/).slice(1)) {
    if (line.startsWith('## ')) break
    if (!line.startsWith('|')) continue
    // 第 40 条：模型写表时会按 Markdown 规矩把标题里的竖线写成 \|（bili-scroll #191，2.5.1 自己也这样改了）：只按没转义的竖线切，切完还原
    const cells = line.replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((s) => s.replace(/\\\|/g, '|').trim())
    if (cells.length < 5 || !/^\d{4}-\d{2}-\d{2}$/.test(cells[0]) || !/^BV[0-9A-Za-z]+$/.test(cells[1])) continue
    rows.push({ date: cells[0], bvid: cells[1], title: cells.slice(2, -2).join('|'), up: cells.at(-2), status: cells.at(-1) })
  }
  return rows
}
/** bili-scroll 日报 out/YYYY-MM-DD.md 里每条视频的「档位」，切块规则与 bili-scroll 的 reportMeta 一致*/
const parseScrollTiers = (outDir) => {
  const tiers = new Map()
  let files = []
  try { files = readdirSync(outDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort().reverse().slice(0, SCROLL_REPORT_DAYS) } catch { return tiers }
  for (const f of files) {
    let text = ''
    try { text = readFileSync(join(outDir, f), 'utf8') } catch { continue }
    for (const block of text.split(/\n(?=###\s*BV)/)) {
      const bvid = block.match(/^###\s*(BV[0-9A-Za-z]+)/)?.[1]
      const tier = block.match(/\*\*档位\*\*\s*[：:]\s*(值得看|可以看|不值当)/)?.[1]
      if (bvid && tier && !tiers.has(bvid)) tiers.set(bvid, tier)
    }
  }
  return tiers
}

/**
 * 走 Anthropic 时，把同一次回复前攒下的几条 system 消息合成一条（第 9 条）。
 * pi-ai 把对话中途的 system 消息（系统提示更新；developer 的工具增减也转成 system）压到下一条 assistant 前面一起放出去，
 * 同一个空档里有两条就成了 [system, system, assistant]，Anthropic 回 400
 * （role 'system' must precede an 'assistant' message）。系统提示和工具同时变时（重启、改插件、MCP 连上）就会这样。
 * 合法：系统提示从空档里最近那份完整的留起，连同它后面的改动，文字块原样并进该空档的工具增减消息里，保留它的 id
 * （DSH 的工具历史按 id 对账，对不上会把所有工具增减一起丢掉）；没有工具增减就合成一条系统提示。
 * 块不拼成一段：DSH 0.2.3 起每段各占一块，块之间的空行由适配器加。
 * 空档里有两条以上工具增减的不动。没有要合的就原样返回同一个数组。
*/
const messageText = (m) => (Array.isArray(m?.content) ? m.content : []).filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('')
/**
 * 这条系统提示是不是换掉了前面所有的。旧宿主没有 source.sections，每条都是整份；
 * DSH 0.2.3 起带 sections，只有 reset 的那条换整份，其余只有改动的那几段（会话开头第一份也不带 reset，它前面本来就没有别的）。
*/
const isWholePrompt = (m) => m?.source?.reset === true || !Array.isArray(m?.source?.sections)
/**
 * 几条系统提示合成一条（第一条可以是整份，后面的都是改动）。source 跟着合：后面的监听者（trillion-context）按
 * source.sections 判哪条改动已经被盖掉，少写一段，那段就可能被当成没用的折掉。段的序号按合并后的块重编；
 * 有整份就留着 reset、complete；整份是旧宿主的（没有 sections）就不写 sections，照样算整份。
*/
const joinPrompts = (live) => {
  const content = []
  const sections = []
  for (const m of live) {
    const base = content.length
    content.push(...m.content)
    for (const s of m.source?.sections ?? []) {
      sections.push({
        ...s,
        ...(Number.isInteger(s?.contentIndex) ? { contentIndex: s.contentIndex + base } : {}),
        ...(Array.isArray(s?.noticeIndex) ? { noticeIndex: s.noticeIndex.map((i) => i + base) } : {}),
      })
    }
  }
  const { sections: _sections, reset: _reset, complete: _complete, ...source } = live.at(-1).source ?? {}
  const head = live[0].source
  if (Array.isArray(head?.sections)) source.sections = sections
  if (head?.reset === true) source.reset = true
  if (head?.complete === true) source.complete = true
  return { ...live.at(-1), content, source }
}
const mergePendingSystem = (messages) => {
  let start = 0
  while (start < messages.length && messages[start]?.role === 'system') start += 1
  const out = messages.slice(0, start)
  let gap = []
  let changed = false
  const flush = () => {
    const systems = gap.filter((m) => m.role === 'system' && messageText(m) !== '')
    const devs = gap.filter((m) => m.role === 'developer')
    if (systems.length + devs.length > 1 && devs.length <= 1) {
      changed = true
      const live = systems.slice(Math.max(systems.findLastIndex(isWholePrompt), 0))
      if (devs.length > 0) out.push(live.length === 0 ? devs[0] : { ...devs[0], content: [...live.flatMap((m) => m.content), ...devs[0].content] })
      else out.push(live.length === 1 ? live[0] : joinPrompts(live))
    } else {
      out.push(...gap)
    }
    gap = []
  }
  for (const m of messages.slice(start)) {
    if (m?.role === 'system' || m?.role === 'developer') gap.push(m)
    else {
      if (m?.role === 'assistant') flush()
      out.push(m)
    }
  }
  flush()
  return changed ? out : messages
}

/** 身份段「上网」那节：bili_look 换成她这一轮真实可见的 bili_humanism_*；读不了视频就整段不写*/
const lookBrief = (visible) => {
  if (!visible.has('bili_humanism_read')) return ''
  return [
    ('想看 B 站的哪一条，用 bili_humanism_read 读它的 BV 号（或者' + OWNER() + '递过来的链接），能拿到字幕或官方 AI 文字') +
      (visible.has('bili_humanism_source') ? '；一页读不完，用 bili_humanism_source 往下翻。' : '。'),
    ...(visible.has('bili_humanism_candidates') ? ['想自己再翻几条，bili_humanism_candidates 会给你几条正在热门的。'] : []),
    '看不看、看哪条都由你，不用它们也可以。',
  ].join('\n')
}

// 第 41 条：Nowledge Mem 的两个开关在桌面 profile 的 cordis.patch.yml 里（nowledge-mem 那一段的 config）。
// 桥启动时读一次（只读）：在设置里改了，要等 DSH 重启身份段才跟着变。认不出（没有这一段、有好几段、写法不是一行 true / false）就当关：
// 那样身份段不说「会自动存」「会自动附上」（nowledge 自己在没写时按开算，这里宁可少说）。disabled: true 就是两样都关
const DESK_PATCH_YML = join(LB_PROFILE_DIR, 'cordis.patch.yml')
const memSwitchesFrom = (text) => {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const entries = []
  let cur = null
  for (const line of lines) {
    if (/^-(?:\s|$)/.test(line)) { cur = [line]; entries.push(cur) } else if (/^[^\s#]/.test(line)) cur = null
    else if (cur !== null) cur.push(line)
  }
  const ID = /^(?:- | {2})id:\s*(['"]?)nowledge-mem\1\s*(?:#.*)?$/
  const hits = entries.filter((e) => e.some((l) => ID.test(l)))
  const unknown = { recall: null, sync: null, pattern: false }
  if (hits.length !== 1) return unknown
  const e = hits[0]
  const flag = (v) => (/^(?:true|True|TRUE)$/.test(v) ? true : /^(?:false|False|FALSE)$/.test(v) ? false : null)
  let disabled = null
  const config = {}
  let inConfig = false
  for (const l of e) {
    const top = /^(?:- | {2})([A-Za-z_]+):\s*(.*?)\s*(?:#.*)?$/.exec(l)
    if (top !== null) {
      inConfig = top[1] === 'config' && top[2] === ''
      if (top[1] === 'disabled') disabled = flag(top[2])
      continue
    }
    const key = inConfig ? /^ {4}([A-Za-z_]+):\s*(.*?)\s*(?:#.*)?$/.exec(l) : null
    if (key !== null) config[key[1]] = Object.hasOwn(config, key[1]) ? undefined : key[2]
  }
  const pattern = Object.hasOwn(config, 'promptRecallPattern')
  if (disabled === true) return { recall: false, sync: false, pattern }
  // 我们自己打包的 nowledge（0.2.10-local.2 起）可以写 captureTools：她用这几样工具说出口的话也存。没写就不带这一项
  const captured = /^(['"]?)([A-Za-z0-9_, ]*)\1$/.exec(config.captureTools ?? '')?.[2].split(/[, ]+/) ?? []
  const speech = ['im_send', 'live_say', 'mc_chat'].filter((n) => captured.includes(n))
  return { recall: flag(config.recallOnPrompt ?? ''), sync: flag(config.syncOnTurnEnd ?? ''), pattern, ...(speech.length > 0 ? { speech } : {}) }
}

// 第 43 条：Mem 里存着的对话原文到哪天为止（那天起没自动存）。哪天开过自动同步、补过一次，这句就要改或去掉。
// 第 45 条：nowledge 0.2.0 起主人可以手动敲 /mem-backfill 补传会话（不会自己跑）：对她的会话用过，这句同样要改或去掉
// 身份配置 bridge.memSyncedUntil（"YYYY-MM-DD" 或 null）：Mem 里的对话存到哪天为止；没配时 Mem 段那句注记不带日期
const FISH_MEM_THREAD_UNTIL = typeof LB_ID.memSyncedUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(LB_ID.memSyncedUntil) ? LB_ID.memSyncedUntil : null
// status.identity 里带上桥用的那一天：配置写得不合格时 config 静默给 null，这里看得出来
lbIdStatus.memSyncedUntil = FISH_MEM_THREAD_UNTIL
/**
 * 身份段里几样记忆的分工、旧事去哪翻；按她这一轮真实可见的工具生成，Mem 没连上就不写。mem 是 memSwitchesFrom 读出来的两个开关。
 * 第 47 条：自动同步关着，Mem 里的对话原文停在 FISH_MEM_THREAD_UNTIL，那以后的原话在 QQ 那头（qq_history），
 * 被 trillion-context 折起来的原文在 search_context / decompress 那里（以前全桥没有一处提过这两样）。自动同步明写关着时，
 * 不再说「别人说过什么、以前发生过什么：去 Mem 里翻」，只说 Mem 里存着什么；开着、认不出照第 41、43 条的写法。
 * 指路的两行只在她这一轮看得见那几样工具时写
*/
const memorySplitParagraph = (visible, hasHumanism, mem = {}) => {
  if (![...visible].some((n) => n.startsWith(MEM_PREFIX))) return ''
  const has = (n) => visible.has(MEM_PREFIX + n)
  const lines = [
    `还有一本叫 Nowledge Mem 的记事本，也在你手边，工具名都以 ${MEM_PREFIX} 开头（下面省掉这个前缀）。它和你手上另外几样分开用：`,
    ('- 你自己经历过的、想过的，想留给' + OWNER() + '的话：还是 her_recall、growth_commit、her_leave。'),
  ]
  if (hasHumanism) lines.push('- 从 B 站视频里学到的：bili_humanism_* 那一套。')
  if (visible.has(QQ_HISTORY_TOOL)) lines.push(`- QQ 上谁说过什么（连你用 ${IM_SEND} 发出去的）：用 ${QQ_HISTORY_TOOL} 回 QQ 那头翻那个聊天。`)
  const fold = [visible.has('search_context') && 'search_context 找', visible.has('decompress') && 'decompress 展开原文'].filter(Boolean)
  if (fold.length > 0) lines.push(`- 这个对话里早先被折起来、只剩摘要的部分：${fold.join('，')}。`)
  // 第 41 条把「到 没存」删了，理由是「重启以后第一次同步会把整条会话补进去」：这只在开着自动同步时成立。
  // 第 43 条：自动同步明写关着（sync === false）时补同步不会发生，Mem 里的对话原文还是只到 （那天起没自动存），照实说回去；
  // 开着时不带括号里那半句；认不出（null）照第 41 条的写法。哪天开过自动同步、补过一次，就改掉或去掉配置里的 bridge.memSyncedUntil
  const threadNote = mem?.sync === false ? (FISH_MEM_THREAD_UNTIL !== null ? `（只到 ${FISH_MEM_THREAD_UNTIL}，那以后的聊天没有自动存进去）` : '（自动同步关着：之后的聊天没有自动存进去）') : ''
  const find = [has('memory_search') && 'memory_search 搜记下的事', has('thread_search') && `thread_search 找存进 Mem 的对话原文${threadNote}`].filter(Boolean)
  if (find.length > 0) lines.push(mem?.sync === false ? `- Mem 里存着的：${find.join('，')}。` : `- 别人说过什么、以前发生过什么：去 Mem 里翻，${find.join('，')}。`)
  // 自动存（syncOnTurnEnd）：nowledge 只存 source.kind 为 user 的消息和不带工具调用的 assistant 消息（src/transcript.js），
  // 她用 im_send 发出去的话是工具调用，不单独存；但群里叫到她时附来的「群里前面这几句」（kind user）里标「你」的那几行，跟着那条消息整条存
  const save = []
  // 第 43 条：只有附来的那几句里带着的才存（不附、不存），所以带上条件说
  // speech 是 captureTools 里认得的那几样，写了哪样才说哪样
  const said = { im_send: 'im_send 发的', live_say: '直播里念的', mc_chat: 'Minecraft 公屏上打的' }
  if (mem?.sync === true && mem.speech !== undefined) {
    save.push(`每一轮结束，这一轮收到的话，和你说出去的话（${['桌面这个对话里直接写的', ...mem.speech.map((n) => said[n])].join('、')}）会自动存进 Mem。`)
    if (!mem.speech.includes('im_send')) save.push('你用 im_send 发出去的话不单独存。')
  }
  else if (mem?.sync === true) save.push('每一轮结束，这一轮收到的话，和你在桌面这个对话里直接写的回话（那一步没调工具的），会自动存进 Mem；你用 im_send 发出去的话不单独存，不过群里叫到你时附来的「群里前面这几句」里要是带着你说过的话（标「你」的那几行），会跟着那条消息一起存进去。')
  else if (mem?.sync === false) save.push('聊天记录现在不会自动存进 Mem。')
  if (has('memory_add')) {
    save.push('memory_add 记你想留下的事实' + (has('memory_update') ? '；记过的事有了变化，用 memory_update 改原来那条，别再加一条新的。' : '。'))
  }
  if (save.length > 0) lines.push('- ' + save.join(''))
  // 自动回忆（recallOnPrompt）：nmem m search 从已经记下的东西里搜，桥只让它在那一轮的请求里跟着（第 5 条续、第 9 条）
  if (mem?.recall === true) {
    lines.push('- 有时候这一轮收到的话前面会附上几条记录（英文开头 Nowledge Mem recall）：是 Mem 按这一轮收到的话，从已经记下的东西里搜出来的。这一轮结束它们就不在上下文里了，记下的东西本身还在 Mem 里。')
  }
  return lines.join('\n')
}

