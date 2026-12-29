// ---- 不碰状态的导出（上线、回退的脚本直接 import 用）----
/** 纯函数：剥除模型偶尔夹进发话正文里的 <acp …>…</acp> / <acp …/> / </acp> 标记*/
export const stripAcpTags = (s) => String(s ?? '')
  .replace(/<acp\b[^>]*>[\s\S]*?<\/acp>/gi, '')
  .replace(/<\/?acp\b[^>]*>/gi, '')
  .trim()
const DIKE_BACKUPS_RE = /(?:^|[\\/])backups(?:[\\/]|$)/i
/**
 * 供上线与回退脚本复用的单调墓碑并集合并：把 srcFile 与 dstFile 里的 JSONL 条目按主键去重合并写回 dstFile（原子替换），绝不读 backups/。
*/
export function mergeTombstones(srcFile, dstFile) {
  if (typeof dstFile !== 'string' || dstFile === '' || DIKE_BACKUPS_RE.test(dstFile)) {
    throw new Error('mergeTombstones: 目标路径不合法或在 backups/ 下')
  }
  const keyOf = (row) => {
    if (!row || typeof row !== 'object') return ''
    for (const k of ['eventId', 'msgId', 'onebotMsgId', 'id', 'ref', 'lineSha256']) {
      if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return `${k}:${String(row[k]).trim()}`
    }
    return JSON.stringify(row)
  }
  const map = new Map()
  for (const f of [dstFile, srcFile]) {
    if (typeof f !== 'string' || f === '' || DIKE_BACKUPS_RE.test(f) || !existsSync(f)) continue
    const raw = readFileSync(f, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim()
      if (!s) continue
      try {
        const obj = JSON.parse(s)
        const k = keyOf(obj)
        if (k && !map.has(k)) map.set(k, obj)
      } catch { /* 跳过坏行*/ }
    }
  }
  mkdirSync(dirname(dstFile), { recursive: true })
  const out = [...map.values()].map((r) => JSON.stringify(r)).join('\n') + (map.size > 0 ? '\n' : '')
  const tmp = `${dstFile}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, out, 'utf8')
  renameSync(tmp, dstFile)
  return { mergedCount: map.size }
}

// ---- 插件入口：每次 apply 按插件配置建一次模块正文 ----
// 同一个宿主里只挂一份：包自带的 cordis.patch.yml 和手写的那条编号不一样时，宿主会拿同一个包 apply 两次，两份一起改 QQ、藏工具会打架。
// 记号按宿主的根 ctx 认（cordis 只在这个符号上给；直接写 ctx.root 会抛「without inject」），卸载时清掉：改了配置宿主会先卸载再 apply，要能重新挂上，而且身份配置要重新读
const FISH_BRIDGE_ON = Symbol.for('mochi-fish/fish-bridge.on')
/** 要装的人动手的话：DSH 0.4 的 ctx.logger 只存在内存里，终端上看不到，所以终端也写一份*/
const fishTell = (ctx, text) => {
  const line = `[${name}] ${text}`
  try { ctx.logger?.warn?.(line) } catch { /* 日志坏了不耽误干活*/ }
  try { console.warn(line) } catch { /* 终端没了也一样*/ }
}
/** 自己这条没写配置，另有一条写了（以前手写的 insert，编号不是 fish-bridge）：让给那条，不然主人是谁就丢了。宿主先摆好全部条目才挂第一条，看得到*/
const fishYield = (ctx, config) => {
  if (Object.keys(config ?? {}).length > 0) return false
  try {
    return [...ctx.get('loader').entries()].some((e) => e.options?.name === '@mochi-fish/fish-bridge' && !e.disabled && Object.keys(e.options.config ?? {}).length > 0)
  } catch { return false /* 没有 loader：照先来后到*/ }
}
export function apply(ctx, config) {
  const root = ctx[Symbol.for('cordis.root')] ?? ctx
  const on = (globalThis[FISH_BRIDGE_ON] ??= new WeakMap())
  if (on.has(root) || fishYield(ctx, config)) {
    fishTell(ctx, 'cordis.patch.yml 里有两条都指着 @mochi-fish/fish-bridge，只挂一条（有写了配置的就挂那条），这一条不挂。编号统一写 fish-bridge，配置写在它下面，多的那条删掉，再重启 DSH')
    return
  }
  const mine = {}
  const release = () => { if (on.get(root) === mine) on.delete(root) }
  on.set(root, mine)
  // 最先登记，所以最后才清：别的都拆完了才算卸干净
  if (typeof ctx.effect === 'function') ctx.effect(() => release, 'fish-bridge.once')
  else ctx.on?.('dispose', release)
  try {
    let host = null
    try { host = ctx.get?.('profileContext') ?? null } catch { /* 老宿主没有这一样：profile 照身份配置和命令行认 */ }
    return fishBridgeModule(config, host).apply(ctx)
  } catch (err) {
    release()
    throw err
  }
}

// 每个会话眼下藏着 PEER_TOOLS 里的哪几样、怎么撤：agent → { names, off }。桥重挂时会话还在，新挂的那份要能接着撤，所以放在模块外面
const fishPeerHide = new WeakMap()

function fishBridgeModule(pluginConfig, host) {
