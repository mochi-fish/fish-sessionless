// 和别的插件随便搭、谁来装都行（0.3.0）：自己加载、重复挂、profile 听宿主的、数据目录搬过家、主人没有 QQ、没装 onebot 时怎么说；
// dsh-fish/tools 这件事两头都做对：dsh-fish 来问时答，自己也问 fish-skills、fish-subagent；放出来的工具在有别人话的轮里照样不放。
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import path, { join } from 'node:path'
import { DIST, GROUP, GUEST, LABEL, MAIN_SESSION, OWNER, PKG, config, done, identity, mount, ok, scratch, until, writeFakeOnebot } from './_harness.mjs'

const root = scratch('combine')
const at = (name) => join(root, name)
// 假宿主里没有 dsh-fish 的代码，「主人来过」那句总会说，不算
const warns = (m) => m.logs.filter((l) => l.level === 'warn' && !l.text.includes('「主人来过」没接上')).map((l) => l.text)
const infos = (m) => m.logs.filter((l) => l.level === 'info').map((l) => l.text)
const count = (list, re) => list.filter((t) => re.test(t)).length
/** 这一段里往终端写了哪几句（要人动手的话两边都写：DSH 0.4 的 ctx.logger 只存在内存里）*/
const terminal = async (fn) => {
  const real = console.warn
  const lines = []
  console.warn = (...a) => { lines.push(a.join(' ')) }
  try { await fn() } finally { console.warn = real }
  return lines
}
/** 桥里 20 秒后才看的那几项：收着不跑，run() 当场跑一遍 */
const lateClock = () => {
  const real = globalThis.setTimeout
  const held = new Set()
  globalThis.setTimeout = (fn, ms, ...a) => {
    if (ms !== 20_000) return real(fn, ms, ...a)
    const t = { fn, unref () {} }
    held.add(t)
    return t
  }
  const realClear = globalThis.clearTimeout
  globalThis.clearTimeout = (t) => { if (!held.delete(t)) realClear(t) }
  return { held, run: () => { for (const t of [...held]) { held.delete(t); t.fn() } }, restore: () => { globalThis.setTimeout = real; globalThis.clearTimeout = realClear } }
}
/** 门写死成只记不挡：看不靠 gate.json 的那几道还在不在 */
const ledgerRoot = (name, gate) => {
  const dir = at(name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'gate.json'), JSON.stringify({ schema: 1, classes: {}, allowTools: [], blockTools: [], allowPaths: [], autoAudit: 'uncertain-only', rearm: null, heardSticky: false, ...gate }))
  return dir
}
/** 一段一段跑：一段里抛错只算那一段没过 */
const part = async (title, fn) => { try { await fn() } catch (err) { ok(false, `${title}：抛错 ${err?.stack ?? err}`) } }
const textOf = (r) => (typeof r === 'string' ? r : String(r?.reason ?? ''))

// ---- 1. 包自己带加载用的那份 patch ----
await part('1. 包自己带加载用的那份 patch', async () => {
  const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
  const patch = readFileSync(join(PKG, 'cordis.patch.yml'), 'utf8')
  ok(pkg.dsh?.bundle?.patch === './cordis.patch.yml' && pkg.files.includes('cordis.patch.yml'), 'b1 package.json 写了 dsh.bundle.patch，cordis.patch.yml 在 files 里')
  ok(/^- insert:\n {4}- id: fish-bridge\n {6}name: '@mochi-fish\/fish-bridge'\n$/.test(patch), 'b2 patch 只有一条 insert，编号是 fish-bridge（和以前手写的一样，后写的那条盖住它）')
})

// ---- 2. 没写身份配置：安静地跑，只记一句怎么写 ----
const plain = await mount({ tmp: at('plain'), identity: null, test: false })
await part('2. 没写身份配置', async () => {
  ok(count(infos(plain), /没写身份配置.*identityFile/) === 1 && count(warns(plain), /身份/) === 0, 'i1 没写身份配置：记一句怎么写，不告警')
  ok(plain.registered.has('im_send'), 'i2 照常给她装 im_send')
  const sample = JSON.parse(/新建一个 JSON 文件 (\{.*?\})，/.exec(infos(plain).find((t) => t.includes('没写身份配置')))[1])
  sample.owner.ids.qq = [OWNER]
  const C = await config()
  ok(C.validateIdentity(sample).ok === true, 'i2b 那句里的样例填上号就能用')

  // 两条编号不一样：第二份不挂
  const n = plain.listeners['session/event'].length
  const twice = await terminal(() => plain.mod.apply(Object.create(plain.ctx), undefined)) // 真宿主给每一条各一个 ctx，根是同一个
  ok(plain.listeners['session/event'].length === n && count(warns(plain), /有两条都指着 @mochi-fish\/fish-bridge/) === 1 && count(twice, /有两条都指着/) === 1, 'd1 同一个宿主里再挂一份：不挂，日志和终端各说一次')

  // 改了插件配置：宿主先卸载再挂，新配置要认
  plain.unload()
  ok(!plain.registered.has('im_send'), 'd2 卸载：给她装的工具也拿掉了')
  const file = join(plain.tmp, 'later.json')
  writeFileSync(file, JSON.stringify(await identity()))
  plain.mod.apply(plain.ctx, { identityFile: file })
  const st = await plain.readStatus()
  ok(count(warns(plain), /有两条都指着/) === 1 && plain.listeners['session/event'].length === n && st.identity?.owner === true, 'd3 卸载以后能重新挂上，新写的身份配置认了')

  // 以前手写的那条编号不是 fish-bridge、带着配置：包自带的那条没有配置，先挂也让给它，主人不能丢
  plain.unload()
  const NAME = '@mochi-fish/fish-bridge'
  const heard = () => plain.listeners['session/event']?.length ?? 0
  const beside = (entries, config) => { // 真宿主给每一条各一个 ctx，loader 里看得到全部条目
    const ctx = Object.create(plain.ctx)
    ctx.get = (k) => (k === 'loader' ? { entries: () => entries } : plain.ctx.get?.(k))
    plain.mod.apply(ctx, config)
    return heard()
  }
  const own = { options: { id: 'fish-bridge', name: NAME } }
  const hand = { options: { id: 'my-bridge', name: NAME, config: { identityFile: file } } }
  const before = heard()
  ok(beside([own, hand], undefined) === before && count(warns(plain), /有两条都指着/) === 2, 'd3b 另一条写了配置：没写配置的这条不挂，说一句')
  ok(beside([own, hand], { identityFile: file }) > before && (await plain.readStatus()).identity?.owner === true, 'd3c 写了配置的那条挂上，主人认得')
  plain.unload()
  ok(beside([own, { ...hand, disabled: true }], undefined) > before, 'd3d 另一条停用了：不让')
  plain.unload()
  ok(beside([own, { options: { id: 'x', name: 'other', config: { a: 1 } } }], undefined) > before, 'd3e 别的包写了配置：不相干')
})

// ---- 3. 挂上时她的会话已经开着：不用等下一次 agent/created ----
await part('3. 挂上时她的会话已经开着', async () => {
  const box = { list: () => [], get: () => undefined }
  const m = await mount({ tmp: at('live-agent'), identity: await identity(), agents: box, hostTools: ['skill', 'read'] })
  m.unload()
  box.list = () => [m.mainAgent]
  m.mod.apply(m.ctx, { identityFile: m.identityFile })
  ok(m.registered.has('im_send') && m.registered.has('qq_history'), 'd4 重挂时会话还开着：im_send、qq_history 补装上')
  for (const fn of m.listeners['agent/created']) fn({ agent: m.mainAgent })
  ok(count(warns(m), /注册失败/) === 0, 'd5 宿主晚到的 agent/created 不再装第二遍')
})

// ---- 4. 身份配置写错、桥用不上的几处：各说一次 ----
await part('4. 身份配置写错、桥用不上的几处', async () => {
  const bad = await identity()
  bad.owner.ids.qq = ['0123']
  let m
  const said = await terminal(async () => { m = await mount({ tmp: at('bad-id'), identity: bad }) })
  ok(count(said, /身份配置没用上/) === 1, 'i3b 终端上也看得到')
  ok(count(warns(m), /身份配置没用上：有写错的地方（.*identity\.json）。owner\.ids\.qq.*5–12 位数字/) === 1, 'i3 身份配置写错：告警一次，写明哪一格、哪个文件')
  ok(count(infos(m), /没写身份配置/) === 0, 'i4 写错了不说成没写')

  const m2 = await mount({ tmp: at('rel-id'), identity: null, config: { identityFile: 'identity.json' } })
  ok(count(warns(m2), /路径要写绝对的（或 ~\/ 开头）/) === 1, 'i5 identityFile 写了相对路径：告警说要绝对路径')

  const odd = await identity({ label: '主 人' })
  delete odd.bridge.ownerLabel
  const m3 = await mount({ tmp: at('odd-name'), identity: odd })
  ok(count(warns(m3), /主人的称呼桥用不上/) === 1 && (await m3.readStatus()).identity?.owner === true, 'i6 称呼桥用不上：说一次，主人和功能照认')

  const long = await identity({ label: '一二三四五六七八九十甲乙' })
  const m4 = await mount({ tmp: at('long-name'), identity: long })
  const s4 = await m4.readStatus()
  ok(s4.identity?.owner === true && warns(m4).length === 0, `i7 十二个字的称呼能用（${s4.identity?.file}）`)
})

// ---- 5. profile 听宿主的 ----
await part('5. profile 听宿主的', async () => {
  const dir = join(at('web-profile'), 'dsh', 'profiles', 'web')
  writeFakeOnebot(join(at('web-profile'), 'dsh'), 'web')
  const m = await mount({ tmp: at('web-profile'), identity: await identity(), onebot: false, profileContext: { name: 'web', dir } })
  const st = await m.readStatus()
  ok(st.identity?.profile === 'web' && ['patched', 'attached'].includes(st.router?.qq), `p1 宿主说是 web、身份配置写着 desktop：按 web 找 dsh-onebot-qq（${st.identity?.profile}、${st.router?.qq}）`)
})

// ---- 6. dsh-fish 的数据目录搬过家 ----
await part('6. dsh-fish 的数据目录搬过家', async () => {
  const tmp = at('moved')
  mkdirSync(tmp, { recursive: true })
  const moved = join(tmp, 'elsewhere', 'keep')
  const pointer = join(tmp, 'location.json')
  writeFileSync(pointer, JSON.stringify({ root: moved }))
  mkdirSync(join(moved, 'home'), { recursive: true })
  writeFileSync(join(moved, 'home.json'), JSON.stringify({ sessionId: MAIN_SESSION }))
  const m = await mount({ tmp, identity: await identity(), env: { DSH_FISH_HOME: '', DSH_FISH_LOCATION: pointer } })
  delete process.env.DSH_FISH_LOCATION
  const her = { ...m.mainAgent, session: { id: MAIN_SESSION, header: { cwd: join(moved, 'home') } } }
  ok(m.runGuards({ name: 'bash', arguments: { command: 'ls' }, agent: her }) !== undefined, 'm1 搬过家：照指针找到新目录，她的会话认得出（bash 照样藏着）')

  // 命令行的路径门：她会话里命令行工具本来就藏着，走不到这一道，所以把桥里那段原样取出来核
  const src = readFileSync(DIST, 'utf8')
  const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)) + to.length)
  const gates = (home) => new Function('FISH_HOME', 'dirname', 'basename', 'LB_PRIVATE_DIR_RES', `
    const FISH_STATE_ROOT = dirname(FISH_HOME)
    ${cut('const lbReEsc = ', '\n')}
    ${cut('const fishRootRes = ', '\n}\n')}
    ${cut('const FISH_SHELL_OFF_LIMITS = [', '\n]\n')}
    ${cut('  const DIKE_FISH_ROOT_RES = ', '\n')}
    ${cut('  const DIKE_SHELL_NONOWNER_RE = [', '\n  ]\n')}
    return { hers: (c) => FISH_SHELL_OFF_LIMITS.some((re) => re.test(c)), others: (c) => DIKE_SHELL_NONOWNER_RE.some((re) => re.test(c)) }`)(home, path.dirname, path.basename, [])
  const g = gates('/data/keep/home')
  ok(g.hers('cat /data/keep/events.jsonl') && g.hers('cd /data; cat keep/config.json') && g.hers('ls /data/keep') && g.others('cat /data/keep/home/a.md'), 'm2 命令行的路径门跟着新目录走（整条路径、只写目录名都认）')
  ok(!g.hers('cat /data/keep/home/日记/a.txt') && !g.hers('cat /srv/other/a.txt') && !g.hers('echo keeper') && !g.others('cat /srv/other/a.txt'), 'm3 她自己的 home、别处的文件不受连累')
  const d = gates('/home/u/.dsh-fish/home')
  const s = gates('/data/home')
  ok(s.hers('cat /data/config.json') && s.hers('cat ../data/config.json') && !s.hers('cat /srv/metadata/a.txt') && !s.others('cat /srv/metadata/a.txt'), 'm3a 数据目录就在根下一层：名字里碰巧带着它的别的目录不受连累')
  ok(d.hers('cat ~/.dsh-fish/events.jsonl') && !d.hers('cat ~/.dsh-fish/home/a.txt') && d.others('ls ~/.dsh-fish'), 'm3b 没搬过家的和以前一样')
})

// ---- 6b. 数据目录是个链接（挪到别的盘再链回来）：宿主记的 cwd 是真地址 ----
await part('6b. 数据目录是个链接', async () => {
  const tmp = at('linked')
  mkdirSync(tmp, { recursive: true })
  const link = join(tmp, 'link')
  symlinkSync(join(tmp, 'fish'), link, 'junction') // 假宿主把真的数据目录建在 tmp/fish，桥从链接找过去
  const m = await mount({ tmp, identity: await identity({ features: { memNarrow: true } }), env: { DSH_FISH_HOME: link } })
  const real = realpathSync.native(m.fishHome)
  const at2 = (...sub) => ({ ...m.mainAgent, session: { id: MAIN_SESSION, header: { cwd: join(real, ...sub) } } })
  const guard = (agent, name, args = {}) => m.runGuards({ name, arguments: args, agent })
  ok(guard(at2(), 'bash') !== undefined && guard(at2('下面'), 'bash') !== undefined, 'm7 家的真地址、家下面的：都认得是她的会话，bash 照样藏着')
  ok(guard(at2(), 'mcp__nowledge_mem__sync_thread') !== undefined && guard(at2('下面'), 'mcp__nowledge_mem__sync_thread') === undefined, 'm8 正好在家里的那条才算她本人（藏 Mem 维护工具那一档）')
  ok(guard(at2('..', 'home2'), 'bash') === undefined && guard(at2('..'), 'bash') === undefined, 'm9 只是名字开头一样的、数据目录自己：不认')
  // 认出来以后，文件的门跟着管：从真地址、从链接写都一样
  m.turn(1, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
  const doc = '她的身份.md'
  const file = (name, p) => guard(at2(), name, { file_path: p })
  ok([doc, join(real, doc), join(link, 'home', doc)].every((p) => file('write', p) !== undefined && file('read', p) === undefined), 'm10 身份副本：能读，写不了')
  ok(['../home.json', join(real, '..', 'home.json'), join(link, 'home.json')].every((p) => file('read', p) !== undefined), 'm11 数据目录里、她家以外的：读不了')
  ok(file('write', 'a.md') === undefined && guard(at2(), 'grep', { pattern: 'x', path: real }) === undefined && guard(at2(), 'grep', { pattern: 'x', path: join(real, '..') }) !== undefined, 'm12 她自己家里照常写、照常搜；从数据目录搜不行')

  // Windows 上真东西在别的盘：那块盘上的路径也要展开短名再比（没有第二块盘，把那段原样取出来核）
  const src = readFileSync(DIST, 'utf8')
  const from = src.indexOf('const fishLiteralOnly = ')
  const literal = new Function('fishDriveOf', 'fishHomeDrive', 'FISH_STATE_ROOT', 'FISH_HOME', 'realsOf', 'LB_BRIDGE_DIR', 'LB_STATE_DIR', 'SESSIONS_DIR', 'DIKE_BC_STATE_DIRS', 'LB_PRIVATE_DIRS', 'resolve',
    `${src.slice(from, src.indexOf('\n}\n', from) + 3)}\nreturn fishLiteralOnly`)(
    (p) => (/^([a-z]):/i.exec(p)?.[1] ?? '').toUpperCase(), 'C', 'C:\\u\\.dsh-fish', 'C:\\u\\.dsh-fish\\home', (p) => [p.replace('C:\\u\\.dsh-fish', 'D:\\big fish')], 'C:\\b', 'C:\\b', 'C:\\s', [], [], (p) => p)
  ok(literal('D:\\BIGFIS~1\\home.json') === false && literal('E:\\x') === true && literal('C:\\x') === false, 'm13 数据目录真正在的那块盘也展开；别的盘照旧不碰')
})

// ---- 6c. 帮手的目录是个链接 ----
await part('6c. 帮手的目录是个链接', async () => {
  const m = await mount({ tmp: at('linked-helper'), identity: await identity() })
  const real = join(m.tmp, 'big', 'helper')
  for (const d of [join(real, 'work'), join(m.tmp, 'big', 'helper2')]) mkdirSync(d, { recursive: true })
  symlinkSync(real, join(m.dsh, 'helper'), 'junction')
  const unpack = (cwd) => m.runGuards({ name: 'decompress', arguments: { toFile: 'out.txt' }, agent: { session: { id: 'session-by-helper', header: { cwd } } } })
  const at3 = realpathSync.native(real)
  ok([join(m.dsh, 'helper'), at3, join(at3, 'work')].every((d) => unpack(d) !== undefined), 'm14 从链接、从真地址、在它下面开的会话：都认得是帮手那边，解压写盘不开')
  ok(unpack(join(at3, '..', 'helper2')) === undefined && unpack(join(at3, '..')) === undefined, 'm15 只是名字开头一样的、上一层：不认')
})

// ---- 7. 没有 home.json：过一会儿告警一次 ----
await part('7. 没有 home.json', async () => {
  const clock = lateClock()
  try {
    const m = await mount({ tmp: at('no-home'), identity: null, homeJson: false })
    const said = await terminal(clock.run)
    ok(count(said, /没装 dsh-fish/) === 1, 'm4b 终端上也看得到')
    const st = await m.readStatus()
    const hit = warns(m).filter((t) => t.includes('没装 dsh-fish'))
    ok(hit.length === 1 && hit[0].includes(join(m.fishRoot, 'home.json')) && hit[0].includes('fishHome') && st.fishHome === 'missing', 'm4 没有 home.json：告警一次，写出找的路径和怎么补')
    const m2 = await mount({ tmp: at('has-home'), identity: null })
    clock.run()
    ok(count(warns(m2), /没装 dsh-fish/) === 0, 'm5 有 home.json：不说')
    const m3 = await mount({ tmp: at('gone'), identity: null, homeJson: false })
    m3.unload()
    ok(clock.held.size === 0, 'm6 卸载时把没到点的检查清掉')
  } finally { clock.restore() }
})

// ---- 8. 主人没有 QQ：0 号不是主人 ----
await part('8. 主人没有 QQ', async () => {
  const id = await identity({ features: { mc: true } })
  id.owner.ids = { telegram: ['1000000001'] }
  const m = await mount({ tmp: at('no-qq'), identity: id })
  const st = await m.readStatus()
  ok(st.identity?.file === 'ok' && st.identity?.owner === false && m.registered.has('mc') && count(infos(m), /主人没写 QQ 号/) === 1 && warns(m).length === 0, 'z1 主人没写 QQ：功能照开，只记一句')
  writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
  const ChatBridge = await m.ChatBridge()
  await until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  const ob = new ChatBridge({ admins: ['0'] })
  ob.onSessionEvent()
  await ob.dispatchFollowup('private:0', '10:00 某人（QQ 0）私聊你，这条编号 1：\n　　在吗', 'admin', '某人')
  await until(() => m.prompts.length >= 1)
  const req = m.prompts.at(-1)
  const text = String(req?.content?.[0]?.text ?? '')
  ok(/-m$/.test(String(req?.requestId)) && !text.split('\n')[0].includes(LABEL), `z2 0 号发来的私聊按别人的话送，抬头不写主人的叫法（${text.split('\n')[0]}）`)
  // 宿主里真的有一条 0 号私聊自己的会话：dsh-fish 来问这一轮是不是只有主人，不能答是
  const sid = 'onebot-private-0'
  const zero = { session: { id: sid, header: { cwd: m.fishHome } }, ctx: m.mainAgent.ctx }
  m.emit('turn/start', { turn: 1 }, zero)
  m.emit('user/message', { id: 'z', content: [{ type: 'text', text: '在吗' }], source: { kind: 'user' } }, zero)
  const ans = m.listeners['dsh-fish/audience'].map((fn) => fn({ sessionId: sid }))
  ok(ans.every((a) => a?.ownerOnly !== true), 'z3 0 号私聊的会话不算主人的会话')
  const pub = globalThis[Symbol.for('fish-ledger/bridge-gate')]
  ok(!/private[:-]0$/.test(pub.ownerChat) && !/private[:-]0$/.test(pub.ownerSession), 'z4 发布给 fish-ledger 的主人地址也不是 0 号')

  // 给她看的字里不拿 0 号举例
  const im = m.registered.get('im_send')
  const words = async () => [im.description, JSON.stringify(im.parameters), (await im.execute({ chat: '乱写', text: 'x', text_zh_cn: 'x', text_ja_jp: 'x' }, { agent: m.mainAgent }))?.message, (await m.assemble([{ name: 'fish:identity', text: '你' }])).sections.map((s) => s.text).join('\n')].join('\n')
  const before = await words()
  ok(!/private:0/.test(before) && /qq:private:<QQ号>/.test(before), 'z5 没接 Telegram：举例写 qq:private:<QQ号>')
  const link = m.listeners['mochi-fish/telegram'][0]({ tool: { name: 'telegram', execute: () => ({ ok: true }) }, send: async () => [1], messageKey: 'k' })
  const after = await words()
  ok(link !== false && /如 telegram:owner（/.test(after) && !/private:0/.test(after), 'z6 接了 Telegram：举例写 telegram:owner')
})

// ---- 9. 没装 dsh-onebot-qq ----
await part('9. 没装 dsh-onebot-qq', async () => {
  const m = await mount({ tmp: at('no-onebot'), identity: null, onebot: false })
  const st = await m.readStatus()
  ok(st.router?.qq === 'not-installed' && count(infos(m), /没装 dsh-onebot-qq（找的是 .*bridge\.js）/) === 1 && warns(m).length === 0, 'q1 没装 onebot：记一句，不告警')
  const tmp = at('lost-onebot')
  mkdirSync(join(tmp, 'dsh', 'profiles', 'desktop'), { recursive: true })
  writeFileSync(join(tmp, 'dsh', 'profiles', 'desktop', 'package.json'), JSON.stringify({ dependencies: { 'dsh-onebot-qq': '0.10.0' } }))
  const m2 = await mount({ tmp, identity: null, onebot: false })
  ok((await m2.readStatus()).router?.qq === 'failed' && count(warns(m2), /接不上 dsh-onebot-qq/) === 1, 'q2 profile 里写了它却找不到：照旧告警')
})

// ---- 10. dsh-fish 来问给她用哪几样 ----
const ask = (m, sessionId) => {
  const got = new Map()
  m.ctx.emit('dsh-fish/tools', Object.freeze({ sessionId, add: (from, names) => got.set(from, names) }))
  return got.get('fish-bridge')
}
await part('10. dsh-fish 来问给她用哪几样', async () => {
  const m = await mount({ tmp: at('answer'), identity: await identity({ features: { mc: true, qzoneRead: true } }) })
  const names = ask(m, MAIN_SESSION) ?? []
  ok(['im_send', 'qq_history', 'qqbot_send_file', 'qq_group_switch', 'mc', 'qzone_read'].every((n) => names.includes(n)), `t1 答她的主会话：${names.join('、')}`)
  ok(!names.some((n) => ['qq', 'telegram', 'helper', 'qzone_write', 'vrc', 'sts', 'im_review', 'bash', 'write'].includes(n)), 't2 不报 qq，不报没开的功能、没接的渠道')
  ok(ask(m, MAIN_SESSION.replace(/^session-/, '')) !== undefined && ask(m, 'session-other') === undefined && ask(m, '') === undefined, 't3 编号带不带 session- 都认；别的会话不答')
  let threw = false
  try { m.ctx.emit('dsh-fish/tools', undefined); m.ctx.emit('dsh-fish/tools', { sessionId: MAIN_SESSION }) } catch { threw = true }
  ok(!threw, 't4 问法不对也不抛')
})

// ---- 11. 老的 dsh-fish 不会来问 ----
await part('11. 老的 dsh-fish 不会来问', async () => {
  const clock = lateClock()
  try {
    const old = async (name, { version, cfg, asked = false }) => {
      const tmp = at(name)
      const pkg = join(tmp, 'dsh', 'profiles', 'desktop', 'node_modules', '@ssamurias', 'dsh-fish')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version }))
      mkdirSync(join(tmp, 'fish'), { recursive: true })
      if (cfg !== undefined) writeFileSync(join(tmp, 'fish', 'config.json'), JSON.stringify(cfg))
      const m = await mount({ tmp, identity: null })
      if (asked) ask(m, MAIN_SESSION)
      m.said = await terminal(clock.run)
      // 主会话换了一条、又开了一次：再查也不重复说
      for (const fn of m.listeners['agent/created']) fn({ agent: { ...m.mainAgent } })
      clock.run()
      return { m, hit: warns(m).filter((t) => t.includes('她能用的工具')), st: await m.readStatus() }
    }
    const a = await old('old-fish', { version: '1.4.6', cfg: { tools: { restrict: true, allow: ['qq_history'] } } })
    ok(a.hit.length === 1 && a.hit[0].includes('1.4.6') && /加上：im_send、qq_group_switch、qqbot_send_file$/.test(a.hit[0]) && a.st.fishTools?.missing?.includes('im_send'), `t5 1.4.6、名单里没有 im_send：告警一次，说去哪一页加哪几个名字（${a.hit[0]}）`)
    ok(count(a.m.said, /她能用的工具/) === 1, 't5b 终端上也看得到')
    ok((await old('old-fish-default', { version: '1.4.6' })).hit.length === 1, 't6 没写过设置就是缺省收窄：照样提醒')
    ok((await old('old-fish-off', { version: '1.4.6', cfg: { tools: { restrict: false } } })).hit.length === 0, 't7 关了收窄：不提醒')
    ok((await old('old-fish-ok', { version: '1.4.6', cfg: { tools: { allow: ['im_send'] } } })).hit.length === 0, 't8 名单里有 im_send：不提醒')
    ok((await old('new-fish', { version: '1.5.0', cfg: { tools: { fromPlugins: true } } })).hit.length === 0, 't9 新版、打开了自动放行：不提醒')
    const unset = await old('new-fish-unset', { version: '1.5.0' })
    ok(unset.hit.length === 1 && /自动放行」关着/.test(unset.hit[0]) && !/太老/.test(unset.hit[0]) && count(unset.m.said, /她能用的工具/) === 1, 't9a 新版、没写过设置：缺省是关的，头一次启动就在终端上说')
    ok((await old('new-fish-asked', { version: '1.5.0', asked: true })).hit.length === 1, 't9e 新版的设置页不管开关都会来问一遍：问过不当成放行了，照样提醒')
    const off = await old('new-fish-off', { version: '1.5.0', cfg: { tools: { fromPlugins: false, allow: [] } } })
    ok(off.hit.length === 1 && /自动放行」关着/.test(off.hit[0]) && !/太老/.test(off.hit[0]), 't9b 新版但关了自动放行、名单里又没有：说是开关关着')
    ok((await old('new-fish-off-ok', { version: '1.5.0', cfg: { tools: { fromPlugins: false, allow: ['im_send'] } } })).hit.length === 0, 't9c 关了自动放行、名单里有：不提醒')
    const none = await mount({ tmp: at('no-fish'), identity: null })
    clock.run()
    ok(count(warns(none), /她能用的工具/) === 0 && (await none.readStatus()).fishTools === undefined, 't9d 没装 dsh-fish：没人收窄，不说它太老')
    ok((await old('asked-fish', { version: '1.4.6', asked: true })).hit.length === 0, 't10 有人来问过：不提醒')
  } finally { clock.restore() }
})

// ---- 12. 桥藏的那几样：有插件报了才放，放了也只给主人和她自己的轮 ----
await part('12. 桥藏的那几样', async () => {
  const HOST = ['skill', 'subagent', 'send_message', 'interrupt_agent', 'list_agents', 'subagent_fork', 'bash', 'job_list', 'read', 'her_recall']
  const gate = ledgerRoot('peer-gate', { mode: 'audit' })
  const box = { list: () => [], get: (id) => kids.get(id) }
  const kids = new Map()
  const m = await mount({ tmp: at('peer'), identity: await identity(), hostTools: HOST, agents: box, env: { FISH_LEDGER_DIR: gate } })
  const pub = globalThis[Symbol.for('fish-ledger/bridge-gate')]
  const sees = (n) => m.mainAgent.ctx.tools.get(n) !== undefined
  const guard = (name, extra) => m.runGuards({ name, arguments: {}, ...extra })
  let n = 0
  const turn = (text, source) => { if (n > 0) m.endTurn(n); n += 1; m.turn(n, text, source) }
  const desk = () => turn('在吗', { kind: 'user', clientTimeZone: 'UTC' })
  const others = {
    群: () => turn(`（群 · qq:group:${GROUP}）\n10:01 阿明（QQ ${GUEST}，成员）在群里@了你，这条编号 2：\n　　在吗`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-9-m` }),
    来客: () => turn(`（QQ 私聊 · 阿明 · qq:private:${GUEST}）\n10:01 阿明（QQ ${GUEST}）私聊你，这条编号 3：\n　　在吗`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-8-m` }),
    弹幕: () => turn('（直播 · live:danmaku）\n阿明：唱一个', { kind: 'user', rpcId: `sys-im-live-${Date.now()}-7-m` }),
    认不清: () => turn('重启后接着跑', { kind: 'session-auto-resume' }),
  }

  desk()
  ok(['skill', 'subagent', 'send_message', 'interrupt_agent', 'list_agents'].every((t) => !sees(t) && guard(t) !== undefined && pub.hidden.includes(t)), 'g1 没人报：五样都藏着，叫了也拒，发布给 fish-ledger 的名单里也有')
  const sections = async () => (await m.assemble([{ name: 'tool:subagent', text: 'a' }, { name: 'tool:subagent_fork', text: 'b' }, { name: 'tool:bash', text: 'c' }])).sections.map((s) => s.name)
  ok(!(await sections()).includes('tool:subagent'), 'g2 没人报：讲 subagent 的那段提示词也去掉')

  const serves = { names: ['skill', 'subagent', 'send_message', 'interrupt_agent', 'subagent_fork', 'bash', 'write', 'job_list', 'pwsh', '乱 写'] }
  const report = (a) => { if (a.sessionId === MAIN_SESSION) a.add('fish-subagent', serves.names) }
  m.listeners['dsh-fish/tools'].push(report)
  desk()
  ok(['skill', 'subagent', 'send_message', 'interrupt_agent'].every((t) => sees(t) && guard(t) === undefined && !pub.hidden.includes(t)), 'g3 有插件报了：下一轮开头就放出来，主人的轮能用')
  ok(!sees('list_agents') && guard('list_agents') !== undefined && pub.hidden.includes('list_agents'), 'g4 没报的 list_agents 照旧藏着')
  ok(['bash', 'job_list', 'subagent_fork', 'pwsh'].every((t) => !sees(t) && guard(t) !== undefined && pub.hidden.includes(t)), 'g5 bash、后台任务、subagent_fork 谁报都不放')
  const kept = await sections()
  ok(kept.includes('tool:subagent') && !kept.includes('tool:subagent_fork') && !kept.includes('tool:bash'), 'g6 讲 subagent 的那段留下，别的照旧去掉')

  for (const [who, begin] of Object.entries(others)) {
    begin()
    const got = ['skill', 'subagent', 'send_message', 'interrupt_agent'].map((t) => textOf(guard(t)))
    ok(got.every((t) => /这一轮有别人的话，或者分不清/.test(t)), `g7 ${who}引起的轮：门只记不挡时，放出来的四样也不放`)
  }
  others.群()
  m.emit('user/message', { id: 'mix', content: [{ type: 'text', text: '我也说一句' }], source: { kind: 'user', clientTimeZone: 'UTC' } })
  ok(guard('subagent') !== undefined, 'g8 主人的话和群里的话混在一轮：不放')
  writeFileSync(join(gate, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', classes: {}, allowTools: [], blockTools: [], allowPaths: [], autoAudit: 'uncertain-only', rearm: null, heardSticky: false }))
  for (const [who, begin] of Object.entries(others)) {
    if (who === '认不清') continue
    begin()
    ok(['skill', 'subagent', 'send_message', 'interrupt_agent'].every((t) => guard(t)?.info?.code === 'AUDIENCE_GATE_BRIDGE'), `g9 ${who}引起的轮、门真挡：门自己就拒了`)
  }
  others.弹幕()
  const st = await m.readStatus()
  ok(st.gate.byKind.live >= 1 && guard('her_recall')?.info?.code === 'AUDIENCE_GATE_BRIDGE', 'g10 弹幕单算一种（live），翻她记性的照样挡')

  // 别的会话问不到，就不放
  const other = { session: { id: 'session-side', header: { cwd: m.fishHome } }, ctx: { tools: m.liveTools(new Map(), HOST), on: () => {} } }
  for (const fn of m.listeners['agent/created']) fn({ agent: other })
  ok(guard('subagent', { agent: other }) !== undefined && other.ctx.tools.get('subagent') === undefined, 'g11 只放她的主会话，同屋的别的会话照旧藏着')

  // 插件不报了（卸了、关了）：藏回去
  serves.names = ['skill']
  desk()
  ok(sees('skill') && !sees('subagent') && guard('subagent') !== undefined && pub.hidden.includes('subagent'), 'g12 不再报的藏回去，还报着的留着')
  // 有一个回答时抛错：别的照收，日志只说一次
  m.listeners['dsh-fish/tools'].push(() => { throw new Error('坏了') })
  desk(); desk()
  ok(guard('skill') === undefined && count(warns(m), /回答「给她用哪些工具」时出错/) === 1, 'g13 有插件答的时候抛错：收到的照用，只告警一次')

  // ---- 她派出去跑腿的：只剩看的工具，读得了东西 ----
  const child = (id, tools, origin = 'subagent') => {
    const a = { session: { id, header: { cwd: m.fishHome, origin, parentSession: MAIN_SESSION } }, ctx: { tools: m.liveTools(new Map(), tools), on: () => {} } }
    kids.set(id, a)
    return a
  }
  let ids = 0
  const relay = (from, kind = 'agent-message', principal) => ({ id: `relay-${++ids}`, content: [{ type: 'text', text: '去看看这个文件' }], source: { kind, senderSessionId: from, ...(principal === undefined ? {} : { principal }) } })
  const handIn = (msg, a) => m.emit('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [msg] }, a)
  const reads = (a) => m.runGuards({ name: 'read', arguments: { file_path: join(m.fishHome, 'notes', 'a.md') }, agent: a })
  /** 次序照真宿主：进收件箱时主会话还停在派活的工具里，它读到时主会话那一轮已经完了 */
  const told = (a, { sender = MAIN_SESSION, first = 1, inbox = true, between, kind = 'agent-message', principal } = {}) => {
    const msg = relay(sender, kind, principal)
    if (inbox) handIn(msg, a)
    between?.(msg)
    m.emit('turn/start', { turn: first }, a)
    m.emit('user/message', msg, a)
    return reads(a)
  }
  desk()
  const LOOK = ['read', 'glob', 'grep', 'web_fetch']
  ok(told(child('session-run-1', LOOK)) === undefined, 'r1 她主会话派的、只剩看的工具：读得了')
  ok(told(child('session-run-2', [...LOOK, 'write'])) !== undefined, 'r2 手上还有别的工具（没收窄过）：照旧挡')
  m.emit('turn/start', { turn: 1 }, other)
  m.emit('user/message', { id: 'side-1', content: [], source: { kind: 'user', clientTimeZone: 'UTC' } }, other)
  ok(told(child('session-run-3', LOOK), { sender: 'session-side' }) !== undefined, 'r3 不是她主会话递过去的话：照旧挡')
  ok(told(child('session-run-4', LOOK, 'user')) !== undefined, 'r4 不是派出去的会话：照旧挡')
  const c1 = kids.get('session-run-1')
  ok(m.runGuards({ name: 'skill', arguments: {}, agent: c1 }) !== undefined && m.runGuards({ name: 'subagent', arguments: {}, agent: c1 }) !== undefined, 'r5 跑腿的自己不能再派活、不能翻技能')
  m.emit('user/message', { id: 'c2', content: [{ type: 'text', text: `（群 · qq:group:${GROUP}）\n在吗` }], source: { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-6-m` } }, c1)
  ok(m.runGuards({ name: 'read', arguments: { file_path: join(m.fishHome, 'notes', 'a.md') }, agent: c1 }) !== undefined, 'r6 跑腿的那一轮进来了别人的话：挡')
  // 按进收件箱的那一刻主会话是谁的轮算
  const group = () => others.群()
  group()
  ok(told(child('session-run-7', LOOK), { between: desk }) !== undefined, 'r7 群友的轮递的，读到时主会话换成了主人的轮：照旧挡')
  told(child('session-run-8', LOOK), { between: group })
  ok(pub.bySession.get('session-run-8').kinds.join() === 'self', 'r8 主人的轮递的，读到时换成了群友的轮：照样算她自己的话')
  desk()
  ok(told(child('session-run-9', LOOK), { inbox: false }) !== undefined, 'r9 没看见它进收件箱：照旧挡')
  const c10 = child('session-run-10', LOOK)
  kids.delete('session-run-10')
  ok(told(c10, { between: (msg) => { kids.set('session-run-10', c10); handIn(msg, c10) } }) !== undefined, 'r10 重启以后会话还没登记就塞回来的旧话：头一次不算，再塞回来也不算')
  ok(told(child('session-run-11', LOOK), { principal: { kind: 'guest' } }) !== undefined, 'r11 宿主写明是别人递的：照旧挡')
  const sideKid = child('session-run-12', LOOK)
  sideKid.session.header.parentSession = 'session-side'
  ok(told(sideKid) !== undefined, 'r12 不是主会话开的：照旧挡')
  ok(told(child('session-run-13', [])) !== undefined, 'r13 一样工具都没有：照旧挡')
  ok(told(child('session-run-14', LOOK), { kind: 'subagent-settled' }) !== undefined, 'r14 不是交代的话：照旧挡')

  // ---- 它交回来的结果：从头到尾只听过她自己的话，才按她自己的算 ----
  serves.names = ['subagent']
  const kindsOf = (sid = MAIN_SESSION) => pub.bySession.get(sid).kinds.join()
  /** 主会话新的一轮，读到这几条 */
  const fresh = (...said) => { m.endTurn(n); n += 1; m.emit('turn/start', { turn: n }); for (const x of said) m.emit('user/message', x); return kindsOf() }
  /** 派一条出去，中间做点什么，再交回来。跑完的宿主先收掉（agents 里就没有了），结果才递 */
  const errand = (id, { kind = 'subagent-settled', from = id, principal, during, begin = desk, ...o } = {}) => {
    begin()
    const a = child(id, LOOK)
    told(a, o)
    during?.(a)
    if (kind === 'subagent-settled') kids.delete(id)
    const msg = relay(from, kind, principal)
    handIn(msg)
    return msg
  }
  const say = (a, source, text = '一句') => m.emit('user/message', { id: `say-${++ids}`, content: [{ type: 'text', text }], source }, a)
  const more = (a) => { const msg = relay(MAIN_SESSION); handIn(msg, a); m.emit('user/message', msg, a) }
  const wake = () => turn('', { kind: 'schedule' })
  const good = {
    '主人的轮派的': {}, '她自己起的轮派的': { begin: wake }, '没跑完就递回来的': { kind: 'agent-message' },
    '中间她又交代过、宿主写过说明': { during: (a) => { say(a, { kind: 'agent-instructions' }); say(a, { kind: 'time-context' }); more(a) } },
  }
  const missed = (a) => { for (const fn of m.listeners['session/event']) try { fn(a.session, { type: 'user/message', seq: 1, get data () { throw new Error('坏了') } }) } catch { /* 只看桥的门怎么记 */ } }
  let k = 0
  for (const [what, o] of Object.entries(good)) {
    const kinds = fresh(errand(`session-back-${++k}`, o))
    ok(kinds === 'self' && guard('her_recall') === undefined && guard('subagent') === undefined, `t1 ${what}：单独引起一轮，按她自己的算，翻得了记性、能接着派（${kinds}）`)
  }
  ok(told(child('session-next', LOOK)) === undefined, 't2 在那一轮里接着派的，也算她自己的')
  const bad = {
    '别的会话递来的话': { kind: 'agent-message', from: 'session-side' },
    '群友的轮派出去的': { begin: group },
    '没从头看着的（重启以后接着跑的）': { first: 2 },
    '中间听过主人在那边直接说的一句': { during: (a) => say(a, { kind: 'user', clientTimeZone: 'UTC' }) },
    '中间听过群友的一句，又换她派了一句': { during: (a) => { say(a, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-4-m` }, `（群 · qq:group:${GROUP}）\n在吗`); more(a) } },
    '中间听过别的会话递的一句': { during: (a) => { const msg = relay('session-side'); handIn(msg, a); m.emit('user/message', msg, a) } },
    '中间有人点了「继续」': { during: (a) => say(a, { kind: 'retry' }) },
    '它的事件漏了一条': { during: (a) => missed(a) },
    '它的头一句就漏了': { between: () => missed(kids.get(`session-back-${k}`)) },
    '没跑完就递回来，手上多了别的工具': { kind: 'agent-message', during: (a) => { a.ctx.tools = m.liveTools(new Map(), [...LOOK, 'write']) } },
    '宿主写明是别人递的': { principal: { kind: 'guest' } },
  }
  for (const [what, o] of Object.entries(bad)) {
    const kinds = fresh(errand(`session-back-${++k}`, o))
    ok(kinds === 'unknown' && guard('her_recall')?.info?.code === 'AUDIENCE_GATE_BRIDGE' && guard('subagent') !== undefined, `t3 ${what}：照旧按认不清挡（${kinds}）`)
  }
  // 进收件箱的那一刻定：塞回来几次都按头一次；之后它听了别人的，只管后来的那份
  const first = errand('session-back-x', { kind: 'agent-message' })
  say(kids.get('session-back-x'), { kind: 'session-auto-resume' })
  handIn(first)
  const second = relay('session-back-x', 'subagent-settled')
  handIn(second)
  ok(fresh(first) === 'self' && fresh(second) === 'unknown', 't4 已经交回来的那份不翻案，后来的那份不算')
  ok(fresh(relay('session-back-1', 'subagent-settled')) === 'unknown', 't5 没看见它进收件箱的：不算')
  const result = errand('session-back-y')
  const inGroup = fresh(result, { id: 'g-in', content: [{ type: 'text', text: `（群 · qq:group:${GROUP}）\n在吗` }], source: { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-3-m` } })
  ok(inGroup === 'group,self' && guard('her_recall')?.info?.code === 'AUDIENCE_GATE_BRIDGE' && guard('subagent') !== undefined, 't6 和群友的话排进同一轮：照挡')
  ok(fresh({ id: 'o-in', content: [], source: { kind: 'user', clientTimeZone: 'UTC' } }, result) === 'owner,self' && guard('her_recall') === undefined && guard('subagent') === undefined, 't7 插进主人的轮：照放')
  // 换了主会话：收的不是派活的那条，不算
  const stray = errand('session-back-z')
  writeFileSync(join(m.fishRoot, 'home.json'), JSON.stringify({ sessionId: 'session-side', at: 'later' }))
  await until(() => { m.emit('turn/start', { turn: 1 }, other); return m.runGuards({ name: 'her_recall', arguments: {}, agent: other }) !== undefined })
  const strayed = relay('session-back-z', 'subagent-settled')
  handIn(strayed, other)
  m.emit('user/message', strayed, other)
  ok(kindsOf('session-side') === 'unknown', 't8 主会话换成了别的那条：不是它派的，不算')
  ok(fresh(stray) === 'unknown', 't9 派活的那条不再是主会话了：不算')
})

// ---- 13. fish-ledger 自己没开（off）：桥的门照样判 ----
await part('13. fish-ledger 自己没开（off）', async () => {
  const verdicts = (globalThis[Symbol.for('fish-ledger/gate-verdicts')] ??= new WeakMap())
  const m = await mount({ tmp: at('ledger-off'), identity: await identity(), env: { FISH_LEDGER_DIR: ledgerRoot('off-gate', { mode: 'enforce' }), FISH_LEDGER_TEST: '1' } })
  const call = (name, pv) => {
    const exec = { name, arguments: {}, agent: m.mainAgent }
    if (pv) verdicts.set(exec, pv)
    for (const g of m.guards) { const r = g(exec); if (r !== undefined) return r }
    return undefined
  }
  const off = { action: 'off', kinds: [], cls: 'open' }
  m.turn(1, `（群 · qq:group:${GROUP}）\n10:01 阿明（QQ ${GUEST}，成员）在群里@了你，这条编号 2：\n　　在吗`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-9-m` })
  ok(call('her_recall', off)?.info?.code === 'AUDIENCE_GATE_BRIDGE', 'l1 群里那一轮，fish-ledger 说 off：桥照挡')
  globalThis[Symbol.for('fish-ledger/test')] = { throwAt: new Set(['gateGuard']) }
  ok(call('her_recall', off)?.info?.code === 'AUDIENCE_GATE_BRIDGE', 'l2 桥判定出错、fish-ledger 说 off：按不给')
  delete globalThis[Symbol.for('fish-ledger/test')]
  m.endTurn(1)
  m.turn(2, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
  ok(call('her_recall', off) === undefined, 'l3 主人那一轮照放')
  m.endTurn(2)
  writeFileSync(join(process.env.FISH_LEDGER_DIR, 'gate.json'), JSON.stringify({ schema: 1, mode: 'off' }))
  m.turn(3, `（群 · qq:group:${GROUP}）\n在吗`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-5-m` })
  ok(call('her_recall', off) === undefined, 'l4 主人在 gate.json 里关了门：两边都关')
  m.endTurn(3)

  // 误挡了主人的一轮：退一步，日志说一次怎么收回来
  writeFileSync(join(process.env.FISH_LEDGER_DIR, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', classes: {}, allowTools: [], blockTools: [], allowPaths: [], autoAudit: 'uncertain-only', rearm: null, heardSticky: false }))
  m.turn(4, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
  // 认不清的只是会话之间递的话：来路看得见，照挡，不算误挡
  const odd = (kind, principal) => m.emit('user/message', { id: `odd-${kind}`, content: [{ type: 'text', text: '接着跑' }], source: { kind, ...(principal === undefined ? {} : { principal }) } })
  const downgraded = async () => { const s = await m.readStatus(); return `${s.gate.effective} ${s.gate.ownerPresentBlocked} ${s.gate.ownerMisblock + s.gate.misblockOneSided}` }
  const RELAYED = ['session-auto-resume', 'agent-message', 'subagent-settled', 'team-message']
  let blocked = 0
  for (const kind of RELAYED) { odd(kind); blocked += call('her_recall')?.info?.code === 'AUDIENCE_GATE_BRIDGE' ? 1 : 0 }
  ok(blocked === 4 && await downgraded() === 'enforce 4 0' && !warns(m).some((t) => t.includes('门误挡了')), `l9 主人的轮里插进会话之间递的话、重启后自动续跑的那句：照挡，门不退步（${await downgraded()}）`)
  // 看分享的人、群友和来客经 /say 递的：别人插一句，门不能因此放松
  m.emit('user/message', { id: 'odd-viewer', content: [{ type: 'text', text: '一句' }], source: { kind: 'user', clientTimeZone: 'UTC', principal: { kind: 'guest' } } })
  m.emit('user/message', { id: 'odd-say', content: [{ type: 'text', text: '一句' }], source: { kind: 'user', rpcId: 'say-2026-11-16-1-1' } })
  ok(call('her_recall')?.info?.code === 'AUDIENCE_GATE_BRIDGE' && await downgraded() === 'enforce 5 0', `l12 主人的轮里插进看分享的人说的、经 /say 递的：照挡，门不退步（${await downgraded()}）`)
  ok(!warns(m).some((t) => t.includes('太老')), 'l13 看不出 dsh-fish 的版本：不说它太老')
  // 桥这边看是主人的轮，插件那边有递来的话：看它判定里写的是哪几种
  m.endTurn(4)
  m.turn(5, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
  const denied = (uncertainKinds) => ({ action: 'deny', cls: 'gate', kinds: ['owner', 'unknown'], startSeq: globalThis[Symbol.for('fish-ledger/bridge-gate')].bySession.get(MAIN_SESSION).startSeq, ...(uncertainKinds === undefined ? {} : { uncertainKinds }) })
  ok(call('her_recall', denied(['kind|subagent-settled']))?.info?.code === 'AUDIENCE_GATE_BRIDGE' && await downgraded() === 'enforce 6 0', 'l10 只有插件那边认不清、说了是递来的话：照挡，不退')
  // 别的认不清的照旧退一步，收回来再试下一种
  const slips = {
    '晚到的选项回答': () => odd('user-question-reply'),
    '递来的话里还夹着别的': () => { odd('subagent-settled'); odd('brand-new-source') },
    '插件没说是哪种': () => call('her_recall', denied()),
    '判定自己出错': () => { odd('subagent-settled'); try { m.runGuards({ name: 'qq_history', arguments: new Proxy({}, { get () { throw new Error('坏了') } }) }) } catch { /* 后面的挡板也读参数 */ } },
  }
  const rearm = async () => {
    writeFileSync(join(process.env.FISH_LEDGER_DIR, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', classes: {}, allowTools: [], blockTools: [], allowPaths: [], autoAudit: 'uncertain-only', rearm: new Date().toISOString(), heardSticky: false }))
    await new Promise((r) => setTimeout(r, 20))
  }
  let t = 5
  for (const [what, slip] of Object.entries(slips)) {
    await rearm()
    call('her_recall')
    const before = await downgraded()
    slip()
    call('her_recall')
    const after = await downgraded()
    ok(/^enforce /.test(before) && /^enforce\+uncertain-only /.test(after), `l11 ${what}：照旧算误挡，退一步（${before} → ${after}）`)
    m.endTurn(t); t += 1
    m.turn(t, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
  }
  m.logs.length = 0
  await rearm()
  odd('user-question-reply')
  call('her_recall'); call('her_recall')
  const hit = warns(m).filter((t) => t.includes('门误挡了'))
  ok(hit.length === 1 && hit[0].includes(`在 ${join(process.env.FISH_LEDGER_DIR, 'gate.json')} 里加上`) && /"rearm": "\d{4}-/.test(hit[0]), `l5 自动退了一步：告警一次，写明怎么收回来（${hit[0] ?? '没有'}）`)
  delete process.env.FISH_LEDGER_TEST

  // dsh-fish 1.4.5 和更早的，主人在它页面上说的话和来客的分不开，挡了要说一声
  for (const [version, times] of [['1.4.5', 1], ['1.4.6', 0]]) {
    const w = await mount({ tmp: at(`old-say-${version}`), identity: await identity(), test: false })
    writeFileSync(join(w.fishRoot, 'instance.json'), JSON.stringify({ version }))
    let denied = 0
    for (const n of [1, 2]) {
      w.turn(n, '在吗', { kind: 'user', rpcId: `say-2026-11-16-1-${n}` })
      denied += w.runGuards({ name: 'her_recall', arguments: {} })?.info?.code === 'AUDIENCE_GATE_BRIDGE' ? 1 : 0
      w.endTurn(n)
    }
    const old = warns(w).filter((t) => t.includes(`dsh-fish ${version} 太老`) && t.includes('更新到 1.4.6'))
    ok(denied === 2 && old.length === times, `l14 dsh-fish ${version}，页面上递来的话挡了：${times ? '说一次要更新' : '不说'}（挡 ${denied}，说 ${old.length}）`)
    await w.dispose?.()
  }

  // 没有 gate.json：给的是能直接存成文件的一整份，照着写真的收得回来。连账本目录也没有：只记在内存里，说重启
  const slip = async (name, dir) => {
    const w = await mount({ tmp: at(name), identity: await identity(), test: false, env: { FISH_LEDGER_DIR: dir } })
    w.turn(1, '在吗', { kind: 'user', clientTimeZone: 'UTC' })
    w.emit('user/message', { id: 'odd', content: [{ type: 'text', text: '选第二个' }], source: { kind: 'user-question-reply' } })
    w.runGuards({ name: 'her_recall', arguments: {}, agent: w.mainAgent })
    return { w, text: warns(w).find((t) => t.includes('门误挡了')) ?? '' }
  }
  const bare = at('bare-ledger')
  mkdirSync(bare, { recursive: true })
  const b = await slip('bare', bare)
  b.w.runGuards({ name: 'her_recall', arguments: {}, agent: b.w.mainAgent })
  ok(count(warns(b.w), /门误挡了/) === 1, 'l6a 没写之前：不再说第二遍')
  const whole = /新建 (\S+gate\.json)，写 (\{.*?\})，/.exec(b.text)
  ok(whole !== null && whole[1] === join(bare, 'gate.json'), `l6 账本目录在、没有 gate.json：叫人新建，给一整份（${b.text.slice(0, 200)}）`)
  if (whole !== null) {
    writeFileSync(whole[1], JSON.stringify({ ...JSON.parse(whole[2]), rearm: new Date(Date.now() + 1000).toISOString() }))
    b.w.runGuards({ name: 'her_recall', arguments: {}, agent: b.w.mainAgent })
    ok(count(warns(b.w), /门误挡了/) === 2, 'l7 照着写了：门真的收回来过（同样一轮又误挡一次，又退一步）')
  }
  delete process.env.FISH_LEDGER_DIR
})

// ---- 14. 证据账：主人没有 QQ 的账本 ----
await part('14. 证据账', async () => {
  const L = await import('@mochi-fish/ledger-core')
  const book = (name, qq) => {
    const dir = ledgerRoot(name, { mode: 'enforce' })
    const salt = 'ab'.repeat(32)
    writeFileSync(join(dir, 'salt'), salt + '\n')
    const qqPrivate = qq === null ? null : L.pseudoId(Buffer.from(salt, 'hex'), 'qq:private', qq)
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ schema: 1, epoch: 1, createdAt: '2026-01-01T00:00:00.000Z', tzOffsetMin: 540, owner: { qqPrivate } }))
    return dir
  }
  const noQq = await identity()
  noQq.owner.ids = { telegram: ['1000000001'] }
  const state = async (name, id, qq) => {
    const m = await mount({ tmp: at(name), identity: id, env: { FISH_LEDGER_DIR: book(`${name}-book`, qq) } })
    await until(async () => !['loading', 'starting', null, undefined].includes((await m.readStatus()).ledger?.state))
    const l = (await m.readStatus()).ledger
    m.unload()
    return `${l?.state}/${l?.reason ?? ''}`
  }
  const got = { both: await state('book-none', noQq, null), id: await state('book-id', await identity(), null), book: await state('book-book', noQq, OWNER), same: await state('book-same', await identity(), OWNER) }
  ok(got.both.startsWith('on/') && got.same.startsWith('on/'), `e1 两边都没有 QQ、两边是同一个号：照记（${got.both}、${got.same}）`)
  ok(got.id === 'off/owner-mismatch' && got.book === 'off/owner-mismatch', `e2 只有一边有 QQ：停下不记（${got.id}、${got.book}）`)
  delete process.env.FISH_LEDGER_DIR
})

// ---- 15. 改了插件配置，宿主把桥卸掉重挂：Telegram 那一头 ----
await part('15. 桥重挂，Telegram', async () => {
  const m = await mount({ tmp: at('tg-again'), identity: await identity() })
  writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}') // 一条一轮
  const adapter = { tool: { name: 'telegram', execute: () => ({ ok: true }) }, send: async () => ['1'], messageKey: (c, id) => `${c}:${id}` }
  const attach = () => m.listeners['mochi-fish/telegram'][0](adapter)
  const old = attach()
  ok(old.gone() === false && old.ready() && await old.receive('一', null, null, { id: 1 }) === true && await old.receiveGuest('二', '10004', '访客', { id: 2 }) === true && m.prompts.length === 2, 't1 桥在的时候照常收')
  m.unload()
  ok(old.gone() === true && !old.ready() && await old.receive('三', null, null, { id: 3 }) === false && await old.receiveGuest('四', '10004', '访客', { id: 4 }) === false && m.prompts.length === 2, 't2 卸了的那一份不再往她那里递，答「没收」，fish-telegram 就不往前记编号')
  let rang = 0
  let next
  m.listeners['mochi-fish/telegram-ready'] = [() => { rang += 1; old.close(); next = attach() }] // fish-telegram 0.1.5：听到就放开旧的、接上新的
  m.mod.apply(m.ctx, { identityFile: m.identityFile })
  ok(rang === 1 && next.gone() === false && await next.receive('三', null, null, { id: 3 }) === true && m.prompts.length === 3, 't3 重挂的那一份起来喊一声，接上以后照常收')
  ok(attach() === false, 't4 接着的时候别人接不进来')
})

done(root)
