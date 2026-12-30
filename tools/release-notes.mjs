// 从包的 CHANGELOG.md 里取出一版的更新日志，拼成 GitHub Release 的正文。release.yml 用它，也能在本机先看一眼。
// 用法：
//   node tools/release-notes.mjs <标签>          打印正文
//   node tools/release-notes.mjs --check <标签>  只看这一版写了没有，没写退 1
// 标签是 <包短名>-v<版本>。只用 Node 自带的模块；只读文件和本地的标签，不连网。
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = 'https://github.com/mochi-fish/fish-sessionless'
// 不在 packages/ 下的两个包，和 release.yml 认标签的 case 一样
const ELSEWHERE = { 'privacy-scan': 'tools/privacy-scan', 'onebot-recorder': 'recorder' }

export const dirOf = (short) => ELSEWHERE[short] ?? `packages/${short}`

export function parseTag(tag) {
  const m = /^([a-z0-9-]+)-v(\d+\.\d+\.\d+)$/.exec(tag)
  return m ? { short: m[1], version: m[2] } : null
}

/** 取 `## <版本>` 到下一个二级标题之间的正文；没有这一版、或者标题下面是空的，都是 null。 */
export function sectionOf(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const isHead = (l) => /^## /.test(l)
  const at = lines.findIndex((l) => isHead(l) && l.slice(3).trim().split(/\s/)[0] === version)
  if (at < 0) return null
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(isHead)
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim() || null
}

/** 同一个包里比这一版小的、最近的那个标签；没有就 null。 */
export function previousTag(tags, short, version) {
  const num = (v) => v.split('.').map(Number)
  const less = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i]; return false }
  const older = tags.map(parseTag).filter((t) => t?.short === short && less(num(t.version), num(version))).map((t) => t.version)
  older.sort((a, b) => (less(num(a), num(b)) ? 1 : -1))
  return older.length ? `${short}-v${older[0]}` : null
}

export function releaseBody({ short, version, section, isPlugin, prev }) {
  const tag = `${short}-v${version}`
  const name = `@mochi-fish/${short}`
  const install = isPlugin ? `dsh plugin --profile <你的 profile> add ${name}@${version}` : `npm install ${name}@${version}`
  const links = [
    `[npm](https://www.npmjs.com/package/${name}/v/${version})`,
    `[说明](${REPO}/blob/${tag}/${dirOf(short)}/README.md)`,
    `[更新记录](${REPO}/blob/${tag}/${dirOf(short)}/CHANGELOG.md)`,
  ]
  // 一个仓库里有好几个包，两个标签之间的对比会带上别的包的提交
  if (prev) links.push(`[和 ${prev} 对比（含仓库里别的包）](${REPO}/compare/${prev}...${tag})`)
  return `## 改了什么\n\n${section}\n\n## 安装\n\n\`\`\`bash\n${install}\n\`\`\`\n\n${links.join(' · ')}\n`
}

function main(argv) {
  const check = argv[0] === '--check'
  const tag = argv[check ? 1 : 0] ?? ''
  const t = parseTag(tag)
  if (!t) { console.error(`认不出的标签：${tag || '（没给）'}，要是 <包短名>-v<版本>`); return 1 }
  const dir = dirOf(t.short)
  const file = join(ROOT, dir, 'CHANGELOG.md')
  const section = existsSync(file) ? sectionOf(readFileSync(file, 'utf8'), t.version) : null
  if (!section) { console.error(`${dir}/CHANGELOG.md 里没有写 ${t.version}：加一节「## ${t.version}」，写这一版改了什么`); return 1 }
  if (check) { console.log(`${dir}/CHANGELOG.md 写了 ${t.version}`); return 0 }
  const isPlugin = existsSync(join(ROOT, dir, 'cordis.patch.yml'))
  const tags = execFileSync('git', ['tag', '-l', `${t.short}-v*`], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
  process.stdout.write(releaseBody({ ...t, section, isPlugin, prev: previousTag(tags, t.short, t.version) }))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2))
