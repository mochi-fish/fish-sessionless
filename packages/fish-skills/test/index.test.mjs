import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { HELP, apply } from '../index.mjs'

const MD = '---\ndescription: 泡茶\n---\n先烧水。\n'

/** 只有用得到的那几样的假宿主。found 是 DSH 自己扫出来的技能 */
function host(t, found = []) {
  const root = mkdtempSync(join(tmpdir(), 'lab-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const before = { ...process.env }
  Object.assign(process.env, { DSH_HOME: join(root, 'dsh'), DSH_FISH_HOME: join(root, 'fish') })
  t.after(() => { for (const k of ['DSH_HOME', 'DSH_FISH_HOME']) before[k] === undefined ? delete process.env[k] : process.env[k] = before[k] })
  const on = {}
  const undo = []
  let guard, route, provider, changed = 0
  // 和真的一样：两层，近的那层按名字盖住远的；自带的在远的那层
  const global = { rows: () => found.filter(s => !s.source.startsWith('user') && !s.source.startsWith('project')) }
  const near = { rows: () => found.filter(s => !global.rows().includes(s)) }
  const skills = Object.assign(Object.create({
    async listLayerCandidates(layer) {
      const mine = layer === global && provider ? await provider.list() : []
      return { entries: [...layer.rows(), ...mine].map(candidate => ({ candidate })) }
    },
  }), {
    layers: { global, chainLayers: () => [near] },
    async list() {
      const all = new Map()
      for (const layer of [global, near]) for (const { candidate: s } of (await this.listLayerCandidates(layer)).entries) all.set(s.name, s)
      return [...all.values()]
    },
    async get(name) {
      const s = (await this.list()).find(s => s.name === name)
      return s && (s.provider === 'fish-skills' ? provider.get(s) : { ...s, content: '正文' })
    },
    registerProvider(make) { provider = make({ invalidate: () => changed++ }) },
  })
  const agent = { status: 'idle', session: { id: 's', header: { cwd: root } } }
  const ctx = {
    skills,
    on(type, f) { (on[type] ??= []).push(f) },
    effect(f) { undo.push(f()) },
    inject: (_, f) => f(ctx),
    agents: { list: () => [agent] },
    tools: { guard(f) { guard = f } },
    webServer: { register(r) { route = r } },
  }
  apply(ctx)
  let n = 0
  const drafts = join(root, 'fish/home/skill-drafts')
  return {
    root, drafts, skills, agent, undo,
    changed: () => changed,
    put(path, text) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) },
    use: (name, args) => guard({ name, arguments: args, agent }),
    turn(...messages) {
      for (const [type, data] of [['turn/end', {}], ['turn/start', { turn: n }], ...messages.map(m => ['user/message', m])]) on['session/event'][0]({ id: 's' }, { type, seq: ++n, data })
    },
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
const names = async h => (await h.skills.list()).map(s => s.name)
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
  assert.match((await h.skills.get(HELP)).content, /tea：等主人点头/)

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
  assert.match((await h.skills.get(HELP)).content, /tea：在用旧的那版；新的等主人点头/)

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
  ]) assert.match(h.use(tool, args) ?? '', /主人点头用的/, tool)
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
