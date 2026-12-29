#!/usr/bin/env node
// test-install-config.mjs —— 拿 .env.example 的值，在一个临时家目录里跑 image/bin/fish-install-config.mjs 和 fish-gate.mjs：
//   占位全换掉、JSON 都能解析、身份配置认得、证据账的根建对（盐只读、meta 对、门的档位对）、第二次跑不改东西、
//   参数不对时什么都不写、证据账插件没钉 / 没装上 / 依赖的版本不对时什么都不写、压缩代理没钉 / 没装上时什么都不写、钉了桥又装上了时 cordis.patch.yml 里加上桥那一项
//   （身份配置升到 schema 2）、门的档位改得动也拦得住乱改。profile 里的 @mochi-fish 包拿仓库 packages/ 里的摆成 dsh plugin add 装出来的平铺布局。
// 只在 Linux 上跑（脚本按 uid 认人）；不需要 root、不连网。打印 PASS / FAIL，最后一行 CONFIG <过>/<总> FAILED=<n>。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

if (process.platform !== 'linux' || typeof process.getuid !== 'function') { console.log('SKIP test-install-config（只在 Linux 上跑）'); process.exit(0) }
const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEPLOY = path.join(HERE, '..')
const REPO_PKGS = path.join(DEPLOY, '..', '..', 'packages')
const BIN = path.join(DEPLOY, 'image', 'bin')
let n = 0
let bad = 0
const ok = (c, what, d = '') => { n++; if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${what}${d ? ' — ' + d : ''}`) }
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))

// .env.example → 值（和 bin/lib.sh 同一套写法）
const envEx = {}
for (const line of fs.readFileSync(path.join(DEPLOY, '.env.example'), 'utf8').split('\n')) {
  if (/^\s*(#|$)/.test(line)) continue
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
  if (!m) throw new Error('bad .env.example line')
  let v = m[2].trimStart()
  const q = /^'([^']*)'\s*(#.*)?$/.exec(v) || /^"([^"]*)"\s*(#.*)?$/.exec(v)
  v = q ? q[1] : (v.startsWith('#') ? '' : v.replace(/\s+#.*$/, '').trimEnd())
  envEx[m[1]] = v
}

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-cfg-test-'))
const HOME = path.join(ROOT, 'home')
const PKGS = path.join(ROOT, 'pkgs')
const REC = path.join(ROOT, 'rec')
const PROFILE = envEx.FISH_DSH_PROFILE
const P = path.join(HOME, '.dsh', 'profiles', PROFILE)
const NM = path.join(P, 'node_modules')
const LEDGER = path.join(HOME, '.dsh-fish-ledger')
fs.mkdirSync(P, { recursive: true })
fs.writeFileSync(path.join(P, 'package.json'), '{"name":"profile","private":true}\n')
fs.writeFileSync(path.join(P, 'cordis.patch.yml'), '# from init\n')
fs.mkdirSync(path.join(PKGS, 'src'), { recursive: true })
fs.cpSync(path.join(REPO_PKGS, 'fish-pack-zh'), path.join(PKGS, 'src', 'fish-pack-zh'), { recursive: true, filter: (s) => !/[\\/](test|dist|node_modules)$/.test(s) })
fs.mkdirSync(REC)
// 装进 profile 的 @mochi-fish 包（dsh plugin add 装出来的平铺布局）：拿仓库里的包，去掉测试
const pkgOf = (dir) => readJson(path.join(REPO_PKGS, dir, 'package.json'))
const fakeInstall = (dir) => fs.cpSync(path.join(REPO_PKGS, dir), path.join(NM, ...pkgOf(dir).name.split('/')), { recursive: true, filter: (s) => !/[\\/](test|dist|node_modules)$/.test(s) })
const LEDGER_PKG = '@mochi-fish/fish-ledger'
const LEDGER_V = pkgOf('fish-ledger').version
const CONFIG_V = pkgOf('config').version
const BRIDGE_PKG = '@mochi-fish/fish-bridge'
// bin/fetch-pkgs.sh 写的 manifest.json（schema 2）
const PIN_FISH = { name: '@ssamurias/dsh-fish', version: '1.0.0', tgz: 'dsh-fish-1.0.0.tgz', sha256: '0'.repeat(64), url: 'https://example.invalid/x.tgz' }
const PIN_LEDGER = { name: LEDGER_PKG, version: LEDGER_V, tgz: `fish-ledger-${LEDGER_V}.tgz`, sha256: '2'.repeat(64), url: 'https://example.invalid/z.tgz' }
// 压缩代理 trillion-context（billion-context 的 fork）：装进 profile 的只摆一个 package.json（install-config 只核版本）
const PROXY_PKG = '@mochi-fish/trillion-context'
const PIN_PROXY = { name: PROXY_PKG, version: '1.0.0', tgz: 'trillion-context-1.0.0.tgz', sha256: '3'.repeat(64), url: 'https://example.invalid/p.tgz' }
const writeManifest = (plugins, schema = 2) => fs.writeFileSync(path.join(PKGS, 'manifest.json'), JSON.stringify({ schema, at: '2030-01-01T00:00:00Z', plugins }, null, 2) + '\n')

const TOKEN = 'test-token-' + crypto.randomBytes(6).toString('hex')
const baseEnv = () => {
  const e = { PATH: process.env.PATH, HOME, TZ: 'UTC' }
  for (const k of Object.keys(envEx)) if (k.startsWith('FISH_')) e[k] = envEx[k]
  // 下面这几个盖掉 .env.example 的值：按本机的 uid、临时家目录跑
  return { ...e, FISH_UID: String(process.getuid()), FISH_EXPECT_HOME: HOME,
    FISH_CFG_DIR: path.join(DEPLOY, 'config'), FISH_PKGS_DIR: PKGS, FISH_RECORDS_DIR: REC, FISH_ONEBOT_TOKEN: TOKEN }
}
const install = (over = {}) => spawnSync(process.execPath, [path.join(BIN, 'fish-install-config.mjs')], { env: { ...baseEnv(), ...over }, encoding: 'utf8', timeout: 60000 })
const gate = (...args) => spawnSync(process.execPath, [path.join(BIN, 'fish-gate.mjs'), ...args], { env: { ...baseEnv(), FISH_RECORDS_DIR: REC }, encoding: 'utf8', timeout: 30000 })

// ---- 证据账插件不在：什么都不写 ----
const untouched = () => fs.readFileSync(path.join(P, 'cordis.patch.yml'), 'utf8') === '# from init\n' && !fs.existsSync(path.join(HOME, '.config')) && !fs.existsSync(LEDGER)
writeManifest([PIN_FISH])
let r = install()
ok(r.status === 2 && untouched(), '没钉证据账插件（pins.txt 里那行注释着）：退 2、什么都不写', `退 ${r.status}`)
writeManifest([PIN_PROXY, PIN_FISH, PIN_LEDGER], 1)
r = install()
ok(r.status === 2 && untouched(), 'manifest 是旧的 schema 1：退 2、什么都不写', `退 ${r.status}`)
writeManifest([PIN_PROXY, PIN_FISH, PIN_LEDGER])
r = install()
ok(r.status === 2 && untouched(), '钉了证据账插件、profile 里没装上：退 2、什么都不写', `退 ${r.status}`)
for (const d of ['fish-ledger', 'config', 'ledger-core']) fakeInstall(d)
fs.mkdirSync(path.join(NM, '@mochi-fish', 'audience'), { recursive: true })
fs.writeFileSync(path.join(NM, '@mochi-fish', 'audience', 'package.json'), JSON.stringify({ ...pkgOf('audience'), version: '1.3.0' }) + '\n')
fs.copyFileSync(path.join(REPO_PKGS, 'audience', 'audience.mjs'), path.join(NM, '@mochi-fish', 'audience', 'audience.mjs'))
// ---- 压缩代理没钉 / 没装上：什么都不写（证据账插件这时已经装上，核到代理这一步）----
writeManifest([PIN_FISH, PIN_LEDGER])
r = install()
ok(r.status === 2 && untouched() && /trillion-context/.test(r.stderr || ''), '没钉压缩代理（pins.txt 里那行注释着）：退 2、说明原因、什么都不写', `退 ${r.status}`)
writeManifest([PIN_PROXY, PIN_FISH, PIN_LEDGER])
r = install()
ok(r.status === 2 && untouched(), '钉了压缩代理、profile 里没装上：退 2、什么都不写', `退 ${r.status}`)
fs.mkdirSync(path.join(NM, '@mochi-fish', 'trillion-context'), { recursive: true })
fs.writeFileSync(path.join(NM, '@mochi-fish', 'trillion-context', 'package.json'), JSON.stringify({ name: PROXY_PKG, version: PIN_PROXY.version }) + '\n')
r = install()
ok(r.status === 2 && untouched(), '证据账插件装着的 audience 版本和它钉的不一样：退 2、什么都不写', `退 ${r.status} ${(r.stderr || '').slice(0, 200)}`)
fs.rmSync(path.join(NM, '@mochi-fish', 'audience'), { recursive: true, force: true })
fakeInstall('audience')

// ---- 第一次 ----
r = install()
ok(r.status === 0, '第一次放配置退 0', `退 ${r.status} ${(r.stderr || '').slice(0, 300)}`)
if (r.status !== 0) { console.log(`CONFIG ${n - bad}/${n} FAILED=${bad}（第一次就没过，后面的不跑）`); fs.rmSync(ROOT, { recursive: true, force: true }); process.exit(1) }
const patchFile = path.join(P, 'cordis.patch.yml')
const patch = fs.readFileSync(patchFile, 'utf8')
ok(!/__FISH_[A-Z0-9_]+__/.test(patch), 'cordis.patch.yml 里没有剩下的占位')
ok(!patch.includes('@@bridge-entry@@') && !patch.includes('id: fish-bridge') && !patch.includes('name: "@mochi-fish/fish-bridge"') && !/^- insert:/m.test(patch), '没有桥的时候：桥那一项、记号、insert 都不在')
ok(patch.includes(`url: "ws://${envEx.FISH_EGRESS_IP}:${envEx.FISH_ONEBOT_WS_PORT}"`), 'OneBot 地址指到转发容器')
ok(patch.includes(`accessToken: ${JSON.stringify(TOKEN)}`), 'OneBot 的口令写进去了（经环境变量来的）')
ok(patch.includes(`adminUsers: ["${envEx.FISH_OWNER_QQ}"]`) && patch.includes('groupAllowFrom: []'), '主人是管理员；缺省一个群都不进')
ok(!patch.includes('id: fish-ledger') && !patch.includes('local-plugins'), '证据账插件不写进 cordis.patch.yml（它的 bundle 自己挂）')
ok(patch.includes(`${JSON.stringify(envEx.FISH_MODEL_PROVIDER)}:\n        apiKeyEnv: ${JSON.stringify(envEx.FISH_MODEL_KEY_ENV)}`), '模型路线只写 key 的环境变量名')
ok(patch.includes('maxRequestImages: 300') && patch.includes('defaultPreset: "danger-full-access"'), '图片上限、权限预设是数')
ok(fs.readFileSync(path.join(P, 'cordis.patch.yml.from-init'), 'utf8') === '# from init\n', 'init 建的原样另存了一份')
const bc = readJson(path.join(HOME, '.config', 'trillion-context', 'trillion-context.json'))
ok(!fs.existsSync(path.join(HOME, '.config', 'billion-context')), '不建旧名字的 ~/.config/billion-context')
ok(bc.compress.modelContextLimit === Number(envEx.FISH_CONTEXT_LIMIT) && bc.compress.promptPack === 'fish' && bc.compress.acknowledgePromptsRisk === true, 'trillion-context.json：窗口是数、接上规则包')
ok(['compressPhilosophy', 'howToCompressRules', 'tier2DistillRules', 'tier3CondenseRules'].every((k) => typeof bc.compress.prompts?.[k] === 'string' && bc.compress.prompts[k].length > 50), '规则包的四段正文在')
ok(JSON.stringify(bc.compress.search.ownerIds) === JSON.stringify([envEx.FISH_OWNER_QQ]) && bc.compress.search.ownerName === envEx.FISH_OWNER_NAME && bc.compress.search.hubs.includes(envEx.FISH_OWNER_NAME), '检索认得主人')
ok(bc.autoUpdate === false && bc.advisoryCheck === false && bc.releaseNotesCheck === false, '压缩代理不自己更新、不出去查')
const pack = readJson(path.join(HOME, '.config', 'trillion-context', 'packs', 'fish.json'))
ok(pack.name === 'fish' || pack.id === 'fish' || typeof pack === 'object', '规则包本体是 JSON')
ok(!JSON.stringify(pack).includes('{{owner}}') && JSON.stringify(pack).includes(envEx.FISH_OWNER_NAME), '规则包里称呼换成了主人的称呼')
const C = await import(pathToFileURL(path.join(REPO_PKGS, 'config', 'index.mjs')).href)
const id = C.loadIdentity({ file: path.join(HOME, '.config', 'fish', 'identity.json'), home: HOME })
ok(id.ok && C.speakerOf(id, 'qq', envEx.FISH_OWNER_QQ) === 'owner' && C.speakerOf(id, 'qq', envEx.FISH_BOT_QQ) === 'companion', '身份配置认得主人和她自己', id.why)
ok(C.ownerName(id) === envEx.FISH_OWNER_NAME && C.companionName(id) === envEx.FISH_COMPANION_NAME, '称呼对')
ok(id.schema === 1 && id.bridge === null && !fs.existsSync(path.join(HOME, '.dsh', 'fish-bridge')), '没有桥的时候：身份配置是 schema 1、不建桥的状态目录')
const fishCfg = readJson(path.join(HOME, '.dsh-fish', 'config.json'))
ok(fishCfg.bridge?.port === 0 && fishCfg.observe?.port === 0 && !('at' in fishCfg), 'dsh-fish 的配置：两个口都不开')
// 证据账的根
const saltSt = fs.statSync(path.join(LEDGER, 'salt'))
ok((saltSt.mode & 0o777) === 0o400 && /^[0-9a-f]{64}\n$/.test(fs.readFileSync(path.join(LEDGER, 'salt'), 'utf8')), '盐：64 位十六进制、只读')
const meta = readJson(path.join(LEDGER, 'meta.json'))
ok(meta.schema === 1 && meta.epoch === 1 && /^h[0-9a-f]{16}$/.test(meta.owner?.qqPrivate ?? '') && meta.tzOffsetMin === 0, 'meta.json：主人私聊的假名、时区偏移')
const Core = await import(pathToFileURL(path.join(NM, '@mochi-fish', 'ledger-core', 'ledger-core.mjs')).href)
const Aud = await import(pathToFileURL(path.join(NM, '@mochi-fish', 'audience', 'audience.mjs')).href)
ok(Core.readMeta(LEDGER)?.owner?.qqPrivate === meta.owner.qqPrivate, '核心读得了 meta.json')
const g = Aud.gateConfig(fs.readFileSync(path.join(LEDGER, 'gate.json'), 'utf8'), { why: 'live' })
ok(g.mode === envEx.FISH_GATE_MODE && !g.bad && g.source === 'gate.json' && JSON.stringify(g.allowTools) === '["acp_status"]', '门：档位对、只放 acp_status、没有认不出的键')
ok(readJson(path.join(LEDGER, 'heard-switch.json')).write === false && fs.existsSync(path.join(LEDGER, 'proxy', 'enabled')), 'heard 不写；代理那本账开着')
const inst = readJson(path.join(REC, 'installed.json'))
ok(inst.ledger === 'new' && inst.ledgerPlugin === LEDGER_V && inst.bridge.startsWith('not-installed') && inst.files.some((f) => f.file.endsWith('cordis.patch.yml') && f.action === 'replaced'), 'installed.json 记了每个文件、证据账插件的版本')
ok(!JSON.stringify(inst).includes(TOKEN) && !(r.stdout + r.stderr).includes(TOKEN), '记录和输出里没有口令')

// ---- 第二次：不改东西 ----
const before = { patch: sha(patchFile), salt: sha(path.join(LEDGER, 'salt')), gate: sha(path.join(LEDGER, 'gate.json')) }
r = install()
const inst2 = readJson(path.join(REC, 'installed.json'))
ok(r.status === 0 && inst2.ledger === 'kept' && inst2.files.filter((f) => !f.file.includes('.dsh-fish-ledger')).every((f) => f.action === 'same' || f.action === 'kept'), '第二次：全是 same / kept')
ok(sha(patchFile) === before.patch && sha(path.join(LEDGER, 'salt')) === before.salt && sha(path.join(LEDGER, 'gate.json')) === before.gate, '第二次：文件一个字节都没变，盐没换')

// ---- 参数不对：什么都不写 ----
for (const [what, over] of [
  ['主人和她是同一个号', { FISH_BOT_QQ: envEx.FISH_OWNER_QQ }],
  ['称呼里带「她」', { FISH_OWNER_NAME: '她' }],
  ['群号写法不对', { FISH_GROUPS: '12a' }],
  ['没有口令', { FISH_ONEBOT_TOKEN: '' }],
  ['私聊策略不认', { FISH_DM_POLICY: 'everyone' }],
  ['私聊白名单里的号写法不对', { FISH_DM_POLICY: 'allowlist', FISH_DM_ALLOW: '1x' }],
]) {
  r = install(over)
  ok(r.status === 1 && sha(patchFile) === before.patch, `参数不对退 1、什么都不写：${what}`, `退 ${r.status}`)
}

// ---- 改了 .env 的值：受管的文件换掉、旧的留备份 ----
r = install({ FISH_GROUPS: '20001,20002' })
ok(r.status === 0 && fs.readFileSync(patchFile, 'utf8').includes('groupAllowFrom: ["20001","20002"]'), '改群：cordis.patch.yml 换了')
ok(fs.readdirSync(P).some((f) => f.startsWith('cordis.patch.yml.bak-')), '换之前的留了备份')
// 私聊白名单：dsh-onebot-qq 的 allowlist 只认 allowFrom，主人要总在里面
r = install({ FISH_DM_POLICY: 'allowlist', FISH_DM_ALLOW: '10002' })
ok(r.status === 0 && fs.readFileSync(patchFile, 'utf8').includes(`allowFrom: ${JSON.stringify([envEx.FISH_OWNER_QQ, '10002'])}`), '私聊白名单：主人总在 allowFrom 里')
r = install({ FISH_DM_POLICY: 'allowlist', FISH_DM_ALLOW: '' })
ok(r.status === 0 && fs.readFileSync(patchFile, 'utf8').includes(`allowFrom: ${JSON.stringify([envEx.FISH_OWNER_QQ])}`), '私聊白名单没写号：只有主人')

// ---- 有桥：manifest 钉了、profile 里也装上了，才加上桥那一项、身份配置升到 schema 2、防抖设置只在没有时放 ----
const idFile = path.join(HOME, '.config', 'fish', 'identity.json')
const BSTATE = path.join(HOME, '.dsh', 'fish-bridge')
writeManifest([PIN_PROXY, PIN_FISH, PIN_LEDGER, { name: BRIDGE_PKG, version: '0.1.0', tgz: 'fish-bridge-0.1.0.tgz', sha256: '1'.repeat(64), url: 'https://example.invalid/y.tgz' }])
let before2 = { patch: sha(patchFile), id: sha(idFile) }
r = install({ FISH_GROUPS: '20001,20002' })
ok(r.status === 2 && sha(patchFile) === before2.patch && sha(idFile) === before2.id && !fs.existsSync(BSTATE), '钉了桥、profile 里没装上：退 2、什么都不写', `退 ${r.status}`)
const BPKG = path.join(NM, '@mochi-fish', 'fish-bridge')
fs.mkdirSync(BPKG, { recursive: true })
const writeBridgePkg = (cfgV) => fs.writeFileSync(path.join(BPKG, 'package.json'), JSON.stringify({ name: BRIDGE_PKG, version: '0.1.0', type: 'module', dependencies: { '@mochi-fish/config': cfgV } }) + '\n')
writeBridgePkg('0.1.0')
r = install({ FISH_GROUPS: '20001,20002' })
ok(r.status === 2 && sha(patchFile) === before2.patch && sha(idFile) === before2.id && !fs.existsSync(BSTATE), '桥钉的 config 版本和装着的不一样：退 2、什么都不写', `退 ${r.status}`)
writeBridgePkg(CONFIG_V)
// 0.3.0 以前的桥带的 config：称呼用不上就整份不认。拿一个只把 notes 变回 ok: false 的替身顶它
const OLDC = path.join(BPKG, 'node_modules', '@mochi-fish', 'config')
fs.mkdirSync(OLDC, { recursive: true })
fs.writeFileSync(path.join(OLDC, 'package.json'), JSON.stringify({ name: '@mochi-fish/config', version: CONFIG_V, type: 'module', exports: { '.': './index.mjs', './package.json': './package.json' } }) + '\n')
fs.writeFileSync(path.join(OLDC, 'index.mjs'), `import * as C from ${JSON.stringify(pathToFileURL(path.join(NM, '@mochi-fish', 'config', 'index.mjs')).href)}
export const parseIdentity = C.parseIdentity
export const bridgeView = (...a) => { const v = C.bridgeView(...a); return v.notes.length > 0 ? { ok: false, why: v.notes[0] } : v }
`)
r = install({ FISH_GROUPS: '20001,20002', FISH_OWNER_NAME: '小·明' })
ok(r.status === 3 && sha(patchFile) === before2.patch && sha(idFile) === before2.id && !fs.existsSync(BSTATE), '有旧桥、主人的称呼桥不认（带标点）：退 3、什么都不写', `退 ${r.status}`)
fs.rmSync(path.join(BPKG, 'node_modules'), { recursive: true })
r = install({ FISH_GROUPS: '20001,20002', FISH_OWNER_NAME: '小·明' })
ok(r.status === 0 && /桥用不上 FISH_OWNER_NAME/.test(r.stderr) && !/FISH_COMPANION_NAME/.test(r.stderr) && C.loadIdentity({ file: idFile, home: HOME }).owner?.displayName === '小·明', '有新桥、主人的称呼桥用不上：照样装，说一句先用缺省叫法', `退 ${r.status}`)
r = install({ FISH_GROUPS: '20001,20002', FISH_OWNER_NAME: '主人的名字超过八个字' })
ok(r.status === 0 && !/桥用不上/.test(r.stderr), '有新桥、称呼有十个字：认，不用说什么', `退 ${r.status}`)
fs.rmSync(BSTATE, { recursive: true }) // 上面两次已经装过一遍，下面从没有状态目录开始核
r = install({ FISH_GROUPS: '20001,20002' })
const patch2 = fs.readFileSync(patchFile, 'utf8')
ok(r.status === 0 && patch2.includes(`\n- insert:\n    - id: fish-bridge\n      name: "${BRIDGE_PKG}"\n      config:\n        identityFile: ${JSON.stringify(idFile)}\n`), '有桥：加上桥那一项 insert（按包名挂，config 只写身份配置的路径）', `退 ${r.status} ${(r.stderr || '').slice(0, 300)}`)
ok(!patch2.includes('@@bridge-entry@@') && !patch2.includes('id: fish-ledger') && (patch2.match(/^- insert:/gm) ?? []).length === 1, '有桥：记号换掉了，只有桥这一项 insert，证据账插件照旧不写')
const id2 = C.loadIdentity({ file: idFile, home: HOME })
const bv = C.bridgeView(id2, { argv: [], env: {} })
ok(id2.ok && id2.schema === 2 && bv.ok && bv.profile === PROFILE && bv.ownerQq === envEx.FISH_OWNER_QQ, '身份配置升到 schema 2、写上 profile，桥认得主人', bv.why)
ok(readJson(path.join(BSTATE, 'local-bridge.debounce.json')).ms === 10000 && (fs.statSync(BSTATE).mode & 0o777) === 0o700, '防抖设置放在桥的状态目录里（目录只有她能进）')
ok(!fs.existsSync(path.join(HOME, '.dsh', 'local-plugins')) && readJson(path.join(REC, 'installed.json')).bridge === 'installed', '不建 local-plugins；installed.json 记了装了桥')
fs.writeFileSync(path.join(BSTATE, 'local-bridge.debounce.json'), '{"ms":0}\n')
r = install({ FISH_GROUPS: '20001,20002' })
ok(r.status === 0 && readJson(path.join(BSTATE, 'local-bridge.debounce.json')).ms === 0 && readJson(path.join(REC, 'installed.json')).files.every((f) => f.action === 'same' || f.action === 'kept'), '再跑一次：防抖设置是她的了、不盖；别的都是 same / kept')

// ---- 门 ----
r = gate('--show')
ok(r.status === 0 && JSON.parse(r.stdout).mode === envEx.FISH_GATE_MODE, 'gate --show')
r = gate('--mode', 'audit')
ok(r.status === 0 && Aud.gateConfig(fs.readFileSync(path.join(LEDGER, 'gate.json'), 'utf8'), { why: 'live' }).mode === 'audit', 'gate --mode audit 改得动')
ok(fs.readdirSync(LEDGER).some((f) => f.startsWith('gate.json.bak-')), '改门之前留了备份')
r = gate('--allow-tools', 'web_fetch')
ok(r.status === 1, '放行的工具里没有 acp_status：拒')
r = gate('--mode', 'loose')
ok(r.status === 1, '不认的档位：拒')
r = gate('--mode', 'enforce', '--allow-tools', 'acp_status,web_fetch')
const g2 = Aud.gateConfig(fs.readFileSync(path.join(LEDGER, 'gate.json'), 'utf8'), { why: 'live' })
ok(r.status === 0 && g2.mode === 'enforce' && g2.allowTools.includes('web_fetch') && !g2.bad, '切回 enforce、放开 web_fetch（同一秒里连改两次也行）', `退 ${r.status} ${(r.stderr || '').slice(0, 200)}`)
const gateBefore = sha(path.join(LEDGER, 'gate.json'))
fs.renameSync(path.join(NM, '@mochi-fish', 'fish-ledger'), path.join(NM, '@mochi-fish', 'fish-ledger.away'))
r = gate('--mode', 'audit')
ok(r.status === 2 && sha(path.join(LEDGER, 'gate.json')) === gateBefore, 'profile 里没有证据账插件（载不了它的 audience）：退 2、门不动', `退 ${r.status}`)
fs.renameSync(path.join(NM, '@mochi-fish', 'fish-ledger.away'), path.join(NM, '@mochi-fish', 'fish-ledger'))

try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {}
console.log(`CONFIG ${n - bad}/${n} FAILED=${bad}`)
process.exit(bad ? 1 : 0)
