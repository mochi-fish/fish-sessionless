#!/usr/bin/env node
// fish-gate.mjs —— 改证据账插件的门（~/.dsh-fish-ledger/gate.json）。宿主上由 bin/gate.sh 在一次性容器里起（她的 uid、不带网）。
//   --mode off|audit|enforce        改档位（enforce 真挡；audit 只记不挡；off 不判）
//   --allow-tools a,b,c             整份换掉 allowTools（别人引起的那几轮也放行的工具；acp_status 必须在）
//   --show                          只读：打印现在的档位和放行的工具
// 插件每分钟现读 gate.json，不用重启 DSH。改之前把旧的存成 gate.json.bak-<时间>；写完拿 audience 的 gateConfig 读回核。
// 退出码：0 好了；1 参数不对；2 环境不对；4 写或读回不对。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const die = (code, msg) => { process.stderr.write('fish-gate: ' + msg + '\n'); process.exit(code) }
const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const SHOW = args.includes('--show')
const mode = opt('--mode')
const allowRaw = opt('--allow-tools')
if (!SHOW && mode === undefined && allowRaw === undefined) die(1, 'usage: fish-gate.mjs --show | [--mode off|audit|enforce] [--allow-tools a,b]')
if (mode !== undefined && !['off', 'audit', 'enforce'].includes(mode)) die(1, '--mode 只认 off、audit、enforce')
let allow
if (allowRaw !== undefined) {
  allow = allowRaw.split(',').map((s) => s.trim()).filter(Boolean)
  if (!allow.every((n) => /^[a-z][a-z0-9_]{0,63}$/.test(n))) die(1, '--allow-tools 里有写法不对的工具名')
  if (!allow.includes('acp_status')) die(1, '--allow-tools 里必须有 acp_status')
  allow = [...new Set(allow)]
}
const HOME = os.homedir()
if (process.getuid?.() !== Number(process.env.FISH_UID || 1500)) die(2, 'not the fish uid')
const ROOT = path.join(HOME, '.dsh-fish-ledger')
const FILE = path.join(ROOT, 'gate.json')
const PROFILE = process.env.FISH_DSH_PROFILE ?? ''
if (!/^[a-z][a-z0-9-]{0,31}$/.test(PROFILE)) die(2, 'FISH_DSH_PROFILE 不对')
// audience 用证据账插件装着的那一份：从插件自己的目录按 Node 的规则解析（和插件运行时找它的办法一样）
let A
try {
  const req = createRequire(fs.realpathSync(path.join(HOME, '.dsh', 'profiles', PROFILE, 'node_modules', '@mochi-fish', 'fish-ledger', 'package.json')))
  A = await import(pathToFileURL(req.resolve('@mochi-fish/audience')).href)
} catch { die(2, '载不了证据账插件装着的 @mochi-fish/audience（profile 里装了 @mochi-fish/fish-ledger 没有？）') }
let text
try {
  if (fs.lstatSync(ROOT).isSymbolicLink() || fs.lstatSync(FILE).isSymbolicLink()) die(2, '证据账的根或 gate.json 是符号链接')
  text = fs.readFileSync(FILE, 'utf8')
} catch (e) { die(2, '读不到 gate.json（' + (e.code ?? 'error') + '）') }
const cur = A.gateConfig(text, { why: 'live' })
const show = (g) => ({ mode: g.mode, source: g.source, bad: g.bad, allowTools: g.allowTools })
if (SHOW) { console.log(JSON.stringify(show(cur))); process.exit(0) }
if (cur.source !== 'gate.json' || cur.bad) die(2, '现在的 gate.json 读不全（' + JSON.stringify(show(cur)) + '），先手工看过再改')

const obj = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
if (mode !== undefined) obj.mode = mode
if (allow !== undefined) obj.allowTools = allow
obj.by = 'fish-gate'
obj.at = new Date().toISOString()
const body = JSON.stringify(obj) + '\n'
const next = A.gateConfig(body, { why: 'live' })
if (next.bad || next.mode !== obj.mode) die(4, '改完读不对，没写')
// 备份名带毫秒和 pid：同一秒里连改两次也不撞（撞了 COPYFILE_EXCL 会让整次改动失败）
const stamp = obj.at.replace(/[-:.Z]/g, '').replace('T', '-') + '-' + process.pid
try {
  fs.copyFileSync(FILE, `${FILE}.bak-${stamp}`, fs.constants.COPYFILE_EXCL)
  const tmp = `${FILE}.new-${process.pid}`
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try { fs.writeSync(fd, body); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, FILE)
} catch (e) { die(4, '写失败：' + (e.code ?? e.message)) }
const back = A.gateConfig(fs.readFileSync(FILE, 'utf8'), { why: 'live' })
if (back.bad || back.mode !== obj.mode) die(4, '读回不对')
const sha = crypto.createHash('sha256').update(body).digest('hex')
const rec = process.env.FISH_RECORDS_DIR || '/records'
if (fs.existsSync(rec)) {
  fs.writeFileSync(path.join(rec, 'installed.json'), JSON.stringify({ at: obj.at, files: [{ file: '~/.dsh-fish-ledger/gate.json', sha256: sha, action: 'replaced' }] }, null, 2) + '\n', { mode: 0o644 })
}
console.log(JSON.stringify({ before: show(cur), after: show(back), sha256: sha }))
