#!/usr/bin/env node
// fish-install-config.mjs —— 在一次性容器里（她的 uid、--network none）把配置放进她的家目录。
// 宿主上由 bin/install-config.sh 起：root 只起容器，不按路径往她的目录里写东西。
//
// 挂载（install-config.sh 给的）：
//   /var/lib/fish         她的家目录（读写）
//   /opt/fish-cfg         本仓库 deploy/linux-docker/config（只读）：模板
//   /opt/fish-pkgs        bin/fetch-pkgs.sh 备好的包目录（只读）：manifest.json、src/fish-pack-zh
//   /records              这一次的记录目录（她的 uid 可写）
// 参数全从环境变量来（install-config.sh 从 .env 一个一个传进来，不整份传）。
// OneBot 的 access token 也经环境变量 FISH_ONEBOT_TOKEN 进来（install-config.sh 用 -e 名字传，值不上命令行），读完就从环境里删掉。
//
// 放什么、怎么放：
//   managed（每次都按模板重写；内容变了先把旧的存成 <文件>.bak-<时间>）：
//     ~/.dsh/profiles/<profile>/cordis.patch.yml     第一次另存一份 init 建的原样：cordis.patch.yml.from-init
//     ~/.config/trillion-context/trillion-context.json  模板 + 规则包的 compress 那一块（压缩代理 trillion-context，billion-context 的 fork）
//     ~/.config/trillion-context/packs/fish.json         packages/fish-pack-zh 现构建（--owner 用主人的称呼）
//     ~/.config/fish/identity.json                    写完用 @mochi-fish/config 的 parseIdentity 核，不认就整次不写
//   seed（只在没有时写，有了不碰：她或设置页以后会改）：
//     ~/.dsh-fish/config.json                         dsh-fish 的配置
//     ~/.dsh/fish-bridge/local-bridge.debounce.json   只在装了桥时（桥的状态目录，缺省 <DSH_HOME>/fish-bridge）
//     ~/.dsh-fish-ledger/                             证据账的根：salt、meta.json、config.json、gate.json、heard-switch.json、proxy/enabled
//                                                     已经在就不碰（换盐以后旧账里的假名全对不上）
// 压缩代理（@mochi-fish/trillion-context）：manifest 里必须钉了、profile 里必须装上了这个版本（水位线和规则包靠它），不然退 2。
// 证据账插件（@mochi-fish/fish-ledger）：manifest 里必须钉了、profile 里必须装上了这个版本（门靠它），不然退 2。它带 bundle，
//   自己挂进 profile，cordis.patch.yml 里不写它。@mochi-fish/config、ledger-core、audience 用它装着的那一份：从插件自己的目录
//   按 Node 的规则解析（和插件在 DSH 里找它们的办法一样），版本要等于插件钉的。
// 桥（@mochi-fish/fish-bridge）：/opt/fish-pkgs/manifest.json 里钉了它、profile 的 node_modules 里也装上了，才往 cordis.patch.yml
//   里加它那一项（按包名挂，config 只写 identityFile；0.3.0 起包自带的那一项编号也是 fish-bridge，这里后写的盖住它），
//   身份配置升到 schema 2、写上 bridge.profile，并用桥装着的那份 @mochi-fish/config 的 bridgeView 核桥认这份配置。
//   称呼桥用不上时，0.3.0 起换成缺省叫法、这里说一句，更早的桥整份不认、什么都不写。manifest 里有、profile 里没装上：退 2。
// 打印：每个目标的 sha256（不打印内容、不打印口令）；同样写进 /records/installed.json，monitor 拿它核开关文件有没有被改。
// 退出码：0 放好了；1 参数不对；2 环境不对；3 模板或渲染不对（什么都没写）；4 写或读回不对。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const E = process.env
const HOME = os.homedir()
const CFG = E.FISH_CFG_DIR || '/opt/fish-cfg'
const PKGS = E.FISH_PKGS_DIR || '/opt/fish-pkgs'
const REC = E.FISH_RECORDS_DIR || '/records'
// 备份名带毫秒和 pid：同一秒里跑两次也不撞（撞了会在写到一半时失败）
const STAMP = new Date().toISOString().replace(/[-:.Z]/g, '').replace('T', '-') + '-' + process.pid
const die = (code, msg) => { process.stderr.write('fish-install-config: ' + msg + '\n'); process.exit(code) }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

// ---------------------------------------------------------------- 环境
if (process.getuid?.() !== Number(E.FISH_UID || 1500)) die(2, `not uid ${E.FISH_UID || 1500}`)
// 家目录在 DSH 容器里挂在 /var/lib/fish，写进配置的绝对路径都以它开头；FISH_EXPECT_HOME 只给 tests/ 用
const WANT_HOME = E.FISH_EXPECT_HOME || '/var/lib/fish'
if (HOME !== WANT_HOME) die(2, `HOME is not ${WANT_HOME}`)
if (E.DSH_HOME || E.DSH_FISH_HOME || E.FISH_LEDGER_DIR) die(2, 'DSH_HOME / DSH_FISH_HOME / FISH_LEDGER_DIR must be unset')
for (const d of [CFG, PKGS, REC]) if (!fs.existsSync(d)) die(2, `missing ${d}`)

// ---------------------------------------------------------------- 参数
const bad = []
const want = (name, re, { optional = false } = {}) => {
  const v = E[name]
  if (v === undefined || v === '') { if (!optional) bad.push(`${name} 没给`); return '' }
  if (!re.test(v)) bad.push(`${name} 写法不对`)
  return v
}
const QQ = /^[1-9]\d{4,11}$/
const list = (name, re) => {
  const v = E[name] ?? ''
  if (v.trim() === '') return []
  const out = v.split(',').map((s) => s.trim()).filter(Boolean)
  if (out.some((s) => !re.test(s))) bad.push(`${name} 里有写法不对的一项`)
  if (new Set(out).size !== out.length) bad.push(`${name} 里有重复的`)
  return out
}
// 称呼：packages/fish-pack-zh 的规矩（最长 12 个字，不带空白、引号、括号，不带「他」「她」）
const NAME = /^[^\s"'`()（）[\]【】{}<>《》「」『』他她]{1,12}$/u
const V = {
  profile: want('FISH_DSH_PROFILE', /^[a-z][a-z0-9-]{0,31}$/),
  ownerQQ: want('FISH_OWNER_QQ', QQ),
  botQQ: want('FISH_BOT_QQ', QQ),
  ownerName: want('FISH_OWNER_NAME', NAME),
  companionName: want('FISH_COMPANION_NAME', NAME),
  groups: list('FISH_GROUPS', QQ),
  dmPolicy: want('FISH_DM_POLICY', /^(open|allowlist|disabled)$/),
  dmAllow: list('FISH_DM_ALLOW', QQ),
  allowAllUsers: want('FISH_ALLOW_ALL_USERS', /^(true|false)$/),
  egressIp: want('FISH_EGRESS_IP', /^\d{1,3}(\.\d{1,3}){3}$/),
  wsPort: want('FISH_ONEBOT_WS_PORT', /^\d{2,5}$/),
  provider: want('FISH_MODEL_PROVIDER', /^[a-z][a-z0-9-]{0,31}$/),
  model: want('FISH_MODEL', /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/),
  keyEnv: want('FISH_MODEL_KEY_ENV', /^[A-Z][A-Z0-9_]{0,63}$/),
  effort: want('FISH_REASONING_EFFORT', /^(off|minimal|low|medium|high|xhigh|max)$/),
  maxImages: want('FISH_MAX_REQUEST_IMAGES', /^\d{1,4}$/),
  contextLimit: want('FISH_CONTEXT_LIMIT', /^\d{5,7}$/),
  preset: want('FISH_PERMISSION_PRESET', /^(read-only|workspace-write|danger-full-access)$/),
  gateMode: want('FISH_GATE_MODE', /^(off|audit|enforce)$/),
}
if (V.ownerQQ && V.ownerQQ === V.botQQ) bad.push('FISH_OWNER_QQ 和 FISH_BOT_QQ 不能一样')
if (V.ownerName && V.ownerName === V.companionName) bad.push('FISH_OWNER_NAME 和 FISH_COMPANION_NAME 不能一样')
if (V.ownerName === '维护助手') bad.push('FISH_OWNER_NAME 不能叫「维护助手」（规则包里那是照看部署的助手）')
const ctx = Number(V.contextLimit)
if (V.contextLimit && (ctx < 32000 || ctx > 2000000)) bad.push('FISH_CONTEXT_LIMIT 要在 32000 到 2000000 之间')
const maxImg = Number(V.maxImages)
if (V.maxImages && (maxImg < 1 || maxImg > 1000)) bad.push('FISH_MAX_REQUEST_IMAGES 要在 1 到 1000 之间')
const token = (E.FISH_ONEBOT_TOKEN ?? '').replace(/\r?\n$/, '')
delete process.env.FISH_ONEBOT_TOKEN
if (!token) bad.push('没拿到 OneBot 的 access token（$FISH_DATA/secrets/onebot-token）')
if (token && !/^[\x21-\x7e]{8,256}$/.test(token)) bad.push('onebot-token 要 8–256 个可见 ASCII 字符（不带空格）')
if (bad.length) die(1, '参数不对：\n  ' + bad.join('\n  '))

const P = path.join(HOME, '.dsh', 'profiles', V.profile)
if (!fs.existsSync(path.join(P, 'package.json'))) die(2, `profile ${V.profile} 还没建（先跑 bin/init-home.sh）`)
// 要写的目录不能是符号链接（她自己的家目录里，防写到别处去）
for (const d of [path.join(HOME, '.dsh'), path.join(HOME, '.dsh', 'profiles'), P, path.join(HOME, '.dsh', 'fish-bridge'), path.join(HOME, '.config'), path.join(HOME, '.config', 'trillion-context'),
  path.join(HOME, '.config', 'trillion-context', 'packs'), path.join(HOME, '.config', 'fish'), path.join(HOME, '.dsh-fish'), path.join(HOME, '.dsh-fish-ledger')]) {
  try { if (fs.lstatSync(d).isSymbolicLink()) die(2, `${d} 是符号链接`) } catch (e) { if (e.code !== 'ENOENT') die(2, `${d}: ${e.code}`) }
}

// ---------------------------------------------------------------- 装着的插件
const LEDGER_PKG = '@mochi-fish/fish-ledger'
const BRIDGE_PKG = '@mochi-fish/fish-bridge'
const PROXY_PKG = '@mochi-fish/trillion-context'
const UPGRADE_HINT = '新装跑 bin/init-home.sh，已经在跑的用 MODE=apply bin/upgrade.sh'
let manifest
try { manifest = JSON.parse(fs.readFileSync(path.join(PKGS, 'manifest.json'), 'utf8')) } catch { die(2, `${PKGS}/manifest.json 读不了（先跑 bin/fetch-pkgs.sh）`) }
if (manifest?.schema !== 2 || !Array.isArray(manifest.plugins)) die(2, `${PKGS}/manifest.json 不是 schema 2（重跑 bin/fetch-pkgs.sh）`)
const pinOf = (name) => manifest.plugins.find((p) => p?.name === name) ?? null
// 装着的包：package.json 取真实路径（pnpm 的符号链接布局里依赖在真实位置旁边），从那里按 Node 的规则解析它的依赖
function installed (name) {
  try {
    const pj = fs.realpathSync(path.join(P, 'node_modules', ...name.split('/'), 'package.json'))
    return { pkg: JSON.parse(fs.readFileSync(pj, 'utf8')), req: createRequire(pj) }
  } catch { return null }
}
async function depOf (owner, inst, dep) {
  const want = inst.pkg.dependencies?.[dep]
  let file = null
  let v = null
  try { file = inst.req.resolve(dep); v = JSON.parse(fs.readFileSync(inst.req.resolve(`${dep}/package.json`), 'utf8')).version } catch { /* 下面报 */ }
  if (file === null) die(2, `${owner} 的依赖 ${dep} 解析不出来（${UPGRADE_HINT}）`)
  if (typeof want !== 'string' || v !== want) die(2, `${owner} 的依赖 ${dep} 装的是 ${v}，它钉的是 ${want}`)
  try { return await import(pathToFileURL(file).href) } catch { die(2, `载不了 ${owner} 的依赖 ${dep}`) }
}
const ledgerPin = pinOf(LEDGER_PKG)
if (!ledgerPin) die(2, `manifest 里没有 ${LEDGER_PKG}（pkgs/pins.txt 里那一行还注释着？）：门靠它，没有它不装配置`)
const ledgerInst = installed(LEDGER_PKG)
if (ledgerInst?.pkg?.version !== ledgerPin.version) die(2, `profile 里没装上 ${LEDGER_PKG} ${ledgerPin.version}（${UPGRADE_HINT}）`)
const proxyPin = pinOf(PROXY_PKG)
if (!proxyPin) die(2, `manifest 里没有 ${PROXY_PKG}（pkgs/pins.txt 里那一行还注释着？）：水位线和规则包靠它，没有它不装配置`)
if (installed(PROXY_PKG)?.pkg?.version !== proxyPin.version) die(2, `profile 里没装上 ${PROXY_PKG} ${proxyPin.version}（${UPGRADE_HINT}）`)
const bridgePinned = pinOf(BRIDGE_PKG) !== null
const bridgeInst = installed(BRIDGE_PKG)
if (bridgePinned && bridgeInst?.pkg?.version !== pinOf(BRIDGE_PKG).version) die(2, `manifest 里有 ${BRIDGE_PKG}，profile 里没装上这个版本（${UPGRADE_HINT}）`)
const withBridge = bridgePinned

// ---------------------------------------------------------------- 渲染
const PH = /__FISH_[A-Z0-9_]+__/g
const ID_FILE = path.join(HOME, '.config', 'fish', 'identity.json')
const values = {
  __FISH_MODEL_PROVIDER__: V.provider,
  __FISH_MODEL_PROVIDER_KEY__: V.provider,
  __FISH_MODEL__: V.model,
  __FISH_REASONING_EFFORT__: V.effort,
  __FISH_PERMISSION_PRESET__: V.preset,
  __FISH_ONEBOT_WS_URL__: `ws://${V.egressIp}:${V.wsPort}`,
  __FISH_ONEBOT_TOKEN__: token,
  __FISH_ADMIN_USERS__: [V.ownerQQ],
  __FISH_WORKSPACE__: path.join(HOME, '.dsh-fish', 'home'),
  __FISH_DM_POLICY__: V.dmPolicy,
  __FISH_ALLOW_ALL_USERS__: V.allowAllUsers === 'true',
  // dsh-onebot-qq 的 allowlist 只认 allowFrom（不自动带上管理员），所以主人总在里面
  __FISH_DM_ALLOW_FROM__: V.dmPolicy === 'allowlist' ? [...new Set([V.ownerQQ, ...V.dmAllow])] : V.dmAllow,
  __FISH_GROUPS__: V.groups,
  __FISH_MODEL_KEY_ENV__: V.keyEnv,
  __FISH_MAX_REQUEST_IMAGES__: maxImg,
  __FISH_CONTEXT_LIMIT__: ctx,
  __FISH_OWNER_NAME__: V.ownerName,
  __FISH_OWNER_QQ__: V.ownerQQ,
  __FISH_BOT_QQ__: V.botQQ,
  __FISH_COMPANION_NAME__: V.companionName,
  __FISH_GATE_MODE__: V.gateMode,
}
const readTpl = (rel) => { try { return fs.readFileSync(path.join(CFG, rel), 'utf8') } catch { die(3, `模板 ${rel} 读不到`) } }
const leftover = (text, what) => { const m = text.match(PH); if (m) die(3, `${what} 里还剩占位：${[...new Set(m)].join(', ')}`) }

// YAML：占位换成 JSON 写法（JSON 的字符串、数组、true/false、数在 YAML 里照样认）
function renderYaml (tpl) {
  let out = tpl.replace(PH, (k) => {
    if (!Object.hasOwn(values, k)) die(3, `cordis.patch.yml 模板里有不认的占位 ${k}`)
    return JSON.stringify(values[k])
  })
  const marker = /^# @@bridge-entry@@[ \t]*\n/m
  if (!marker.test(out)) die(3, 'cordis.patch.yml 模板里没有顶格的 # @@bridge-entry@@ 那一行')
  // 桥按包名挂（装在 profile 的 node_modules 里）；config 只写身份配置的路径，状态目录和她的家目录照桥的缺省
  const entry = withBridge ? `- insert:\n    - id: fish-bridge\n      name: ${JSON.stringify(BRIDGE_PKG)}\n      config:\n        identityFile: ${JSON.stringify(ID_FILE)}\n` : ''
  out = out.replace(marker, entry)
  if (/@@bridge-entry@@/.test(out)) die(3, 'bridge-entry 出现了不止一次')
  return out
}
// JSON：整串就是一个占位的换成带类型的值；别的字符串里的占位按字面换
function renderJson (tpl, what) {
  let obj
  try { obj = JSON.parse(tpl) } catch { die(3, `${what} 模板不是 JSON`) }
  const walk = (v) => {
    if (typeof v === 'string') {
      if (Object.hasOwn(values, v)) return values[v]
      return v.replace(PH, (k) => { if (!Object.hasOwn(values, k)) die(3, `${what} 里有不认的占位 ${k}`); return String(values[k]) })
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    return v
  }
  const out = walk(obj)
  leftover(JSON.stringify(out), what)
  return out
}

const patchText = renderYaml(readTpl('profile/cordis.patch.yml.tmpl'))
leftover(patchText, 'cordis.patch.yml')
// 能找到宿主自带的 YAML 库就拿它核一遍（找不到只记一笔，不拦）
let yamlCheck = 'skipped'
try {
  const req = createRequire('/usr/local/lib/node_modules/@deepseek-ai/dsh/package.json')
  let parsed
  try { parsed = req('yaml').parse(patchText) } catch (e) {
    if (e?.code !== 'MODULE_NOT_FOUND') throw e
    parsed = req('js-yaml').load(patchText)
  }
  if (!Array.isArray(parsed) || parsed.length < 5) die(3, 'cordis.patch.yml 解析出来不是一张表')
  yamlCheck = 'ok'
} catch (e) {
  if (e?.code !== 'MODULE_NOT_FOUND') die(3, 'cordis.patch.yml 解析不了：' + (e?.name ?? 'error'))
}

// 规则包：现构建（不联网，只读包目录，写到临时目录）
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-pack-'))
let pack, block
try {
  execFileSync(process.execPath, [path.join(PKGS, 'src', 'fish-pack-zh', 'build.mjs'), '--owner', V.ownerName, '--out', tmp], { stdio: ['ignore', 'ignore', 'inherit'] })
  pack = fs.readFileSync(path.join(tmp, 'fish.json'), 'utf8')
  block = JSON.parse(fs.readFileSync(path.join(tmp, 'compress-block.json'), 'utf8'))
} catch { die(3, '规则包构建失败（packages/fish-pack-zh/build.mjs）') } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
const bc = renderJson(readTpl('trillion-context/trillion-context.json.tmpl'), 'trillion-context.json')
bc.compress = { ...bc.compress, ...block }
const bcText = JSON.stringify(bc, null, 2) + '\n'

const idObj = renderJson(readTpl('identity/identity.json.tmpl'), 'identity.json')
// 装了桥：升到 schema 2，写上 profile（桥不用猜宿主的命令行）；别的桥设置都照缺省（她专属的功能全关）
if (withBridge) { idObj.schema = 2; idObj.bridge = { profile: V.profile } }
const idText = JSON.stringify(idObj, null, 2) + '\n'
// 证据账插件的三个依赖在写任何东西之前都载上、核过版本（证据账的根已经在时用不上核心和 audience，也照样核）
const C = await depOf(LEDGER_PKG, ledgerInst, '@mochi-fish/config')
const Core = await depOf(LEDGER_PKG, ledgerInst, '@mochi-fish/ledger-core')
const Aud = await depOf(LEDGER_PKG, ledgerInst, '@mochi-fish/audience')
if (Aud.selfTest() !== 'ok') die(2, 'audience selfTest 没过')
// 证据账插件和桥各自装着的那份 config 都核（版本都等于各自钉的；两边钉的一样时就是同一份）
const idCheck = C.parseIdentity(idText, { home: HOME })
if (!idCheck.ok) die(3, 'identity.json 不认：' + JSON.stringify(idCheck.problems))
if (withBridge) {
  const CB = await depOf(BRIDGE_PKG, bridgeInst, '@mochi-fish/config')
  const idB = CB.parseIdentity(idText, { home: HOME })
  if (!idB.ok) die(3, '桥装着的 @mochi-fish/config 不认 identity.json：' + JSON.stringify(idB.problems))
  const bv = CB.bridgeView(idB, { argv: [], env: {} })
  if (!bv.ok) die(3, '桥不认这份身份配置（' + bv.why + '）：主人的称呼、她的名字要是桥认得的叫法，见 @mochi-fish/config 的 SCHEMA.md「叫法的规矩」')
  for (const [k, name] of [['owner.displayName', 'FISH_OWNER_NAME'], ['companion.name', 'FISH_COMPANION_NAME']]) {
    if (bv.notes?.includes(k)) process.stderr.write(`fish-install-config: 桥用不上 ${name} 这个叫法，桥写的字里先用缺省的，别处照用（见 SCHEMA.md「叫法的规矩」）\n`)
  }
}

const fishCfg = readTpl('fish/dsh-fish.config.json')
try { JSON.parse(fishCfg) } catch { die(3, 'dsh-fish.config.json 不是 JSON') }
const debounce = readTpl('bridge/debounce.json')
try { JSON.parse(debounce) } catch { die(3, 'debounce.json 不是 JSON') }

// ---------------------------------------------------------------- 写
const results = []
function land (file, body, mode) {
  const tmpf = `${file}.new-${process.pid}`
  const fd = fs.openSync(tmpf, 'wx', mode)
  try { fs.writeSync(fd, body); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmpf, file)
  if (fs.readFileSync(file, 'utf8') !== body) die(4, `${file} 读回不对`)
}
function managed (file, body, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  let before = null
  try { before = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') die(4, `${file}: ${e.code}`) }
  if (before === body) { results.push({ file, sha256: sha(body), action: 'same' }); return }
  if (before !== null) fs.copyFileSync(file, `${file}.bak-${STAMP}`, fs.constants.COPYFILE_EXCL)
  land(file, body, mode)
  results.push({ file, sha256: sha(body), action: before === null ? 'new' : 'replaced' })
}
function seed (file, body, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  if (fs.existsSync(file)) { results.push({ file, sha256: sha(fs.readFileSync(file)), action: 'kept' }); return }
  land(file, body, mode)
  results.push({ file, sha256: sha(body), action: 'new' })
}

try {
  const patchFile = path.join(P, 'cordis.patch.yml')
  const fromInit = path.join(P, 'cordis.patch.yml.from-init')
  if (fs.existsSync(patchFile) && !fs.existsSync(fromInit)) fs.copyFileSync(patchFile, fromInit, fs.constants.COPYFILE_EXCL)
  managed(patchFile, patchText)
  managed(path.join(HOME, '.config', 'trillion-context', 'trillion-context.json'), bcText)
  managed(path.join(HOME, '.config', 'trillion-context', 'packs', 'fish.json'), pack)
  managed(ID_FILE, idText)
  seed(path.join(HOME, '.dsh-fish', 'config.json'), fishCfg)
  if (withBridge) seed(path.join(HOME, '.dsh', 'fish-bridge', 'local-bridge.debounce.json'), debounce)
} catch (e) { die(4, '写失败：' + (e.code ?? e.message)) }

// ---------------------------------------------------------------- 证据账的根
const ROOT = path.join(HOME, '.dsh-fish-ledger')
let ledger = 'kept'
if (!fs.existsSync(ROOT)) {
  const now = new Date().toISOString()
  const gateTpl = readTpl('ledger/gate.json.tmpl')
  const gate = gateTpl.replace('"__AT__"', JSON.stringify(now)).replace('"__FISH_GATE_MODE__"', JSON.stringify(V.gateMode))
  leftover(gate, 'gate.json')
  const g0 = Aud.gateConfig(gate, { why: 'live' })
  if (g0.mode !== V.gateMode || g0.bad || g0.source !== 'gate.json') die(3, 'gate.json 模板读出来不对')
  const heard = readTpl('ledger/heard-switch.json')
  const lcfg = readTpl('ledger/config.json')
  const saltHex = crypto.randomBytes(32).toString('hex')
  const pseudo = Core.pseudoId(Buffer.from(saltHex, 'hex'), 'qq:private', V.ownerQQ)
  if (!/^h[0-9a-f]{16}$/.test(pseudo ?? '')) die(4, 'pseudoId 算不出来')
  // 证据账的「当地日子」用固定偏移：按容器的 TZ 算现在的偏移
  const tzOffsetMin = -new Date().getTimezoneOffset()
  const meta = { schema: 1, epoch: 1, createdAt: now, tzOffsetMin, by: 'fish-install-config', owner: { qqPrivate: pseudo } }
  try {
    fs.mkdirSync(ROOT, { mode: 0o700 })
    land(path.join(ROOT, 'salt'), saltHex + '\n', 0o400)
    land(path.join(ROOT, 'meta.json'), JSON.stringify(meta) + '\n', 0o600)
    land(path.join(ROOT, 'config.json'), lcfg, 0o600)
    land(path.join(ROOT, 'gate.json'), gate, 0o600)
    land(path.join(ROOT, 'heard-switch.json'), heard, 0o600)
    fs.mkdirSync(path.join(ROOT, 'proxy'), { mode: 0o700 })
    land(path.join(ROOT, 'proxy', 'enabled'), JSON.stringify({ schema: 1, by: 'fish-install-config', at: now }) + '\n', 0o600)
  } catch (e) { die(4, '证据账的根写失败：' + (e.code ?? e.message)) }
  // 读回：全走核心 / audience 自己的读法
  const k2 = Core.loadKey(ROOT)
  const m2 = Core.readMeta(ROOT)
  const g2 = Aud.gateConfig(fs.readFileSync(path.join(ROOT, 'gate.json'), 'utf8'), { why: 'live' })
  if (!k2 || k2.toString('hex') !== saltHex || !m2 || m2.owner.qqPrivate !== pseudo || g2.mode !== V.gateMode || g2.bad) die(4, '证据账的根读回不对')
  ledger = 'new'
}
for (const f of ['gate.json', 'heard-switch.json']) {
  const p = path.join(ROOT, f)
  if (fs.existsSync(p)) results.push({ file: p, sha256: sha(fs.readFileSync(p)), action: ledger === 'new' ? 'new' : 'kept' })
}

const summary = { at: new Date().toISOString(), profile: V.profile, ledgerPlugin: ledgerInst.pkg.version, bridge: withBridge ? 'installed' : 'not-installed', ledger, yamlCheck, files: results.map((r) => ({ ...r, file: r.file.replace(HOME, '~') })) }
fs.writeFileSync(path.join(REC, 'installed.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o644 })
console.log(JSON.stringify(summary))
