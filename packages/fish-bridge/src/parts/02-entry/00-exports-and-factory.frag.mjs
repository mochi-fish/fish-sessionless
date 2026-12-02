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

// ---- 插件入口：模块正文第一次 apply 时按插件配置建一次 ----
let fishBridgeMade = null
export function apply(ctx, config) {
  if (fishBridgeMade === null) fishBridgeMade = fishBridgeModule(config)
  return fishBridgeMade.apply(ctx)
}

function fishBridgeModule(pluginConfig) {
