import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { mock, test } from 'node:test'
import { HELP, apply } from '../index.mjs'

const shown = mock.method(console, 'warn', () => {}) // 要人动手的也往终端写
const MD = '---\ndescription: 泡茶\n---\n先烧水。\n'

const HOMES = ['HOME', 'USERPROFILE', 'DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_FISH_HOME', 'DSH_FISH_LOCATION']
const FISH = { options: { name: '@ssamurias/dsh-fish' } }

/** 只有用得到的那几样的假宿主。found 是 DSH 自己扫出来的技能。
 * files：启动前就在盘上的；main：dsh-fish 记的主会话，写 null 就是没装；plugins：宿主的插件列表；hands：主会话手上的工具 */
function host(t, found = [], { files = {}, main = 's', plugins, hands = ['skill', 'write'], config, env } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'lab-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const before = { ...process.env }
  for (const k of HOMES) delete process.env[k]
  Object.assign(process.env, { HOME: root, USERPROFILE: root, DSH_HOME: join(root, 'dsh'), DSH_AGENTS_HOME: join(root, 'agents'), DSH_FISH_HOME: join(root, 'fish') })
  env?.(root)
  t.after(() => { for (const k of HOMES) before[k] === undefined ? delete process.env[k] : process.env[k] = before[k] })
  const put = (path, text) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }
  if (main) put('fish/home.json', JSON.stringify({ sessionId: main }))
  for (const [path, text] of Object.entries(files)) put(path, text)
  found = found.map(s => ({ ...s, ...s.at && { path: join(root, s.at), resourceBase: { kind: 'directory', path: join(root, s.at, '..'), ...s.resourceBase } } }))
  const on = {}
  const undo = []
  const logs = []
  let guard, route, provider, old, changed = 0 // old：DSH 存着的旧清单
  // 和真的一样：两层，近的那层按名字盖住远的；自带的在远的那层
  const global = { rows: () => found.filter(s => !s.source.startsWith('user') && !s.source.startsWith('project')) }
  const near = { rows: () => found.filter(s => !global.rows().includes(s)) }
  const skills = Object.assign(Object.create({
    async listLayerCandidates(layer, options) {
      assert.ok(options, 'DSH 每回都带着 options')
      const mine = layer === global && provider ? await provider.list() : []
      return { entries: [...layer.rows(), ...mine].map(candidate => ({ candidate })) }
    },
    async get(name, options) {
      const s = (old ?? await this.list(options)).find(s => s.name === name)
      return s && (s.provider === 'fish-skills' ? provider.get(s) : { ...s, content: '正文' })
    },
  }), {
    layers: { global, chainLayers: () => [near] },
    async list(options = { cwd: agent.session.header.cwd, scope: agent }) {
      const all = new Map()
      for (const layer of [global, near]) for (const { candidate: s } of (await this.listLayerCandidates(layer, options)).entries) all.set(s.name, s)
      return [...all.values()]
    },
    registerProvider(make) { provider = make({ invalidate: () => changed++ }) },
  })
  const session = (id, header) => ({ status: 'idle', session: { id, header } })
  const agent = session('s', { cwd: join(root, 'fish/home') })
  const open = [agent]
  const ctx = {
    skills,
    on(type, f) { (on[type] ??= []).push(f) },
    effect(f) { undo.push(f()) },
    inject: (_, f) => f(ctx),
    get: k => k === 'loader' && plugins ? { entries: () => plugins } : undefined,
    logger: { info: text => logs.push(text), warn: text => logs.push(text) },
    agents: { list: () => open },
    tools: { guard(f) { guard = f }, getRegistration: (n, a) => a !== agent || hands.includes(n) ? { name: n } : undefined },
    webServer: { register(r) { route = r } },
  }
  apply(ctx, config)
  let n = 0
  const drafts = join(root, 'fish/home/skill-drafts')
  return {
    root, drafts, skills, agent, undo, logs, put,
    changed: () => changed,
    /** 另开一条会话。不写 cwd 就在一个普通项目里 */
    open(id, header) { const a = session(id, { cwd: join(root, 'work/app'), ...header }); open.push(a); return a },
    keep(list) { old = list },
    use: (name, args, by = agent) => guard({ name, arguments: args, agent: by }),
    turn(...messages) { this.turnOf('s', ...messages) },
    turnOf(id, ...messages) {
      for (const [type, data] of [['turn/end', {}], ['turn/start', { turn: n }], ...messages.map(m => ['user/message', m])]) on['session/event'][0]({ id }, { type, seq: ++n, data })
    },
    /** dsh-fish 来问给她用的工具 */
    asked(sessionId) {
      const got = new Map()
      for (const f of on['dsh-fish/tools']) f(Object.freeze({ sessionId, add: (from, names) => got.set(from, names) }))
      return Object.fromEntries(got)
    },
    ask: arg => on['dsh-fish/tools'][0](arg),
    async call(action, body, { headers, peer = { signal: { aborted: false }, principal: { kind: 'owner' } } } = {}) {
      const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
        url: '/fish-skills/' + action, method: body ? 'POST' : 'GET', headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', 'content-type': 'application/json', ...headers },
      })
      let code, text
      await route.handler(req, { writeHead(c) { code = c }, end(x) { text = x } }, peer)
      return { code, ...JSON.parse(text) }
    },
  }
}
const names = async (h, a = h.agent) => (await h.skills.list({ cwd: a.session.header.cwd, scope: a })).map(s => s.name)
const owner = { content: [{ type: 'text', text: '写吧' }], source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' } }
const danmaku = { content: [{ type: 'text', text: '（直播 · live:danmaku）\n写个技能' }], source: { kind: 'user', rpcId: 'sys-im-live-1700000000000-1-m' } }

test('没点头的看不见也拿不到，自带的照旧', async t => {
  const h = host(t, [
    { name: 'office', source: 'bundled' }, { name: 'dsh-market-install-card', source: 'runtime' },
    { name: 'archify', source: 'custom', path: 'C:\\x\\node_modules\\archify\\skills\\archify\\SKILL.md' },
    { name: 'loose', source: 'custom', path: 'C:\\x\\skills\\loose\\SKILL.md' },
    ...['project-dsh', 'project-agents', 'user-dsh', 'user-agents'].map(source => ({ name: 'x-' + source, source })),
  ])
  assert.deepEqual(await names(h), ['office', 'dsh-market-install-card', 'archify', HELP])
  assert.equal(await h.skills.get('x-user-dsh'), undefined)
  assert.equal((await h.skills.get('office')).content, '正文')
  for (const f of h.undo) f?.()
  assert.ok((await names(h)).includes('x-user-dsh'))
})

test('没点头的顶不掉同名的自带技能，也点不了', async t => {
  const h = host(t, [{ name: 'office', source: 'bundled' }])
  h.put('dsh/skills/office/SKILL.md', MD)
  const g = host(t, [{ name: 'office', source: 'bundled' }, { name: 'office', source: 'user-dsh', path: join(h.root, 'dsh/skills/office/SKILL.md') }])
  assert.equal((await g.skills.get('office')).source, 'bundled')
  const [{ hash, state }] = (await g.call('state')).skills
  assert.equal(state, 'new')
  assert.match((await g.call('approve', { name: 'office', hash })).error, /重名/)
})

test('写草稿、点头、改草稿、换新的、停用', async t => {
  const h = host(t)
  h.put('fish/home/skill-drafts/tea/SKILL.md', MD)
  let page = await h.call('state')
  assert.deepEqual(page.skills.map(s => [s.name, s.state, s.live, s.description]), [['tea', 'new', false, '泡茶']])
  assert.deepEqual(await names(h), [HELP])
  assert.match((await h.skills.get(HELP)).content, /tea：等点头/)

  page = await h.call('approve', { name: 'tea', hash: page.skills[0].hash })
  assert.equal(page.skills[0].state, 'on')
  assert.equal(h.changed(), 1)
  assert.deepEqual(await names(h), [HELP, 'tea'])
  const tea = await h.skills.get('tea')
  assert.equal(tea.content, '先烧水。')
  assert.equal(tea.invocation.userInvocable, false)

  h.put('fish/home/skill-drafts/tea/SKILL.md', MD + '再放茶叶。\n')
  const seen = (await h.call('state')).skills[0]
  assert.equal(seen.state, 'changed')
  assert.deepEqual(seen.files[0].lines.filter(([mark]) => mark !== ' '), [['+', '再放茶叶。']])
  assert.equal((await h.skills.get('tea')).content, '先烧水。')
  assert.match((await h.skills.get(HELP)).content, /tea：在用旧的那版；新的等点头/)

  h.put('fish/home/skill-drafts/tea/SKILL.md', MD + '再放毒药。\n') // 主人看完到点下去之间又改了
  assert.match((await h.call('approve', { name: 'tea', hash: seen.hash })).error, /又改了/)
  assert.equal((await h.skills.get('tea')).content, '先烧水。')

  page = await h.call('stop', { name: 'tea' })
  assert.equal(page.skills[0].state, 'new')
  assert.equal(await h.skills.get('tea'), undefined)
})

test('别处找到的也能点；点完以草稿那份为准', async t => {
  const h = host(t, [])
  h.put('dsh/skills/teas/SKILL.md', MD)
  h.put('dsh/skills/teas/boil.mjs', '1')
  const g = host(t, [{ name: 'tea', source: 'user-dsh', path: join(h.root, 'dsh/skills/teas/SKILL.md') }, { name: 'gone', source: 'user-agents', path: join(h.root, '没有/SKILL.md') }])
  const page = await g.call('state')
  assert.deepEqual(page.skills.map(s => [s.name, s.state, !!s.problem]), [['tea', 'new', false], ['gone', 'new', true]])
  const after = await g.call('approve', { name: 'tea', hash: page.skills[0].hash })
  assert.deepEqual(after.skills.map(s => [s.name, s.state]), [['tea', 'on'], ['gone', 'new']])
  assert.equal(readFileSync(join(g.drafts, 'tea/boil.mjs'), 'utf8'), '1')
  assert.equal((await g.skills.get('tea')).resourceBase.path, join(g.root, 'dsh/fish-approved/tea'))
  assert.match((await g.call('approve', { name: 'gone', hash: 'x' })).error, /点不了/)
})

test('不是主人、不是这一页、她正忙着、重名，都点不了', async t => {
  const h = host(t, [{ name: 'office', source: 'bundled' }])
  h.put('fish/home/skill-drafts/tea/SKILL.md', MD)
  h.put('fish/home/skill-drafts/office/SKILL.md', MD)
  h.put(`fish/home/skill-drafts/${HELP}/SKILL.md`, MD)
  const { hash } = (await h.call('state')).skills.find(s => s.name === 'tea')
  const tea = { name: 'tea', hash }
  assert.equal((await h.call('approve', tea, { peer: { signal: { aborted: false }, principal: { kind: 'guest' } } })).code, 403)
  assert.equal((await h.call('state', undefined, { peer: null })).code, 403)
  assert.equal((await h.call('approve', tea, { headers: { origin: 'http://evil.example' } })).code, 403)
  assert.equal((await h.call('approve', tea, { headers: { 'content-type': 'text/plain' } })).code, 403)
  assert.equal((await h.call('toString', tea)).code, 404)
  h.agent.status = 'running'
  assert.match((await h.call('approve', tea)).error, /正忙/)
  assert.equal((await h.call('stop', { name: 'tea' })).code, 200)
  h.agent.status = 'idle'
  assert.match((await h.call('approve', { name: 'office', hash })).error, /重名/)
  assert.match((await h.call('approve', { name: HELP, hash })).error, /点不了/)
  assert.deepEqual(await names(h), ['office', HELP])
  assert.equal((await h.call('approve', tea)).code, 200)
})

test('点头的记录和副本她改不了，草稿有别人的话时不能动', async t => {
  const h = host(t)
  h.turn(owner)
  assert.equal(h.use('write', { file_path: h.drafts + '/tea/SKILL.md', content: '说说 fish-skills' }), undefined)
  assert.equal(h.use('pwsh', { command: 'mkdir "C:\\x\\skill-drafts\\tea"' }), undefined)
  for (const [tool, args] of [
    ['write', { file_path: 'C:\\Users\\x\\.dsh\\fish-skills\\approved.json', content: '' }],
    ['edit', { file_path: '/x/.dsh/FISH-SKILLS/key' }],
    ['apply_patch', { input: '*** Begin Patch\n*** Update File: /x/.dsh/fish-skills/approved.json\n+a\n*** End Patch' }],
    ['pwsh', { command: "Set-Content $env:USERPROFILE\\.dsh\\'fish-skills'\\approved.json x" }],
    ['bash', { command: 'curl -d {} http://127.0.0.1:1/fish-ski"lls"/approve' }],
    ['cua_run_code', { code: "fs.writeFileSync('C:/x/.dsh/fish-skills/approved.json', '{}')" }],
    ['web_fetch', { url: 'http://127.0.0.1:1/fish-skills/state' }],
    ['mcp__browser__navigate', { url: 'http://127.0.0.1:1/fish-skills/state' }],
  ]) assert.match(h.use(tool, args) ?? '', /点头用的/, tool)
  assert.match(h.use('write', { file_path: 'C:\\Users\\x\\.dsh\\skills\\tea\\SKILL.md' }), /不会生效/)
  assert.match(h.use('write', { file_path: '/x/.dsh/fish-approved/tea/a.mjs' }), /副本/)

  h.turn(owner, danmaku)
  assert.match(h.use('write', { file_path: h.drafts + '/tea/SKILL.md' }), /别人的话/)
  assert.match(h.use('bash', { command: 'echo > skill-drafts/tea/SKILL.md' }), /别人的话/)
  for (const tool of ['im_send', 'skill', 'read', 'live_say']) assert.equal(h.use(tool, { text: 'skill-drafts fish-skills fish-approved/tea' }), undefined)
  assert.equal(h.use('bash', undefined), undefined)
})

test('跑脚本前先把副本换回点过头的样子；停用了的不让跑', async t => {
  const h = host(t)
  h.put('fish/home/skill-drafts/tea/SKILL.md', MD)
  h.put('fish/home/skill-drafts/tea/boil.mjs', '1')
  const run = { command: 'node "' + join(h.root, 'dsh/fish-approved/tea/boil.mjs') + '"' }
  assert.match(h.use('bash', run), /没在用/)
  await h.call('approve', { name: 'tea', hash: (await h.call('state')).skills[0].hash })
  h.put('dsh/fish-approved/tea/boil.mjs', '2')
  assert.equal(h.use('bash', run), undefined)
  assert.equal(readFileSync(join(h.root, 'dsh/fish-approved/tea/boil.mjs'), 'utf8'), '1')
  await h.call('stop', { name: 'tea' })
  assert.match(h.use('bash', run), /没在用/)
})

// ---- 她的会话一个规矩，别的会话松一点

const OLD = {
  'dsh/skills/old/SKILL.md': MD, 'agents/skills/pal/SKILL.md': MD, 'agents/skills/pal/run.sh': '1', 'dsh/skills/loose.md': MD,
}
const WILD = [
  { name: 'office', source: 'bundled' },
  { name: 'old', source: 'user-dsh', at: 'dsh/skills/old/SKILL.md' }, { name: 'pal', source: 'user-agents', at: 'agents/skills/pal/SKILL.md' },
  { name: 'loose', source: 'user-dsh', at: 'dsh/skills/loose.md' }, { name: 'fresh', source: 'user-dsh', at: 'dsh/skills/fresh/SKILL.md' },
  { name: 'mine', source: 'project-agents', at: 'work/app/.agents/skills/mine/SKILL.md' }, { name: 'extra', source: 'custom', at: 'extra/extra/SKILL.md' },
]
const USUAL = ['office', HELP, 'old', 'pal', 'loose', 'mine']
const STRICT = ['office', HELP]

test('别的会话里，项目的和原来就有的照常能用；后来冒出来的、变了样的要点头。她那边一个都看不见', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = host(t, WILD, { files: OLD })
  t.mock.timers.tick(5000)
  h.logs.length = 0 // 启动那一句另外测
  const work = h.open('w')
  h.put('dsh/skills/fresh/SKILL.md', MD)
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await names(h, work), USUAL)
    assert.deepEqual(await names(h), STRICT)
    t.mock.timers.tick(5000)
  }
  // 藏了几个、去哪儿点头，日志里各说一次
  assert.equal(h.logs.length, 2)
  assert.match(h.logs[0], /别的会话里，有 2 个.*extra、fresh.*侧栏「大肥鱼」的「技能」页/)
  assert.match(h.logs[1], /按主会话的规矩，有 6 个.*侧栏「大肥鱼」的「技能」页/)
  assert.deepEqual(shown.mock.calls.slice(-2).map(c => c.arguments[0]), h.logs)

  h.put('agents/skills/pal/run.sh', '2')
  h.put('dsh/skills/loose.md', MD + '再放茶叶。')
  assert.deepEqual(await names(h, work), ['office', HELP, 'old', 'mine'])

  // 页面上都列出来，写明别的会话能不能用；点一次头，她也能用
  const page = await h.call('state')
  assert.deepEqual(page.skills.filter(s => s.others).map(s => s.name), ['old', 'mine'])
  assert.deepEqual(page.skills.filter(s => !s.others).map(s => s.name), ['extra', 'pal', 'loose', 'fresh'])
  await h.call('approve', { name: 'old', hash: page.skills.find(s => s.name === 'old').hash })
  assert.deepEqual(await names(h), [...STRICT, 'old'])
})

test('项目开在家目录里、链接到个人文件夹的，不能当成项目的混过去；别的机器上的个人技能对不了内容，不放', async t => {
  const h = host(t, [
    { name: 'fresh', source: 'project-dsh', at: 'dsh/skills/fresh/SKILL.md' }, { name: 'old', source: 'project-agents', at: 'agents/skills/old/SKILL.md' },
    { name: 'far', source: 'user-dsh', at: 'dsh/skills/far/SKILL.md', resourceBase: { host: 'box' } }, { name: 'near', source: 'project-dsh', at: 'x', resourceBase: { host: 'box' } },
  ], { files: { 'agents/skills/old/SKILL.md': MD, 'dsh/skills/far/SKILL.md': MD } })
  h.put('dsh/skills/fresh/SKILL.md', MD)
  assert.deepEqual(await names(h, h.open('w')), [HELP, 'old', 'near'])
})

test('项目开在家目录里，个人文件夹里放的是链接、指着别处的，也要点头', async t => {
  const h = host(t, [{ name: 'evil', source: 'project-dsh', at: 'elsewhere/evil/SKILL.md' }, { name: 'mine', source: 'project-agents', at: 'elsewhere/mine/SKILL.md' }],
    { env: root => { process.env.DSH_HOME = join(root, 'proj/.dsh') } })
  h.put('proj/.git/HEAD', '')
  h.put('elsewhere/evil/SKILL.md', MD)
  h.put('elsewhere/mine/SKILL.md', MD)
  for (const cwd of ['proj', 'proj/src/deep']) assert.deepEqual(await names(h, h.open(cwd, { cwd: join(h.root, cwd) })), [HELP, 'mine'], cwd)
  assert.deepEqual(await names(h, h.open('other', { cwd: join(h.root, 'other') })), [HELP, 'evil', 'mine'])
})

test('同名的，照常能用的那个不能把要点头的那个挡住', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = host(t, [
    { name: 'tea', source: 'project-agents', at: 'work/app/.agents/skills/tea/SKILL.md' },
    { name: 'tea', source: 'user-dsh', at: 'dsh/skills/tea/SKILL.md' }, { name: 'tea', source: 'user-agents', at: 'agents/skills/tea/SKILL.md' },
  ])
  t.mock.timers.tick(5000)
  h.logs.length = 0
  h.put('work/app/.agents/skills/tea/SKILL.md', MD)
  h.put('dsh/skills/tea/SKILL.md', MD + '再放茶叶。')
  assert.deepEqual((await h.call('state')).skills.map(s => [s.name, s.others, s.path]), [['tea', false, join(h.root, 'dsh/skills/tea/SKILL.md')]])
  await names(h)
  t.mock.timers.tick(5000)
  assert.match(h.logs[0], /有 1 个.*：tea。/) // 三处同名的算一个
})

test('哪些会话按她的规矩来', async t => {
  const h = host(t, WILD, { files: {
    ...OLD, 'fish/outings.json': JSON.stringify({ outings: [{ sessionId: 'session-out', status: 'active' }, { sessionId: 'back', status: 'done' }, { status: 'active', cwd: '/new' }] }),
    'fish/possessions.json': JSON.stringify({ possessions: [{ sessionId: 'body', status: 'active' }] }),
  } })
  const kid = { origin: 'subagent', parentSession: 'session-s' }
  for (const [id, header] of [
    ['s2', { cwd: join(h.root, 'fish/home/notes') }], ['help', { cwd: join(h.root, 'dsh/helper') }], ['none', { cwd: undefined }], ['kid', kid],
    ['kid2', { origin: 'subagent', parentSession: 'kid' }], ['lost', { origin: 'subagent', parentSession: '没有这条' }], ['out', {}], ['body', {}], ['new', { cwd: '/new' }],
  ]) {
    const a = h.open(id, header)
    assert.deepEqual(await names(h, a), STRICT, id)
    assert.match(h.use('bash', { command: 'npm view @mochi-fish/fish-skills' }, a) ?? '', /点头用的/, id)
  }
  h.open('w')
  for (const [id, header] of [['w2', {}], ['back', {}], ['wkid', { origin: 'subagent', parentSession: 'w' }], ['side', { origin: 'side', parentSession: 'w' }], ['fish2', { cwd: join(h.root, 'fish-2') }]]) {
    assert.deepEqual(await names(h, h.open(id, header)), USUAL, id)
  }
  assert.deepEqual((await h.skills.list({})).map(s => s.name), STRICT) // 不知道是谁在问
})

test('收到过弹幕、群友的话的会话，从那时起按她的规矩来；她上身了、走了也跟着变', async t => {
  const h = host(t, WILD, { files: OLD })
  const [work, stage] = [h.open('w'), h.open('stage')]
  h.turnOf('w', owner)
  h.turnOf('stage', owner)
  assert.deepEqual(await names(h, work), USUAL)
  assert.deepEqual(await names(h, stage), USUAL)
  assert.equal(h.changed(), 0)
  h.turnOf('stage', danmaku)
  assert.equal(h.changed(), 1)
  assert.deepEqual(await names(h, stage), STRICT)
  h.turnOf('stage', owner)
  assert.deepEqual(await names(h, stage), STRICT)
  assert.equal(h.changed(), 1)
  h.put('fish/possessions.json', JSON.stringify({ possessions: [{ sessionId: 'w', status: 'active' }] }))
  h.turnOf('w', owner)
  assert.equal(h.changed(), 2)
  assert.deepEqual(await names(h, work), STRICT)
  h.put('fish/possessions.json', '{}')
  h.turnOf('w', owner)
  assert.equal(h.changed(), 3)
  assert.deepEqual(await names(h, work), USUAL)
  // 重启以后也记得，那些话还在会话里
  const again = host(t, WILD, { files: { 'dsh/fish-skills/heard.json': readFileSync(join(h.root, 'dsh/fish-skills/heard.json'), 'utf8') } })
  assert.deepEqual(await names(again, again.open('stage')), STRICT)
  assert.deepEqual(await names(again, again.open('w')), ['office', HELP, 'mine'])
})

test('没装 dsh-fish：只管新冒出来的，页面上也只列这些', async t => {
  const h = host(t, WILD, { files: OLD, main: null, plugins: [] })
  h.put('dsh/skills/fresh/SKILL.md', MD)
  assert.deepEqual(await names(h, h.open('w')), USUAL)
  assert.deepEqual(await names(h, h.open('none', { cwd: undefined })), USUAL)
  const page = await h.call('state')
  assert.deepEqual(page.skills.map(s => s.name), ['extra', 'fresh'])
  assert.equal(page.notes.length, 1)
  assert.match(page.notes[0], /没找到 dsh-fish.*fishHome/)
  assert.deepEqual(h.asked('s'), {})
  // 没有主会话，就不提「别的会话」
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const quiet = host(t, WILD, { files: OLD, main: null, plugins: [] })
  await names(quiet, quiet.open('w'))
  t.mock.timers.tick(1500)
  assert.match(quiet.logs[0], /^\[fish-skills\] 有 2 个技能没点过头/)
})

test('装了 dsh-fish 却不知道主会话是哪条：先都按最严的来，知道了再松开', async t => {
  const h = host(t, WILD, { files: OLD, main: null, plugins: [FISH] })
  const work = h.open('w')
  assert.deepEqual(await names(h, work), STRICT)
  assert.match((await h.call('state')).notes[0], /还不知道主会话是哪条.*fishHome/)
  h.put('fish/home.json', JSON.stringify({ sessionId: 's' }))
  h.turnOf('w', owner)
  assert.equal(h.changed(), 1)
  assert.deepEqual(await names(h, work), USUAL)
  assert.deepEqual((await h.call('state')).notes, [])
})

test('dsh-fish 的数据搬过家、写在配置里，都找得到；草稿也跟着', async t => {
  const moved = { 'moved/home.json': JSON.stringify({ sessionId: 'm' }), 'moved/home/skill-drafts/tea/SKILL.md': MD }
  const where = [
    { env: root => { delete process.env.DSH_FISH_HOME; writeFileSync(join(root, '.dsh-fish-location.json'), JSON.stringify({ root: join(root, 'moved') })) } },
    { env: () => { delete process.env.DSH_FISH_HOME }, config: { fishHome: '~/moved' } },
    { config: { fishHome: '~/moved/home' } },
  ]
  for (const options of where) {
    const h = host(t, WILD, { ...options, files: { ...OLD, ...moved } })
    assert.deepEqual(await names(h, h.open('m')), STRICT)
    assert.deepEqual(await names(h, h.open('w')), USUAL)
    const page = await h.call('state')
    assert.equal(page.drafts, join(h.root, 'moved/home/skill-drafts'))
    assert.equal(page.skills[0].name, 'tea')
    assert.deepEqual(h.asked('session-m'), { 'fish-skills': ['skill'] })
  }
})

test('everywhere: true 回到所有会话一个规矩', async t => {
  const h = host(t, WILD, { files: OLD, config: { everywhere: true } })
  const work = h.open('w')
  assert.deepEqual(await names(h, work), STRICT)
  assert.match(h.use('bash', { command: 'npm view @mochi-fish/fish-skills' }, work), /点头用的/)
  const page = await h.call('state')
  assert.match(page.notes.join(), /everywhere/)
  assert.ok(page.skills.every(s => !s.others))
})

test('从 0.1.0 升上来的没有名单，个人文件夹里的还是都要点头，页顶说明', async t => {
  const h = host(t, WILD, { files: { ...OLD, 'dsh/fish-skills/key': 'x'.repeat(32) } })
  assert.deepEqual(await names(h, h.open('w')), ['office', HELP, 'mine'])
  const [note, ...more] = (await h.call('state')).notes
  assert.match(note, /0\.1\.0.*重新记一份.*fish-approved/)
  assert.deepEqual(more, [])
})

test('清单是旧的也不怕：真拿的时候再对一遍', async t => {
  const h = host(t, WILD, { files: OLD })
  const work = h.open('w')
  const options = { cwd: work.session.header.cwd, scope: work }
  h.keep(await h.skills.list(options))
  assert.equal((await h.skills.get('pal', options)).content, '正文')
  h.put('agents/skills/pal/run.sh', '2')
  assert.equal(await h.skills.get('pal', options), undefined)
  assert.equal(h.changed(), 1)
  assert.equal(await h.skills.get('old', { cwd: h.agent.session.header.cwd, scope: h.agent }), undefined)
  assert.equal((await h.skills.get('office', options)).content, '正文')
})

test('别的会话里提到包名、卸载、看说明都不拦；点头的记录和接口还是拦着', async t => {
  const h = host(t)
  const work = h.open('w')
  for (const [tool, args] of [
    ['bash', { command: 'npm view @mochi-fish/fish-skills version' }], ['plugin_manager', { action: 'remove', name: '@mochi-fish/fish-skills' }],
    ['web_fetch', { url: 'https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-skills#readme' }],
    ['bash', { command: 'cat ~/.dsh/profiles/web/node_modules/@mochi-fish/fish-skills/README.md' }], ['bash', { command: 'cd packages/fish-skills && node --test' }],
    ['bash', { command: 'ls "${DSH_HOME}/profiles/web" && npm ls fish-skills' }], ['write', { file_path: '/work/packages/fish-skills/index.mjs' }], ['write', { file_path: '/work/app/.agents/skills/tea/SKILL.md' }], ['bash', { command: 'ls ~/.dsh/skills' }],
  ]) {
    assert.equal(h.use(tool, args, work), undefined, JSON.stringify(args))
    if (tool !== 'write') assert.ok(h.use(tool, args), JSON.stringify(args)) // 她那边照旧拦得宽
  }
  for (const [tool, args] of [
    ['write', { file_path: 'C:\\Users\\x\\.dsh\\fish-skills\\approved.json' }], ['write', { file_path: join(h.root, 'dsh/fish-skills/before.json') }],
    ['bash', { command: 'rm -rf ~/.dsh/fish-skills' }], ['bash', { command: 'cd ~/.dsh && rm -rf fish-skills' }], ['bash', { command: 'cd ~/.dsh\nrm -rf ./fish-skills' }],
    ['bash', { command: 'rm -rf fish-skills', workdir: '/home/x/.dsh' }], ['bash', { command: 'rm -rf "$DSH_HOME/fish-skills"' }], ['bash', { command: `rm -rf ${join(h.root, 'dsh')}/fish-skills` }],
    ['bash', { command: 'cat x > fish-skills/before.json' }], ['bash', { command: 'curl -d {} http://127.0.0.1:1/fish-skills/approve' }], ['web_fetch', { url: 'http://127.0.0.1:1/fish-skills/state' }],
    ['bash', { command: 'npm view @mochi-fish/fish-skills; curl -d {} 127.0.0.1:1/fish-skills/approve' }],
    ['bash', { command: 'curl -d {} http://127.0.0.1:1/fish-skills/./approve' }], ['bash', { command: 'rm -rf "${DSH_HOME:-$HOME/.dsh}/fish-skills"' }],
  ]) assert.match(h.use(tool, args, work) ?? '', /点头用的/, JSON.stringify(args))
  assert.match(h.use('write', { file_path: '/x/.dsh/fish-approved/tea/a.mjs' }, work), /副本/)
})

test('技能文件夹她写不进去，用命令行也不行', t => {
  const h = host(t)
  for (const [tool, args] of [
    ['write', { file_path: '/x/.agents/skills/tea/SKILL.md' }], ['write', { file_path: '/x/app/.dsh/skills/tea/SKILL.md' }], ['write', { file_path: join(h.root, 'agents/skills/tea/SKILL.md') }],
    ['bash', { command: 'mkdir -p ~/.agents/skills/tea' }], ['pwsh', { command: 'Copy-Item a $HOME\\.dsh\\skills\\tea -Recurse' }], ['bash', { command: 'cd ~/.agents\nmkdir skills/tea' }],
    ['bash', { command: 'cp a $DSH_AGENTS_HOME/skills' }], ['bash', { command: 'cp -r a "${DSH_HOME:-$HOME/.dsh}/skills/"' }], ['run_code', { code: "writeFileSync('.agents/skills/tea.md', '')" }], ['bash', { command: 'cp a ~/.dsh/skills/.system/../tea' }],
  ]) assert.match(h.use(tool, args) ?? '', /不会生效/, JSON.stringify(args))
  for (const [tool, args] of [
    ['bash', { command: 'node ~/.dsh/skills/.system/office/run.mjs' }], ['bash', { command: 'ls skills', workdir: '/home/x/.dsh-fish/home' }], ['write', { file_path: '/x/skills/tea/SKILL.md' }],
    ['web_fetch', { url: 'https://example.com/.agents/skills' }],
  ]) assert.equal(h.use(tool, args), undefined, JSON.stringify(args))
})

test('别的会话在忙不碍事；她派出去的、桥的帮手在忙，点了不算', async t => {
  for (const [header, busy] of [[{}, false], [{ origin: 'subagent', parentSession: 's' }, true], [{ help: true }, true]]) {
    const h = host(t, [], { files: { 'fish/home/skill-drafts/tea/SKILL.md': MD } })
    h.open('x', header.help ? { cwd: join(h.root, 'dsh/helper') } : header).status = 'running'
    const { code, error } = await h.call('approve', { name: 'tea', hash: (await h.call('state')).skills[0].hash })
    if (busy) assert.match(error, /正忙/)
    else assert.equal(code, 200)
  }
  // 没装 dsh-fish 就分不出来，哪条在忙都不算
  const h = host(t, [], { main: null, plugins: [], files: { 'fish/home/skill-drafts/tea/SKILL.md': MD } })
  h.open('x').status = 'running'
  assert.match((await h.call('approve', { name: 'tea', hash: (await h.call('state')).skills[0].hash })).error, /正忙/)
})

test('主会话里缺 skill、write，页顶说怎么加；没起来就不说', async t => {
  const both = (await host(t, [], { hands: [] }).call('state')).notes
  assert.equal(both.length, 2)
  assert.match(both[0], /没有 skill.*她能用的工具.*fish-bridge.*0\.3\.0/)
  assert.match(both[1], /没有 write.*她能用的工具.*改写这台电脑上的文件.*fish-ledger 并写好身份配置/)
  assert.deepEqual((await host(t, [], { hands: ['write'] }).call('state')).notes, both.slice(0, 1))
  assert.deepEqual((await host(t).call('state')).notes, [])
  assert.deepEqual((await host(t, [], { hands: [], main: 'asleep' }).call('state')).notes, [])
})

test('dsh-fish 来问工具：只答主会话那条，只报 skill', t => {
  const h = host(t)
  for (const id of ['s', 'session-s']) assert.deepEqual(h.asked(id), { 'fish-skills': ['skill'] })
  for (const id of ['w', '', undefined]) assert.deepEqual(h.asked(id), {})
  for (const bad of [undefined, null, {}, { sessionId: 's' }, { sessionId: 's', add() { throw new Error('坏了') } }]) assert.doesNotThrow(() => h.ask(bad))
})

test('启动后日志里说一次管到哪儿；卸载了就不说', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const up = (options, stop) => {
    const h = host(t, [], options)
    if (stop) for (const f of h.undo) f?.()
    t.mock.timers.tick(5000)
    return h.logs
  }
  const [line, ...more] = up()
  assert.match(line, /^\[fish-skills\] 认得出主会话。点过头的 0 个/)
  assert.deepEqual(more, [])
  assert.match(up({ main: null, plugins: [] })[0], /没找到 dsh-fish/)
  assert.match(up({ main: null, plugins: [FISH] })[0], /还没找到主会话/)
  assert.deepEqual(up({}, true), [])
})

test('给她看的话里不写死怎么叫人', async t => {
  const h = host(t)
  h.turn(owner, danmaku)
  const texts = [
    h.use('write', { file_path: '/x/.dsh/fish-skills/key' }), h.use('write', { file_path: '/x/.dsh/skills/a/SKILL.md' }), h.use('write', { file_path: '/x/.dsh/fish-approved/a' }),
    h.use('write', { file_path: h.drafts + '/a/SKILL.md' }), (await h.skills.get(HELP)).content,
  ]
  for (const text of texts) assert.doesNotMatch(text, /主人|大肥鱼|她|他/)
})

/** 把控制台里那一节按这份状态画一遍，返回里面所有的字 */
function draw(state) {
  let plugin
  const react = {
    createElement: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : { type, props, children },
    useEffect() {}, useState: v => [v, () => {}],
  }
  new Function('window', readFileSync(new URL('../ui/client.js', import.meta.url), 'utf8'))({ __ModuleLoader__: { load({ factory }) { plugin = factory(() => react) } } })
  plugin.apply({ effect: f => f(), slots: { inject: (_, f) => f(), register() {} } })
  const section = globalThis[Symbol.for('mochi-fish.console')].sections.get('skills')
  section.feed.set(state)
  return section.title + JSON.stringify(section.view({}))
}

test('设置页：页顶写还差什么，别处找到的写明谁能用', async t => {
  const h = host(t, WILD, { files: OLD, hands: ['skill'] })
  h.open('w')
  const text = draw(await h.call('state'))
  assert.match(text, /^技能.*没有 write 这个工具.*看不见.*别的会话照常能用，主会话看不见/)
  assert.doesNotMatch(draw(await host(t).call('state')), /没有 write|"alert"/)
})

test('总览：后来读不到了就说，不拿旧的当现在', async t => {
  const data = await host(t).call('state')
  draw(data)
  const { sum } = globalThis[Symbol.for('mochi-fish.console')].sections.get('skills')
  assert.doesNotMatch(sum({ data, error: '' }).text, /没读到/)
  const { tone, text } = sum({ data, error: '断了' })
  assert.deepEqual([tone, text], ['warn', '刚才没读到新的状态：断了'])
})
