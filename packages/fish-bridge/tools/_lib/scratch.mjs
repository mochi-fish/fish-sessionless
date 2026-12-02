// 工具和测试共用的两样小东西：带记号的临时目录、只拿副本跑桥。
//
// - makeScratch(prefix)：在系统临时目录里新建一个目录，里面放记号文件 .fish-bridge-scratch；
//   cleanup() 只删有这个记号、而且就在系统临时目录下面、名字以 prefix 开头的目录，别的一概不碰。
// - copyBridge(src, dir, name)：把桥拷进临时目录再跑。桥一起来就会在自己旁边（或者状态目录里）删写 local-bridge.*.json，
//   所以测试、预览、比对一律只跑拷贝；源文件只读。
// - refuseInstalled(file)：源文件在某个 node_modules 下面、或者在 DSH 的 local-plugins 下面时拒绝（那多半是装着在用的那份，
//   拿它当输入没坏处，但很容易顺手把它本身交给测试）；带 --allow-installed 才放过。
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from 'node:path'

export const SCRATCH_MARK = '.fish-bridge-scratch'

const inside = (child, parent) => {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}
const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

export function makeScratch (prefix) {
  if (!/^[a-z0-9][a-z0-9-]{2,40}-$/.test(prefix)) throw new Error(`临时目录前缀不对：${prefix}`)
  const root = real(tmpdir())
  const dir = mkdtempSync(join(root, prefix))
  writeFileSync(join(dir, SCRATCH_MARK), JSON.stringify({ pid: process.pid, at: Date.now() }) + '\n')
  const cleanup = () => {
    if (!existsSync(join(dir, SCRATCH_MARK))) return false
    if (!inside(real(dir), root) || !basename(dir).startsWith(prefix)) return false
    rmSync(dir, { recursive: true, force: true })
    return true
  }
  return { dir, cleanup }
}

export function looksInstalled (file) {
  const parts = resolve(file).split(/[\\/]+/).map((s) => s.toLowerCase())
  if (parts.includes('node_modules')) return true
  for (let i = 0; i + 1 < parts.length; i++) {
    if (parts[i] === '.dsh' && parts[i + 1] === 'local-plugins') return true
  }
  return false
}

export function refuseInstalled (file, allow = false) {
  if (allow) return
  if (looksInstalled(file)) {
    throw new Error(`这份桥看着是装着在用的（在 node_modules 或 .dsh/local-plugins 下面）：${file}\n先拷一份出来再给我；确实要读它就加 --allow-installed（还是只读、只跑拷贝）。`)
  }
}

export function copyBridge (src, dir, name = 'fish-bridge.mjs') {
  if (!existsSync(join(dir, SCRATCH_MARK)) && !existsSync(join(dirname(dir), SCRATCH_MARK))) {
    throw new Error(`只往带记号的临时目录里拷：${dir}`)
  }
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, name)
  if (resolve(dest) === resolve(src)) throw new Error('拷贝和源是同一个文件')
  copyFileSync(src, dest)
  return dest
}

/** 输出里把临时目录换成 <TMP>、分隔符统一成 /，两次跑的结果才比得了 */
export function normalizePaths (text, dirs) {
  let s = String(text)
  for (const d of dirs.filter(Boolean).sort((a, b) => b.length - a.length)) {
    for (const v of new Set([d, d.split(sep).join('/'), d.split('/').join('\\'), d.replace(/\\/g, '\\\\')])) s = s.split(v).join('<TMP>')
  }
  // <TMP> 后面紧跟的那一段路径里的反斜杠（JSON 里是成对的）一律换成 /
  return s.replace(/<TMP>((?:\\\\|\\|\/)[^\s"'`<>|,;)\]}]*)/g, (m, rest) => '<TMP>' + rest.replace(/\\\\|\\/g, '/'))
}
