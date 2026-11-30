#!/usr/bin/env node
// test-install-config.mjs —— 拿 .env.example 的值，在一个临时家目录里跑 image/bin/fish-install-config.mjs 和 fish-gate.mjs：
//   占位全换掉、JSON 都能解析、身份配置认得、证据账的根建对（盐只读、meta 对、门的档位对）、第二次跑不改东西、
//   参数不对时什么都不写、有桥文件时 cordis.patch.yml 里加上桥那一项、门的档位改得动也拦得住乱改。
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
const LP = path.join(HOME, '.dsh', 'local-plugins')
const LEDGER = path.join(HOME, '.dsh-fish-ledger')
fs.mkdirSync(P, { recursive: true })
fs.writeFileSync(path.join(P, 'package.json'), '{"name":"profile","private":true}\n')
fs.writeFileSync(path.join(P, 'cordis.patch.yml'), '# from init\n')
fs.mkdirSync(path.join(LP, 'fish-ledger'), { recursive: true })
fs.mkdirSync(path.join(LP, 'fish-ledger-core'), { recursive: true })
fs.copyFileSync(path.join(REPO_PKGS, 'fish-ledger', 'index.mjs'), path.join(LP, 'fish-ledger', 'index.mjs'))
fs.copyFileSync(path.join(REPO_PKGS, 'ledger-core', 'ledger-core.mjs'), path.join(LP, 'fish-ledger-core', 'ledger-core.mjs'))
fs.copyFileSync(path.join(REPO_PKGS, 'audience', 'audience.mjs'), path.join(LP, 'fish-ledger-core', 'audience.mjs'))
fs.mkdirSync(path.join(PKGS, 'src'), { recursive: true })
fs.cpSync(path.join(REPO_PKGS, 'fish-pack-zh'), path.join(PKGS, 'src', 'fish-pack-zh'), { recursive: true, filter: (s) => !/[\\/](test|dist|node_modules)$/.test(s) })
fs.cpSync(path.join(REPO_PKGS, 'config'), path.join(PKGS, 'src', 'config'), { recursive: true, filter: (s) => !/[\\/](test|node_modules)$/.test(s) })
fs.mkdirSync(REC)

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

// ---- 第一次 ----
let r = install()
ok(r.status === 0, '第一次放配置退 0', `退 ${r.status} ${(r.stderr || '').slice(0, 300)}`)
if (r.status !== 0) { console.log(`CONFIG ${n - bad}/${n} FAILED=${bad}（第一次就没过，后面的不跑）`); fs.rmSync(ROOT, { recursive: true, force: true }); process.exit(1) }
const patchFile = path.join(P, 'cordis.patch.yml')
const patch = fs.readFileSync(patchFile, 'utf8')
ok(!/__FISH_[A-Z0-9_]+__/.test(patch), 'cordis.patch.yml 里没有剩下的占位')
ok(!patch.includes('@@bridge-entry@@') && !patch.includes('local-bridge'), '没有桥的时候：桥那一项和记号都不在')
ok(patch.includes(`url: "ws://${envEx.FISH_EGRESS_IP}:${envEx.FISH_ONEBOT_WS_PORT}"`), 'OneBot 地址指到转发容器')
ok(patch.includes(`accessToken: ${JSON.stringify(TOKEN)}`), 'OneBot 的口令写进去了（经环境变量来的）')
ok(patch.includes(`adminUsers: ["${envEx.FISH_OWNER_QQ}"]`) && patch.includes('groupAllowFrom: []'), '主人是管理员；缺省一个群都不进')
ok(patch.includes(`name: ${JSON.stringify(path.join(LP, 'fish-ledger', 'index.mjs'))}`), '证据账插件按绝对路径挂上')
ok(patch.includes(`${JSON.stringify(envEx.FISH_MODEL_PROVIDER)}:\n        apiKeyEnv: ${JSON.stringify(envEx.FISH_MODEL_KEY_ENV)}`), '模型路线只写 key 的环境变量名')
ok(patch.includes('maxRequestImages: 300') && patch.includes('defaultPreset: "danger-full-access"'), '图片上限、权限预设是数')
ok(fs.readFileSync(path.join(P, 'cordis.patch.yml.from-init'), 'utf8') === '# from init\n', 'init 建的原样另存了一份')
const bc = readJson(path.join(HOME, '.config', 'billion-context', 'billion-context.json'))
ok(bc.compress.modelContextLimit === Number(envEx.FISH_CONTEXT_LIMIT) && bc.compress.promptPack === 'fish' && bc.compress.acknowledgePromptsRisk === true, 'billion-context.json：窗口是数、接上规则包')
ok(['compressPhilosophy', 'howToCompressRules', 'tier2DistillRules', 'tier3CondenseRules'].every((k) => typeof bc.compress.prompts?.[k] === 'string' && bc.compress.prompts[k].length > 50), '规则包的四段正文在')
ok(JSON.stringify(bc.compress.search.ownerIds) === JSON.stringify([envEx.FISH_OWNER_QQ]) && bc.compress.search.ownerName === envEx.FISH_OWNER_NAME && bc.compress.search.hubs.includes(envEx.FISH_OWNER_NAME), '检索认得主人')
ok(bc.autoUpdate === false && bc.advisoryCheck === false && bc.releaseNotesCheck === false, '压缩代理不自己更新、不出去查')
const pack = readJson(path.join(HOME, '.config', 'billion-context', 'packs', 'fish.json'))
ok(pack.name === 'fish' || pack.id === 'fish' || typeof pack === 'object', '规则包本体是 JSON')
ok(!JSON.stringify(pack).includes('{{owner}}') && JSON.stringify(pack).includes(envEx.FISH_OWNER_NAME), '规则包里称呼换成了主人的称呼')
const C = await import(pathToFileURL(path.join(REPO_PKGS, 'config', 'index.mjs')).href)
const id = C.loadIdentity({ file: path.join(HOME, '.config', 'fish', 'identity.json'), home: HOME })
ok(id.ok && C.speakerOf(id, 'qq', envEx.FISH_OWNER_QQ) === 'owner' && C.speakerOf(id, 'qq', envEx.FISH_BOT_QQ) === 'companion', '身份配置认得主人和她自己', id.why)
ok(C.ownerName(id) === envEx.FISH_OWNER_NAME && C.companionName(id) === envEx.FISH_COMPANION_NAME, '称呼对')
const fishCfg = readJson(path.join(HOME, '.dsh-fish', 'config.json'))
ok(fishCfg.bridge?.port === 0 && fishCfg.observe?.port === 0 && !('at' in fishCfg), 'dsh-fish 的配置：两个口都不开')
// 证据账的根
const saltSt = fs.statSync(path.join(LEDGER, 'salt'))
ok((saltSt.mode & 0o777) === 0o400 && /^[0-9a-f]{64}\n$/.test(fs.readFileSync(path.join(LEDGER, 'salt'), 'utf8')), '盐：64 位十六进制、只读')
const meta = readJson(path.join(LEDGER, 'meta.json'))
ok(meta.schema === 1 && meta.epoch === 1 && /^h[0-9a-f]{16}$/.test(meta.owner?.qqPrivate ?? '') && meta.tzOffsetMin === 0, 'meta.json：主人私聊的假名、时区偏移')
const Core = await import(pathToFileURL(path.join(LP, 'fish-ledger-core', 'ledger-core.mjs')).href)
const Aud = await import(pathToFileURL(path.join(LP, 'fish-ledger-core', 'audience.mjs')).href)
ok(Core.readMeta(LEDGER)?.owner?.qqPrivate === meta.owner.qqPrivate, '核心读得了 meta.json')
const g = Aud.gateConfig(fs.readFileSync(path.join(LEDGER, 'gate.json'), 'utf8'), { why: 'live' })
ok(g.mode === envEx.FISH_GATE_MODE && !g.bad && g.source === 'gate.json' && JSON.stringify(g.allowTools) === '["acp_status"]', '门：档位对、只放 acp_status、没有认不出的键')
ok(readJson(path.join(LEDGER, 'heard-switch.json')).write === false && fs.existsSync(path.join(LEDGER, 'proxy', 'enabled')), 'heard 不写；代理那本账开着')
const inst = readJson(path.join(REC, 'installed.json'))
ok(inst.ledger === 'new' && inst.bridge.startsWith('not-installed') && inst.files.some((f) => f.file.endsWith('cordis.patch.yml') && f.action === 'replaced'), 'installed.json 记了每个文件')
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

// ---- 有桥：加上桥那一项（排在证据账插件前面）、防抖设置只在没有时放 ----
fs.mkdirSync(path.join(PKGS, 'bridge'))
fs.writeFileSync(path.join(PKGS, 'bridge', 'local-bridge.mjs'), 'export const name = "local-bridge"\n')
r = install({ FISH_GROUPS: '20001,20002' })
const patch2 = fs.readFileSync(patchFile, 'utf8')
const iBridge = patch2.indexOf('- id: local-bridge')
ok(r.status === 0 && iBridge > 0 && iBridge < patch2.indexOf('- id: fish-ledger'), '有桥：cordis.patch.yml 里加上桥，排在证据账插件前面', `退 ${r.status} ${(r.stderr || '').slice(0, 300)}`)
ok(fs.existsSync(path.join(LP, 'local-bridge.mjs')) && readJson(path.join(LP, 'local-bridge.debounce.json')).ms === 10000, '桥文件和防抖设置放好了')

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

try { fs.rmSync(ROOT, { recursive: true, force: true }) } catch {}
console.log(`CONFIG ${n - bad}/${n} FAILED=${bad}`)
process.exit(bad ? 1 : 0)
