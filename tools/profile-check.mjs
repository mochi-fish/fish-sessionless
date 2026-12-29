// 只检查 DSH 已知的鱼类插件。按 bundle → profile → 全局补丁顺序读，
// 不加载插件，不执行 !!js，不打印配置值、用户路径或解析器的原始错误。
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import yaml from 'js-yaml'
import semver from 'semver'
import { bridgeView, fishHomeDir, ledgerRootOf, loadIdentity } from '../packages/config/index.mjs'
import { loadKey, ownerMatches, readMeta } from '../packages/ledger-core/ledger-core.mjs'

const fish = 'dsh-fish'
const bridge = 'fish-bridge'
const ledger = 'fish-ledger'
const tc = 'trillion-context'
const bc = 'billion-context'
const gate = tc + '-compaction-gate'
const oldGate = 'bili-compaction-gate'
const policies = new Map([['trillionBasicCompactionPolicy', gate], ['biliBasicCompactionPolicy', oldGate]])
const oldIds = new Map([['local-bridge', bridge], ['bili-native', bc]])
const plugins = new Map([
  ['@ssamurias/dsh-fish', fish], [fish, fish],
  ['@mochi-fish/fish-bridge', bridge], ['@mochi-fish/fish-ledger', ledger],
  ['@mochi-fish/trillion-context', tc], [bc, bc]
])
const schema = yaml.JSON_SCHEMA.extend(new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: () => null }))
const home = homedir()
const env = process.env
const dsh = env.DSH_HOME || join(home, '.dsh')
const note = text => console.log('提示  ' + text)
const conflict = text => { process.exitCode = 1; console.log('需处理  ' + text) }
let reading = '参数（--profile 名字、--dsh-version 宿主版本）'

function json (path, label) {
  reading = label
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function check (profile, version) {
  if (!/^[\w-][\w.-]*$/.test(profile) || (version && !semver.valid(version))) throw Error()
  const dir = join(dsh, 'profiles', profile)
  const pkg = json(join(dir, 'package.json'), 'profile 的 package.json，请核对 DSH_HOME 和 --profile')
  const bundles = pkg.dsh?.profile?.bundles ?? []
  const installed = new Map()
  const presets = new Map()
  const rows = []
  const patch = (file, label) => {
    reading = label
    const patches = yaml.load(readFileSync(file, 'utf8'), { schema }) ?? []
    if (!Array.isArray(patches)) throw Error()
    for (const p of patches) {
      if (p.insert) {
        if (!Array.isArray(p.insert)) throw Error()
        for (const row of p.insert) {
          const kind = plugins.get(row.name) ?? oldIds.get(row.id) ?? row.id
          if (![fish, bridge, ledger, tc, bc, gate, oldGate].includes(kind)) continue
          // 同一个 id 插两次，宿主只挂后写的那条（桥以前要手写 insert，升级后留着就是这样）。dsh-fish 新旧两个包名同装的照旧提醒。
          const same = rows.findIndex(r => r.id && r.id === row.id && (r.name === row.name || kind !== fish))
          if (same >= 0) rows.splice(same, 1)
          rows.push({ ...row, kind })
        }
      } else if (p.id) {
        // DSH 整项替换 inject。后续全局补丁也可能把前面丢掉的依赖补回来。
        if (p.id.startsWith('preset-') && Array.isArray(p.inject)) {
          const deps = p.inject.filter(key => policies.has(key))
          if (deps.length || presets.has(p.id)) presets.set(p.id, deps)
        }
        // 现有 id 上的 config 整项替换。没有 insert 的补丁不会凭空启用插件。
        const row = rows.findLast(r => r.id === p.id)
        if (row && (!p.name || row.name === p.name)) {
          if ('disabled' in p) row.disabled = p.disabled
          if ('config' in p) row.config = p.config
        }
      }
    }
  }
  const approvals = join(dir, 'compatibility.json')
  const exemptions = version && existsSync(approvals) ? json(approvals, 'profile 的 compatibility.json') : {}
  const exact = v => typeof v === 'string' && semver.valid(v) === v.split('+')[0]
  const declared = new Set([...bundles, ...Object.keys(pkg.dependencies ?? {})])
  for (const name of declared) {
    const kind = plugins.get(name)
    if (!kind) continue
    const base = join(dir, 'node_modules', name)
    const file = join(base, 'package.json')
    if (!existsSync(file)) {
      conflict(name + ' 在 profile 里，安装副本却不在。请核对链接或在这个 profile 重新安装。')
      continue
    }
    const manifest = json(file, name + ' 的 package.json')
    installed.set(name, manifest)
    if (name === fish) note('检测到旧包名 dsh-fish。换到 @ssamurias/dsh-fish 前，先保存原安装包并核对本地改动，避免两个入口同时启用。')
    if (!bundles.includes(name)) continue
    const layers = manifest.dsh?.bundle?.patch
    for (const layer of [layers ?? []].flat()) {
      const file = resolve(base, layer)
      if (!file.startsWith(resolve(base) + sep)) throw Error()
      patch(file, name + ' 的 bundle 补丁')
    }
  }
  for (const [root, label] of [[dir, 'profile'], [dsh, '全局']]) {
    const file = join(root, 'cordis.patch.yml')
    if (existsSync(file)) patch(file, label + ' cordis.patch.yml')
  }
  // 宿主先检查 bundle。手写入口等全局补丁生效后再按包名确认。
  for (const [name, manifest] of installed) {
    if (!bundles.includes(name) && !rows.some(r => r.name === name && r.disabled !== true)) continue
    const range = manifest.engines?.dsh
    if (version && range !== undefined && !(range.trim() && semver.satisfies(version, range, { includePrerelease: true }))) {
      const allowed = exemptions?.[manifest.name + '@' + manifest.version]
      if (exact(manifest.version) && Array.isArray(allowed) && allowed.every(exact) && allowed.includes(version)) {
        note(name + ' 超出 engines.dsh，但这对版本已有精确豁免。升级任一方后需要重新核对。')
      } else conflict(name + ' 的 engines.dsh 不包含本次宿主，可能被跳过。请更新对应插件并检查实际安装副本。')
    }
  }
  /** 装的那份是不是到了这个版本。本地路径装的看不出版本，当成新的 */
  const since = (k, least) => {
    const names = rows.filter(r => r.kind === k && r.disabled !== true).map(r => r.name)
    const version = semver.valid(installed.get(names.find(name => installed.has(name)))?.version)
    return !version || semver.gte(version, least)
  }
  const active = new Map()
  for (const k of [fish, bridge, ledger, tc, bc, gate, oldGate]) {
    const matches = rows.filter(r => r.kind === k)
    const live = matches.filter(r => r.disabled !== true)
    for (const { name } of live) {
      if (plugins.has(name) && !declared.has(name) && !existsSync(join(dir, 'node_modules', name, 'package.json'))) {
        conflict(name + ' 仍在补丁中启用，但此 profile 找不到安装副本。请核对全局补丁，停用旧入口或补装所选包。')
      }
    }
    if (live.length > 1) conflict(k + ' 重复启用。保留一个入口，核对旧路径和新包，别删数据。')
    if (live.length) active.set(k, live[0].config ?? {})
    if (k === gate || k === oldGate || (k === bc && !matches.length && !installed.has(k))) continue
    const entries = live.length ? live : matches
    const names = entries.length ? entries.map(r => r.name) : [...installed.keys()].filter(name => plugins.get(name) === k)
    const state = live.length ? '声明启用' : matches.length ? '已停用' : names.length ? '仅安装' : '未选'
    const release = names.length === 1 && semver.valid(installed.get(names[0])?.version)
    console.log(k.padEnd(18) + state + (release ? '  ' + release : ''))
    if (state === '仅安装') note(k + (k === bridge && !installed.get(names[0])?.dsh?.bundle?.patch
      ? ' 这一版要手动 insert 才会加载。更新到 0.3.0 或更新，装上就会自己加载。'
      : ' 没有启用入口，想用时核对本 profile 的 dsh.profile.bundles。'))
  }
  if ((active.has(tc) || active.has(gate)) && (active.has(bc) || active.has(oldGate))) {
    conflict('压缩插件冲突。单独停用主插件会留下 gate，请移走旧的整个 bundle 和手写入口。另一套放在单独的 profile。')
  }
  const dependencies = [...presets.values()]
  if (dependencies.some(list => !list.length)) conflict('补丁覆盖了预设的压缩依赖。核对 profile 和全局的 inject，保留所选 bundle 提供的依赖。')
  for (const [name, id] of policies) {
    if (!active.has(id) && (rows.some(r => r.kind === id) || dependencies.some(list => list.includes(name)))) {
      conflict(id + ' 没有启用，预设可能一直等待。请恢复 gate，卸载时移除整个 bundle 和残留的 inject。')
    }
  }
  if (active.has(bridge) && !active.has(fish)) note('桥没有配套的 dsh-fish，不能替她建家。')
  if (active.has(bridge) && !active.has(ledger)) note('没有启用 fish-ledger。混合不同读者前先核对受众门和账本。')
  let root
  if (active.has(fish) && (active.has(tc) || active.has(bridge) || active.has(ledger))) {
    const pointer = env.DSH_FISH_LOCATION || join(home, '.dsh-fish-location.json')
    root = active.get(fish).root || env.DSH_FISH_HOME
    if (!root && existsSync(pointer)) {
      root = json(pointer, 'dsh-fish 数据目录指针').root
      if (!root || !isAbsolute(root)) throw Error()
    }
    root ||= join(home, '.dsh-fish')
    if (active.has(bridge)) {
      // 桥 0.3.0 起没写 fishHome 就跟着搬家指针走，以前的只认 DSH_FISH_HOME 和缺省位置
      const dir = active.get(bridge).fishHome || join(since(bridge, '0.3.0') ? fishHomeDir() : env.DSH_FISH_HOME || join(home, '.dsh-fish'), 'home')
      if (relative(canonical(dir), canonical(join(root, 'home')))) conflict('桥的 fishHome 与 dsh-fish 当前的 home 不一致。迁移后请让两边使用同一份数据。')
    }
    const file = join(root, 'config.json')
    const tools = existsSync(file) ? json(file, 'dsh-fish config.json').tools : null
    // dsh-fish 1.4.7 起能问插件要工具名，会答的插件不用手填名单；这个开关缺省是关的，明确打开了才算
    const asks = since(fish, '1.4.7') && tools?.fromPlugins === true
    const wanted = [...(active.has(tc) && !(asks && since(tc, '1.1.14')) ? ['compress', 'search_context', 'decompress'] : []),
      ...(active.has(bridge) && !(asks && since(bridge, '0.3.0')) ? ['im_send'] : [])]
    const missing = wanted.filter(n => !tools?.allow?.includes(n))
    if (tools?.restrict !== false && missing.length) note('若需要这些能力，请在鱼的工具白名单核对 ' + missing.join('、') + '。保留原有选择。')
  }
  if (active.has(bridge) || active.has(ledger)) checkIdentity(active, profile, root, since(bridge, '0.3.0'))
}

function canonical (path) {
  const file = resolve(path.replace(/^~[\\/]/, () => home + sep))
  return existsSync(file) ? realpathSync(file) : file
}

function checkIdentity (active, profile, fishRoot, hostNamed) {
  let shared
  const roots = new Set()
  let owner // 读到身份配置才核对账本：QQ 号，没写 QQ 的是 null
  for (const k of [bridge, ledger]) {
    const cfg = active.get(k)
    if (!cfg) continue
    if (k === bridge && cfg.stateDir && String(cfg.stateDir).split(/[\\/]/).includes('node_modules')) conflict('桥的 stateDir 在 node_modules 里，桥不会启动。请改用独立状态目录。')
    const file = Object.hasOwn(cfg, 'identityFile') ? cfg.identityFile : env.FISH_IDENTITY_FILE
    if (!file && !Object.hasOwn(cfg, 'identityFile')) {
      if (active.has(bridge) && active.has(ledger) && Object.hasOwn(active.get(k === bridge ? ledger : bridge), 'identityFile')) {
        conflict('桥和账本只有一方配置了 identityFile。请让两边指向同一份身份配置，或共同使用 FISH_IDENTITY_FILE。')
      } else if (k === bridge) note('桥未指定身份，按没有主人运行。')
      else if (env.FISH_LEDGER_DIR && isAbsolute(env.FISH_LEDGER_DIR)) roots.add(env.FISH_LEDGER_DIR)
      else note('npm 版 fish-ledger 未指定身份或账本根，默认不记账、不拦工具。')
      continue
    }
    const identity = loadIdentity({ file: file ?? '' })
    if (!identity.ok) {
      conflict(k + ' 的 identityFile 无法读取或格式不对。请检查绝对路径、schema 和身份字段。')
      continue
    }
    if (identity.owner) owner = identity.owner.ids.qq?.[0] ?? null
    if (k === bridge) {
      const view = bridgeView(identity)
      if (!view.ok) note('身份文件里没写主人（owner），桥按没有主人运行。')
      if (view.notes.includes('no-qq')) note('主人没写 QQ 号，QQ 上谁的话都按别人的算。桌面和 Telegram 不受影响。')
      if (view.notes.includes('many-qq')) note('主人写了几个 QQ 号，桥和账本只认第一个。')
      if (view.notes.some(n => n.endsWith('ame'))) note('主人的称呼或她的名字太长，或者有空格、标点。桥会换成缺省的叫法，别的照用。')
      const written = identity.bridge?.profile
      if (hostNamed) {
        if (written && written !== profile) note('身份文件里的 bridge.profile 与本次 profile 不同。桥 0.3.0 起听宿主的，这一格可以删掉。')
      } else if (view.profile !== profile) note('bridge.profile 与本次 profile 不同。桥会到另一处寻找配套插件。')
    }
    if (k === ledger && fishRoot && identity.mainSession?.by === 'fish-home' &&
        relative(canonical(identity.mainSession.file), canonical(join(fishRoot, 'home.json')))) {
      conflict('账本的 mainSession.file 指向了另一份 home.json。请核对迁移后的主会话。')
    }
    const path = canonical(file)
    if (shared && relative(path, shared)) conflict('桥和账本的 identityFile 指向不同文件。请先核实归属，再共用一份。')
    else if (shared) console.log('桥和账本共用同一份身份配置。')
    shared = path
    const { root, why } = ledgerRootOf(identity)
    if (root) roots.add(root)
    else if (why === 'conflict') conflict('identity.ledgerRoot 和 FISH_LEDGER_DIR 指向不同位置。先核对旧账本再统一。')
    else note('无法确定账本根。自定义数据目录时请在身份配置中明确 ledgerRoot。')
  }
  for (const root of roots) {
    const meta = readMeta(root)
    const key = loadKey(root)
    if (!meta && !key && !existsSync(root)) note('账本尚未就绪。新装要准备 meta.json 和 salt，迁移要找回整份旧账本。')
    else if (!meta || !key) conflict('账本中的 meta.json 或 salt 丢失或格式不对。请从同一份备份恢复。')
    else if (owner !== undefined && !ownerMatches(key, meta, owner)) {
      conflict(owner !== null && meta.owner.qqPrivate === null
        ? '账本是主人还没有 QQ 号时建的，身份文件里现在写了 QQ 号，对不上，不会记账。换个 ledgerRoot 另建一本，旧的留着。'
        : '身份文件中的主人与旧账本不匹配。核对身份文件、账本根和同一份备份中的 salt。')
    }
  }
}

try {
  const { values } = parseArgs({ options: { profile: { type: 'string', default: 'desktop' }, 'dsh-version': { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) console.log('node tools/profile-check.mjs [--profile desktop] [--dsh-version 0.3.0-rc.1]（只读，使用 DSH_HOME）')
  else {
    console.log('只读检查已知的插件声明，实际加载请在 DSH 中核对。')
    if (!values['dsh-version']) note('未指定 --dsh-version，跳过宿主版本核对。')
    check(values.profile, values['dsh-version'])
  }
} catch {
  console.error('无法检查，请核对' + reading + '。未显示配置原文。')
  process.exitCode = 2
}
