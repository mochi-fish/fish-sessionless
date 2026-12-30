// plugin.test.mjs — @mochi-fish/fish-ledger 0.2.3 起的独立单元测试（P0 记账、P1 受众门与 url-public、0.2.3 墓碑与内生过滤）。
import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createMiniContext } from './helpers/mini-cordis.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_DIR = path.resolve(HERE, '..')
const CORE_PATH = path.resolve(PKG_DIR, '..', 'ledger-core', 'ledger-core.mjs')
const FACT_PATH = path.resolve(PKG_DIR, '..', 'ledger-core', 'fact-store.mjs')
const AUD_PATH = path.resolve(PKG_DIR, '..', 'audience', 'audience.mjs')
const PLUGIN_URL = pathToFileURL(path.join(PKG_DIR, 'index.mjs')).href

const WIN = process.platform === 'win32'
const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const under = (p, dir) => ck(p) === ck(dir) || ck(p).startsWith(ck(dir) + path.sep)
const REAL_HOME = os.userInfo().homedir
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-ledger-plugin-test-'))

for (const bad of [path.join(REAL_HOME, '.dsh-fish-ledger'), path.join(REAL_HOME, '.dsh'), path.join(REAL_HOME, '.dsh-fish')]) {
  assert.ok(!under(TMP, bad), '临时目录不许落在真实运行目录下')
}

const C = await import(pathToFileURL(CORE_PATH).href)
const FS = await import(pathToFileURL(FACT_PATH).href)
const A = await import(pathToFileURL(AUD_PATH).href)
const { fishHomeDir } = await import('../../config/index.mjs')

const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i + 3) & 0xff))
const SALT_HEX = KEY.toString('hex')
const OWNER_QQ = '10000001'
const GROUP_G1 = '20000001'
const GROUP_G2 = '20000002'
const GUEST_QQ = '30000001'
const OWNER_PSEUDO = C.pseudoId(KEY, 'qq:private', OWNER_QQ)
const SENTINEL_SECRET = '哨兵-主人私下原话-不许落盘-8X'

const cleanups = []
after(() => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    try { fn() } catch { /* */ }
  }
  delete process.env.FISH_LEDGER_TEST
  delete process.env.FISH_LEDGER_DIR
  delete process.env.DSH_HOME
  delete process.env.DSH_FISH_HOME
  delete process.env.DSH_MEME_HOME
  delete process.env.FISH_TOMBSTONES_DIR
  delete process.env.FISH_READERS_DIR
  delete globalThis[Symbol.for('fish-ledger/test')]
  delete globalThis[Symbol.for('fish-ledger/bridge-gate')]
  if (process.env.KEEP !== '1') {
    fs.rmSync(TMP, { recursive: true, force: true })
  }
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitUntil(pred, timeoutMs = 5000, label = 'condition') {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return
    await sleep(15)
  }
  throw new Error(`timeout waiting for ${label}`)
}

let envIdx = 0
async function bootHarness({ gateJson = { schema: 1, mode: 'enforce' }, lookup, pluginConfig, log, services, early } = {}) {
  const base = path.join(TMP, `case-${++envIdx}`)
  const dshHome = path.join(base, 'dsh')
  const fishRoot = path.join(base, 'fish')
  const fishHome = path.join(fishRoot, 'home')
  const ledgerRoot = path.join(base, 'ledger')
  const memeHome = path.join(base, 'meme-home')
  for (const d of [
    dshHome,
    path.join(dshHome, 'media', 'onebot'),
    path.join(dshHome, 'media', 'doubao'),
    fishHome,
    ledgerRoot,
    path.join(ledgerRoot, 'tombstones'),
    path.join(ledgerRoot, 'readers'),
    path.join(memeHome, '.dsh', 'meme-packs'),
  ]) {
    fs.mkdirSync(d, { recursive: true })
  }
  fs.writeFileSync(path.join(fishRoot, 'home.json'), JSON.stringify({ sessionId: 'session-main' }) + '\n')
  fs.writeFileSync(
    path.join(ledgerRoot, 'meta.json'),
    JSON.stringify({ schema: 1, epoch: 1, createdAt: '2026-11-20T03:00:00.000Z', tzOffsetMin: 540, by: 'test', owner: { qqPrivate: OWNER_PSEUDO } }) + '\n',
  )
  fs.writeFileSync(path.join(ledgerRoot, 'salt'), SALT_HEX + '\n')
  if (gateJson !== null) {
    fs.writeFileSync(path.join(ledgerRoot, 'gate.json'), JSON.stringify(gateJson) + '\n')
  }

  process.env.FISH_LEDGER_TEST = '1'
  delete process.env.FISH_IDENTITY_FILE // 0.2.5：这一组走 0.2.4 的老路（根只认 FISH_LEDGER_DIR），不进身份配置模式
  process.env.FISH_LEDGER_DIR = ledgerRoot
  process.env.DSH_HOME = dshHome
  process.env.DSH_FISH_HOME = fishRoot
  process.env.DSH_MEME_HOME = memeHome
  process.env.FISH_TOMBSTONES_DIR = path.join(ledgerRoot, 'tombstones')
  process.env.FISH_READERS_DIR = path.join(ledgerRoot, 'readers')

  let peekApi = null
  globalThis[Symbol.for('fish-ledger/test')] = {
    peek(api) { peekApi = api },
    ...(typeof lookup === 'function' ? { lookup } : {}),
  }
  globalThis[Symbol.for('fish-ledger/bridge-gate')] = {
    v: 1,
    audienceVersion: A.AUDIENCE_VERSION,
    ownerChat: `qq:private:${OWNER_QQ}`,
    ownerSession: `onebot-private-${OWNER_QQ}`,
    bySession: new Map(),
    hidden: new Set(),
    heard: { present: false, mode: 'dry', written: 0 },
  }

  const toolsView = new Map(
    ['her_recall', 'her_diary', 'her_people', 'her_note', 'qq_history', 'im_send', 'web_fetch', 'qq', 'read_image', 'vrc'].map((n) => [n, { name: n }]),
  )
  const ctx = createMiniContext({ toolsView, log, services })
  const mod = await import(`${PLUGIN_URL}?case=${envIdx}`)
  mod.apply(ctx, pluginConfig)
  cleanups.push(() => ctx.dispose())
  early?.({ ctx, fishHome }) // 受众判定还没载完时就到的事件

  await waitUntil(() => peekApi !== null && peekApi.status().state !== 'starting' && fs.existsSync(path.join(ledgerRoot, 'plugin', 'heartbeat.json')), 5000, 'plugin ready')

  const mainSession = { id: 'session-main', header: { cwd: fishHome } }
  let seq = 0
  const emit = (type, data) => {
    ctx.emitSessionEvent(mainSession, { type, seq: ++seq, time: Date.parse('2026-11-27T04:00:00.000Z') + seq * 1000, data })
  }
  const makeExec = (name, args = {}, callId = `call-${++seq}`) => ({
    callId,
    name,
    arguments: args,
    agent: { session: mainSession },
  })

  return { ctx, peekApi, ledgerRoot, fishHome, dshHome, mainSession, emit, makeExec }
}

describe('fish-ledger 0.2.3：P0 证据账、P1 受众门与 D-02 内生/墓碑过滤', () => {
  test('gateRootOf 与 ledger-core.ledgerRoot 在各分支上结论逐格一致', async () => {
    const h = await bootHarness()
    const home = path.join(TMP, 'root-parity-home')
    const live = path.join(home, '.dsh', 'local-plugins', 'fish-ledger', 'index.mjs')
    const copy = path.join(TMP, 'copy-plugin', 'index.mjs')
    fs.mkdirSync(path.dirname(live), { recursive: true })
    fs.mkdirSync(path.dirname(copy), { recursive: true })
    fs.writeFileSync(live, '// live\n')
    fs.writeFileSync(copy, '// copy\n')
    const cases = [
      [{ FISH_LEDGER_DIR: path.join(TMP, 'abs-ledger') }, copy, live],
      [{ FISH_LEDGER_DIR: 'rel/ledger' }, live, live],
      [{}, live, live],
      [{}, copy, live],
      [{ DSH_HOME: path.join(TMP, 'other-dsh') }, live, live],
      [{ DSH_FISH_HOME: path.join(home, '.dsh-fish') }, live, live],
    ]
    for (const [env, selfFile, liveFile] of cases) {
      assert.deepEqual(
        h.peekApi.rootOf({ env, selfFile, liveFile, home }),
        C.ledgerRoot({ env, selfFile, liveFile, home }),
      )
    }
    h.ctx.dispose()
  })

  test('0.3.0：她的家和 @mochi-fish/config 的 fishHomeDir 逐格一致', async () => {
    const h = await bootHarness()
    const base = path.join(TMP, 'home-parity')
    const home = path.join(base, 'home')
    fs.mkdirSync(home, { recursive: true })
    const at = path.join(home, '.dsh-fish-location.json')
    const other = path.join(base, 'other.json')
    fs.writeFileSync(other, JSON.stringify({ root: path.join(base, 'other') }))
    const good = JSON.stringify({ root: path.join(base, 'moved') })
    for (const file of [null, good, '\ufeff' + good, '{', '[]', '"x"', '{"root":5}', '{"root":""}', '{"root":"rel/dir"}', JSON.stringify({ root: ` ${base} ` }), good + ' '.repeat(70_000)]) {
      if (file === null) fs.rmSync(at, { force: true })
      else fs.writeFileSync(at, file)
      for (const env of [{}, { DSH_FISH_HOME: path.join(base, 'env') }, { DSH_FISH_HOME: '' }, { DSH_FISH_LOCATION: other }, { DSH_FISH_LOCATION: path.join(base, 'none.json') }, { DSH_FISH_LOCATION: '' }, { DSH_FISH_LOCATION: base }]) {
        assert.equal(h.peekApi.homeOf(undefined, env, home).dir, path.join(fishHomeDir({ env, home }), 'home'), JSON.stringify([file?.slice(0, 40), env]))
      }
    }
    h.ctx.dispose()
  })

  test('P0 证据账与 readers 索引：主人轮记 owner、群轮记群假名，磁盘零原文与零真号码', async () => {
    const h = await bootHarness()
    const hb = JSON.parse(fs.readFileSync(path.join(h.ledgerRoot, 'plugin', 'heartbeat.json'), 'utf8'))
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.equal(hb.version, pkg.version)
    assert.equal(hb.coreVersion, pkg.dependencies['@mochi-fish/ledger-core'])
    h.emit('request/context', { provider: 'deepseek', model: 'deepseek-chat' })
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', {
      id: 'msg-owner-1',
      content: [{ type: 'text', text: `（QQ 私聊 · 主人 · qq:private:${OWNER_QQ}）\n${SENTINEL_SECRET}` }],
      source: { kind: 'user', rpcId: 'sys-im-qq-1700000000001-1-a' },
    })
    const exec = h.makeExec('im_send', { chat: `qq:private:${OWNER_QQ}`, text: SENTINEL_SECRET }, 'c-send-1')
    const pre = await h.ctx.runPreExecute(exec)
    assert.equal(pre.kind, 'allow')
    const res = await h.ctx.runExecute(exec, async () => ({ content: [{ type: 'text', text: 'sent' }], isError: false }))
    h.ctx.emitResult(exec, res)
    h.emit('tool/call', { callId: 'c-send-1', name: 'im_send', arguments: JSON.stringify(exec.arguments) })
    h.emit('tool/result', { turn: 1, step: 1, message: { toolCallId: 'c-send-1', content: res.content, isError: false } })
    h.emit('assistant/message', {
      interrupted: false,
      message: { id: 'asst-1', content: [{ type: 'text', text: '好的' }] },
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, cacheReadTokens: 80, cacheWriteTokens: 0, reasoningTokens: 10 },
    })
    h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })

    await sleep(60)
    h.ctx.dispose()

    const files = C.listLedgerFiles(path.join(h.ledgerRoot, 'plugin'))
    assert.equal(files.length, 1)
    const { rows, bad, torn } = C.readRows(files[0].file)
    assert.equal(bad.length, 0)
    assert.equal(torn, null)
    const utt = rows.find((r) => r.kind === 'utterance')
    assert.equal(utt.author, 'owner')
    assert.deepEqual(utt.readers, ['fish', 'owner'])
    const turnOp = rows.find((r) => r.kind === 'op' && r.ref?.action === 'turn')
    assert.deepEqual(turnOp.data.readersUnion, ['fish', 'owner'])
    assert.equal(turnOp.data.gate.cls, 'open')
    assert.equal(turnOp.data.gate.ownerPresent, true)

    const readersRaw = fs.readFileSync(path.join(h.ledgerRoot, 'readers', 'readers.jsonl'), 'utf8').trim()
    const rRow = JSON.parse(readersRaw.split('\n')[0])
    assert.equal(rRow.msgId, 'msg-owner-1')
    assert.deepEqual(rRow.readers, ['fish', 'owner'])

    // 扫描整个账本目录：哨兵原文与虚构号码一律不出现
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name)
        if (ent.isDirectory()) walk(p)
        else {
          const txt = fs.readFileSync(p, 'utf8')
          assert.ok(!txt.includes(SENTINEL_SECRET), `原文泄露在 ${p}`)
          assert.ok(!txt.includes(OWNER_QQ), `号码泄露在 ${p}`)
        }
      }
    }
    walk(h.ledgerRoot)
  })

  test('有 Telegram 路由凭据时只索引完整文字的带密钥摘要，图片不进摘要', async () => {
    const h = await bootHarness()
    const text = '（Telegram 私聊 · 主人 · 这条编号 701 · telegram:owner）\n' + SENTINEL_SECRET
    const content = [{ type: 'text', text }, { type: 'image', data: 'fixture-only' }]
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', { id: 'tg-user', content, source: { kind: 'user', rpcId: 'sys-im-telegram-1700000000010-1-a' } })
    h.emit('user/message', { id: 'desk-user', content, source: { kind: 'user' } })
    h.ctx.dispose()
    const raw = fs.readFileSync(path.join(h.ledgerRoot, 'readers', 'readers.jsonl'), 'utf8')
    const rows = raw.trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(rows[0].readers, ['fish', 'owner'])
    assert.equal(rows[0].telegramText, C.hashOf(KEY, 'telegram-readers-v1', text))
    assert.ok(rows.length === 2 && !('telegramText' in rows[1]))
    assert.ok(!raw.includes(SENTINEL_SECRET) && !raw.includes('fixture-only'))
  })

  test('P1 工具门与 1.4.1 url-public / qq 行：群轮拦 her_recall、放 qq 和同群 qq_history、DNS 解析拦回环域名放公网域名', async () => {
    const dnsMap = {
      'rebind.example.org': [{ address: '127.0.0.1', family: 4 }],
      'docs.example.com': [{ address: '93.184.216.34', family: 4 }],
    }
    const fakeLookup = async (host, opts) => {
      if (opts?.family === 6) throw Object.assign(new Error('no v6'), { code: 'ENOTFOUND' })
      const hit = dnsMap[host]
      if (!hit) throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' })
      return hit
    }
    const h = await bootHarness({
      gateJson: { schema: 1, mode: 'enforce', allowTools: ['web_fetch'] },
      lookup: fakeLookup,
    })

    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', {
      id: 'msg-grp-1',
      content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP_G1}）\n群友提问` }],
      source: { kind: 'user', rpcId: 'sys-im-qq-1700000000010-1-m' },
    })

    // her_recall 被拦，且返回中性诚实句
    const dRecall = await h.ctx.runPreExecute(h.makeExec('her_recall', { query: '测试' }))
    assert.equal(dRecall.kind, 'deny')
    assert.equal(dRecall.reason, A.GATE_TEXT)
    assert.equal(dRecall.info.code, 'AUDIENCE_GATE')

    // 1.4.1 qq 操作行在群轮放行
    const dQq = await h.ctx.runPreExecute(h.makeExec('qq', { action: 'get_group_info' }))
    assert.equal(dQq.kind, 'allow')

    // qq_history 同群放行、跨群与私聊拒绝
    assert.equal((await h.ctx.runPreExecute(h.makeExec('qq_history', { chat: `qq:group:${GROUP_G1}` }))).kind, 'allow')
    assert.equal((await h.ctx.runPreExecute(h.makeExec('qq_history', { chat: `qq:group:${GROUP_G2}` }))).kind, 'deny')
    assert.equal((await h.ctx.runPreExecute(h.makeExec('qq_history', { chat: `qq:private:${OWNER_QQ}` }))).kind, 'deny')

    // 公网检查：A/AAAA 返回回环地址时拒绝，全公网地址时放行
    const dRebind = await h.ctx.runPreExecute(h.makeExec('web_fetch', { url: 'http://rebind.example.org/test' }))
    assert.equal(dRebind.kind, 'deny')
    const dPub = await h.ctx.runPreExecute(h.makeExec('web_fetch', { url: 'https://docs.example.com/guide' }))
    assert.equal(dPub.kind, 'allow')

    const st = h.peekApi.status()
    assert.equal(st.audience.version, '1.5.0')
    assert.equal(st.identity, null, '没给身份配置：老路')
    assert.equal(st.selfTest, 'ok')
    assert.equal(st.urlResolve.asked, 2)
    assert.equal(st.urlResolve['local'], 1)
    assert.equal(st.urlResolve.public, 1)
    h.ctx.dispose()
  })

  test('0.2.5：图名表只收结构化附件；桥发布的 mediaOf 交给 audience，群里的图照样读得到', async () => {
    const h = await bootHarness()
    const MEDIA = path.join(h.dshHome, 'media', 'onebot')
    const N1 = 'media_1731000000201_00ab0201.jpg'
    const N2 = 'media_1731000000202_00ab0202.jpg'
    const RPC1 = 'sys-im-qq-1700000000020-1-m'
    const RPC2 = 'sys-im-qq-1700000000021-2-m'
    const groupMsg = (id, rpcId, body) => ({ id, content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP_G1}）\n${body}` }], source: { kind: 'user', rpcId } })
    const readImg = async (name) => (await h.ctx.runPreExecute(h.makeExec('read_image', { file_path: path.join(MEDIA, name) }))).kind

    // 桥没发布 mediaOf：只有正文的消息不进图名表
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', groupMsg('msg-img-1', RPC1, `看 [图片:${N1}]`))
    assert.equal(await readImg(N1), 'deny')
    h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })

    // 桥发布了 mediaOf：它记下的附件名进表（消息和 qq_history 结果都是）
    const seen = []
    globalThis[Symbol.for('fish-ledger/bridge-gate')].mediaOf = (src) => {
      seen.push(src.type)
      if (src.type === 'message') return src.data?.source?.rpcId === RPC2 ? [N1] : []
      return src.tool === 'qq_history' && src.chat === `qq:group:${GROUP_G1}` ? [N2] : []
    }
    h.emit('turn/start', { turn: 2 })
    h.emit('user/message', groupMsg('msg-img-2', RPC2, '看 [图片]'))
    assert.equal(await readImg(N1), 'allow')
    assert.equal(await readImg(N2), 'deny')
    h.emit('tool/call', { callId: 'c-hist-1', name: 'qq_history', arguments: JSON.stringify({ chat: `qq:group:${GROUP_G1}` }) })
    h.emit('tool/result', { turn: 2, step: 1, message: { toolCallId: 'c-hist-1', content: [{ type: 'text', text: '某人：[图片]' }], isError: false } })
    assert.equal(await readImg(N2), 'allow')
    assert.ok(seen.includes('message') && seen.includes('result'))
    delete globalThis[Symbol.for('fish-ledger/bridge-gate')].mediaOf
    h.ctx.dispose()
  })

  test('0.2.6：配 audience 1.4.4，插件这边的门也认 vrc：交还哪一轮都放，借号的只在只有 vrc 的轮放', async () => {
    const h = await bootHarness()
    const kind = async (action) => (await h.ctx.runPreExecute(h.makeExec('vrc', { action }))).kind
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', {
      id: 'msg-vg-1',
      content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP_G1}）\n群友一句` }],
      source: { kind: 'user', rpcId: 'sys-im-qq-1700000000030-1-m' },
    })
    for (const a of ['free', 'stop', 'leave']) assert.equal(await kind(a), 'allow', '群轮交还：' + a)
    for (const a of ['join', 'do', 'look']) {
      const d = await h.ctx.runPreExecute(h.makeExec('vrc', { action: a }))
      assert.equal(d.kind, 'deny', '群轮借号：' + a)
      assert.equal(d.reason, A.GATE_TEXT)
    }
    h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
    h.emit('turn/start', { turn: 2 })
    h.emit('user/message', {
      id: 'msg-vr-1',
      content: [{ type: 'text', text: '（VRChat · vrc:chatbox）\n「某个名字」进了房间' }],
      source: { kind: 'user', rpcId: 'sys-im-vrc-1700000000031-2-m' },
    })
    for (const a of ['free', 'join', 'do', 'look']) assert.equal(await kind(a), 'allow', '只有 vrc 的轮：' + a)
    assert.equal(await kind('jump'), 'deny', '别的 action 拒')
    const st = h.peekApi.status()
    assert.equal(st.audience.version, '1.5.0')
    assert.ok(Object.hasOwn(st.byKind, 'vrc'), 'byKind 里有 vrc')
    assert.ok(st.byKind.vrc >= 1)
    h.ctx.dispose()
  })

  test('P1 主人轮误挡自动退回（ownerMisblock）：未识别来源混入主人轮时自动退回 uncertain-only、本次不误挡', async () => {
    const h = await bootHarness({ gateJson: { schema: 1, mode: 'enforce', autoAudit: 'uncertain-only' } })
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', {
      id: 'msg-o-1',
      content: [{ type: 'text', text: `（QQ 私聊 · 主人 · qq:private:${OWNER_QQ}）\n查一下` }],
      source: { kind: 'user', rpcId: 'sys-im-qq-1700000000020-1-a' },
    })
    h.emit('user/message', {
      id: 'msg-unk-1',
      content: [{ type: 'text', text: '未知渠道注入' }],
      source: { kind: 'brand-new-source' },
    })

    const d = await h.ctx.runPreExecute(h.makeExec('her_recall', { query: '约定' }))
    assert.equal(d.kind, 'allow', '第一次出现 ownerMisblock 即刻退回 uncertain-only 并放行')
    const st = h.peekApi.status()
    assert.equal(st.effective, 'enforce+uncertain-only')
    assert.equal(st.misblockOneSided, 1)
    h.ctx.dispose()
  })

  test('0.3.0：门自己退了一步，日志里说一次放松了什么、怎么收回来；照着写真的收得回来', async () => {
    const log = []
    const h = await bootHarness({ gateJson: { schema: 1, mode: 'enforce' }, log })
    const mixed = async (turn) => {
      h.emit('turn/start', { turn })
      h.emit('user/message', { id: `msg-o-${turn}`, content: [{ type: 'text', text: `（QQ 私聊 · 主人 · qq:private:${OWNER_QQ}）\n${SENTINEL_SECRET}` }], source: { kind: 'user', rpcId: `sys-im-qq-${1700000000000 + turn}-1-a` } })
      h.emit('user/message', { id: `msg-u-${turn}`, content: [{ type: 'text', text: '别处来的' }], source: { kind: 'brand-new-source' } })
      const d = await h.ctx.runPreExecute(h.makeExec('her_recall', { query: '约定' }))
      h.emit('turn/end', { turn, reason: { kind: 'completed' } })
      return d.kind
    }
    assert.equal(await mixed(40), 'allow')
    assert.equal(await mixed(41), 'allow')
    const down = log.filter((l) => l.text.includes('门自己退了一步'))
    assert.equal(down.length, 1, '退过以后不再说')
    assert.equal(down[0].level, 'warn')
    assert.ok(down[0].text.includes('认不清是谁引起的那几轮只记不挡') && down[0].text.includes('照挡') && down[0].text.includes('gate.json'))
    assert.ok(!down[0].text.includes(OWNER_QQ) && !down[0].text.includes(SENTINEL_SECRET), '不写号、不写原话')
    const rearm = /"rearm": "([^"]+)"/.exec(down[0].text)[1]
    fs.writeFileSync(path.join(h.ledgerRoot, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', rearm }))
    assert.equal(h.peekApi.status().effective, 'enforce')
    h.ctx.dispose()
  })

  test('0.3.0：退回的那一档重启以后还在，起来时再说一次；gate.json 没有时给整份的写法', async () => {
    const log = []
    const h = await bootHarness({ gateJson: { schema: 1, mode: 'enforce' }, log })
    assert.ok(!log.some((l) => l.text.includes('退过一步')))
    fs.writeFileSync(path.join(h.ledgerRoot, 'plugin', 'gate-state.json'), JSON.stringify({ schema: 1, writer: 'plugin', downgradedAt: '2026-11-27T04:00:00.000Z', downgradeLevel: 'uncertain-only' }))
    const identityFile = path.join(h.dshHome, 'identity.json')
    fs.writeFileSync(identityFile, JSON.stringify({ schema: 2, owner: { ids: { qq: [OWNER_QQ] } } }))
    const boot = async (config) => {
      const again = []
      const ctx = createMiniContext({ log: again })
      const mod = await import(`${PLUGIN_URL}?again=${config === undefined}`)
      mod.apply(ctx, config)
      cleanups.push(() => ctx.dispose())
      await waitUntil(() => again.some((l) => l.text.includes('退过一步')), 5000, '退回提示')
      ctx.dispose()
      return again.find((l) => l.text.includes('退过一步')).text
    }
    assert.ok((await boot()).includes('里加上 "rearm": "2026-11-27T04:00:00.000Z"'))
    fs.rmSync(path.join(h.ledgerRoot, 'gate.json'))
    const whole = JSON.parse(/写 (\{.*?\})/.exec(await boot({ identityFile }))[1])
    assert.deepEqual(whole, { schema: 1, mode: 'enforce', rearm: '2026-11-27T04:00:00.000Z' })
    h.ctx.dispose()
  })

  test('0.3.0：和桥的 audience 版本不一样，第一次看到时说一行，写两边的版本；一样就不说', async () => {
    const run = async (audienceVersion) => {
      const log = []
      const h = await bootHarness({ log })
      if (audienceVersion !== undefined) globalThis[Symbol.for('fish-ledger/bridge-gate')].audienceVersion = audienceVersion
      h.emit('turn/start', { turn: 1 })
      h.emit('user/message', { id: 'm-desk', content: [{ type: 'text', text: '桌面一句' }], source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' } })
      for (const t of ['her_recall', 'her_diary', 'her_note']) await h.ctx.runPreExecute(h.makeExec(t, {}))
      const n = h.peekApi.status().versionSkew
      h.ctx.dispose()
      return { n, lines: log.filter((l) => l.text.includes('受众判定')) }
    }
    const same = await run()
    assert.equal(same.n, 0)
    assert.equal(same.lines.length, 0)
    const old = await run('1.4.8')
    assert.equal(old.n, 3, '计数照旧每次都加')
    assert.equal(old.lines.length, 1)
    assert.equal(old.lines[0].level, 'warn')
    for (const s of ['1.4.8', A.AUDIENCE_VERSION, '把 fish-bridge 和 fish-ledger 一起升', '@mochi-fish/fish-bridge @mochi-fish/fish-ledger']) assert.ok(old.lines[0].text.includes(s), s)
  })

  test('0.3.0：直播弹幕那一轮照 gate 算，退回以后也照挡；账里只有她能看', async () => {
    const h = await bootHarness()
    fs.writeFileSync(path.join(h.ledgerRoot, 'plugin', 'gate-state.json'), JSON.stringify({ schema: 1, downgradedAt: '2026-11-27T04:00:00.000Z', downgradeLevel: 'uncertain-only' }))
    assert.equal(h.peekApi.status().effective, 'enforce+uncertain-only')
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', { id: 'm-live', content: [{ type: 'text', text: '（直播 · live:danmaku）\n有人说：你好' }], source: { kind: 'user', rpcId: 'sys-im-live-1700000000050-1-m' } })
    for (const t of ['her_recall', 'her_diary', 'qq_history', 'web_fetch']) assert.equal((await h.ctx.runPreExecute(h.makeExec(t, {}))).kind, 'deny', t)
    assert.equal((await h.ctx.runPreExecute(h.makeExec('im_send', { chat: 'live:danmaku', text: 'x' }))).kind, 'allow', 'im_send 一直不限')
    const st = h.peekApi.status()
    assert.equal(st.byKind.live, 1)
    assert.equal(st.uncertain, 0, '认得清是弹幕，不算认不清')
    h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await sleep(60)
    h.ctx.dispose()
    const { rows } = C.readRows(C.listLedgerFiles(path.join(h.ledgerRoot, 'plugin'))[0].file)
    const utt = rows.find((r) => r.kind === 'utterance')
    assert.deepEqual([utt.data.channel, utt.readers, utt.data.gate], ['live', ['fish'], 'm'])
    assert.deepEqual(rows.find((r) => r.ref?.action === 'turn').data.gate.kinds, ['live'])
  })

  test('宿主的通知：门不算来信的那几种，账本也记成宿主自己的；门认不清的，账本也不当成宿主的', () => {
    const list = /const IGNORE_KINDS = new Set\(\[([\s\S]*?)\]\)/.exec(fs.readFileSync(AUD_PATH, 'utf8'))[1].replace(/\/\/.*$/gm, '')
    const ignored = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1])
    assert.ok(ignored.includes('time-context') && ignored.includes('user-approval'))
    const origin = (sourceKind) => C.classifyUserMessage(KEY, { blocks: [{ type: 'text', text: 'x' }], sourceKind }).origin
    for (const k of ignored) {
      assert.equal(A.audienceOfMessage({ content: [], source: { kind: k } }, {}).kind, 'ignore', k)
      // 看视频插件写的那几种不是宿主的，账里照最严的记
      assert.equal(origin(k), k.startsWith('bili-humanism-') ? 'unknown' : 'host', k)
    }
    for (const k of ['agent-message', 'subagent-settled', 'session-auto-resume', 'user-question-reply', 'brand-new-source']) {
      assert.equal(A.audienceOfMessage({ content: [], source: { kind: k } }, {}).kind, 'unknown', k)
      assert.equal(origin(k), 'unknown', k)
    }
  })

  test('0.3.0：context_query 的说明照库里存的时区写；旧库是 UTC+9，库还没建就用本机的', async () => {
    const desc = async (dbFile) => {
      const h = await bootHarness({ pluginConfig: { factDb: dbFile } })
      await waitUntil(() => Boolean(h.ctx.tools.get('context_query')), 5000, 'context_query')
      const text = h.ctx.tools.get('context_query').description
      h.ctx.dispose()
      return /day_key 遵循 (.+?) 凌晨/.exec(text)[1]
    }
    const west = path.join(TMP, 'tz-west', 'fact.db')
    FS.openFactStore(west, { tzOffsetMin: -210 }).close()
    assert.equal(await desc(west), 'UTC-3:30')
    const old = path.join(TMP, 'tz-old', 'fact.db')
    const db = FS.openFactStore(old, { tzOffsetMin: 0 })
    db.exec("DELETE FROM meta WHERE k = 'tz_offset_min'")
    db.close()
    assert.equal(await desc(old), 'UTC+9', '0.2.6 以前建的')
    assert.equal(await desc(path.join(TMP, 'tz-none', 'fact.db')), FS.tzLabel(FS.localTzOffsetMin()))
  })

  test('0.2.3 内生受众过滤与单调墓碑：即使 gate=audit，群轮仍按 readers <= currentAudience 过滤，主人轮仍遮罩撤回墓碑', async () => {
    const h = await bootHarness({ gateJson: { schema: 1, mode: 'audit' } })

    // 写入撤回墓碑与 readers 索引（含旧别名 cat 兼容测试）
    fs.writeFileSync(
      path.join(h.ledgerRoot, 'tombstones', 'tombstones.jsonl'),
      [
        JSON.stringify({ v: 1, eventId: 'ev_recalled_01', reason: 'group_recall' }),
        JSON.stringify({ v: 1, marker: '已撤回敏感短语99' }),
      ].join('\n') + '\n',
    )
    fs.writeFileSync(
      path.join(h.ledgerRoot, 'readers', 'readers.jsonl'),
      [
        JSON.stringify({ v: 1, id: 'ev_pub_g1', readers: ['fish', `qq:group:${GROUP_G1}`] }),
        JSON.stringify({ v: 1, id: 'ev_owner_dm', readers: ['fish', 'owner'] }),
        JSON.stringify({ v: 1, id: 'ev_legacy_dm', readers: ['cat', 'fish'] }),
      ].join('\n') + '\n',
    )
    // 验证 backups/ 下的墓碑或 readers 被忽略，不会污染正常行为
    const backupTombDir = path.join(h.ledgerRoot, 'backups', 'tombstones')
    fs.mkdirSync(backupTombDir, { recursive: true })
    fs.writeFileSync(path.join(backupTombDir, 'tombstones.jsonl'), JSON.stringify({ v: 1, eventId: 'ev_pub_g1' }) + '\n')

    // 1. 群轮（gate=audit，preExecute 只记 would-deny 不拦，由 postExecute 内生过滤把关）
    h.emit('turn/start', { turn: 1 })
    h.emit('user/message', {
      id: 'msg-grp-audit',
      content: [{ type: 'text', text: `（QQ 群 · qq:group:${GROUP_G1}）\n群里问一句` }],
      source: { kind: 'user', rpcId: 'sys-im-qq-1700000000030-1-m' },
    })

    const recallRaw = [
      '- 2026-11-20｜主人私下说：秘密计划（ev_owner_dm）',
      '- 2026-11-20｜早期私下说：旧键秘密（ev_legacy_dm）',
      '- 2026-11-21｜群友说：本群公开讨论（ev_pub_g1）',
      '- 2026-11-22｜撤回的那条（ev_recalled_01）',
      '- 2026-11-23｜无读者记录的旧条目（ev_unindexed_99）',
      '另外，你自己的本子上记着（便条与约定）：',
      '- #note_1 给主人准备礼物',
    ].join('\n')

    const execRecall = h.makeExec('her_recall', { query: '讨论' })
    assert.equal((await h.ctx.runPreExecute(execRecall)).kind, 'allow', 'audit 档下 preExecute 不直接拒')
    const postRecall = await h.ctx.runPostExecute(execRecall, { isError: false, content: [{ type: 'text', text: recallRaw }] })
    const grpTxt = postRecall.content[0].text
    assert.ok(grpTxt.includes('本群公开讨论（ev_pub_g1）'))
    assert.ok(!grpTxt.includes('秘密计划'))
    assert.ok(!grpTxt.includes('旧键秘密'))
    assert.ok(!grpTxt.includes('撤回的那条'))
    assert.ok(!grpTxt.includes('无读者记录'))
    assert.ok(!grpTxt.includes('给主人准备礼物'))

    // 群轮全部无当前受众权限时回退诚实说明
    const execRecallEmpty = h.makeExec('her_recall', { query: '秘密' })
    await h.ctx.runPreExecute(execRecallEmpty)
    const postEmpty = await h.ctx.runPostExecute(execRecallEmpty, {
      isError: false,
      content: [{ type: 'text', text: '- 2026-11-20｜主人私下说：秘密计划（ev_owner_dm）' }],
    })
    assert.equal(postEmpty.content[0].text, '这一轮的权限拿不到或没有记录，没拿到不等于没有')

    // 群轮 her_diary / her_people / her_note(list) 全部回退诚实说明，her_note(add) 放行
    for (const [tool, args, raw] of [
      ['her_diary', { mode: 'list' }, '2026-11-26 私密日记正文'],
      ['her_people', {}, '私密人物记录'],
      ['her_note', { action: 'list' }, '- #note_priv 私密待办'],
    ]) {
      const ex = h.makeExec(tool, args)
      await h.ctx.runPreExecute(ex)
      const out = await h.ctx.runPostExecute(ex, { isError: false, content: [{ type: 'text', text: raw }] })
      assert.equal(out.content[0].text, '这一轮的权限拿不到或没有记录，没拿到不等于没有', tool)
    }
    const exNoteAdd = h.makeExec('her_note', { action: 'add', text: '群里新记一笔' })
    await h.ctx.runPreExecute(exNoteAdd)
    const outAdd = await h.ctx.runPostExecute(exNoteAdd, { isError: false, content: [{ type: 'text', text: '已记下 #note_new' }] })
    assert.equal(outAdd.content[0].text, '已记下 #note_new')

    // 只记账时可能已经写入。不能从被遮住的回执猜出便条存在与否。
    const update = { action: 'update', id: '#test', newText: '换一天' }
    for (const [args, text] of [
      [update, '[改好了]'],
      [update, '[没改：便条里没有这一张。]'],
      [update, '[没改：已撤回敏感短语99]'],
      [{ id: '#test' }, '[划掉了]'], // 旧调用只给 id 也是划掉
    ]) {
      const edit = h.makeExec('her_note', args)
      assert.equal((await h.ctx.runPreExecute(edit)).kind, 'allow')
      const out = await h.ctx.runPostExecute(edit, { isError: false, content: [{ type: 'text', text }] })
      assert.equal(out.content[0].text, '这轮看不到便条的修改结果。改动可能已经生效。')
    }

    h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })

    // 2. 切回主人轮（桌面打字）：私聊与旧条目可见，但单调墓碑条目（ID 与 marker）照样被剥除
    h.emit('turn/start', { turn: 2 })
    h.emit('user/message', {
      id: 'msg-desk-2',
      content: [{ type: 'text', text: '桌面问一句' }],
      source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' },
    })
    const edit = h.makeExec('her_note', { action: 'update', id: '#test', newText: '换一天' })
    await h.ctx.runPreExecute(edit)
    const changed = await h.ctx.runPostExecute(edit, { isError: false, content: [{ type: 'text', text: '[改好了]' }] })
    assert.equal(changed.content[0].text, '[改好了]')

    const exOwnerRecall = h.makeExec('her_recall', { query: '全部' })
    await h.ctx.runPreExecute(exOwnerRecall)
    const postOwner = await h.ctx.runPostExecute(exOwnerRecall, { isError: false, content: [{ type: 'text', text: recallRaw }] })
    const ownTxt = postOwner.content[0].text
    assert.ok(ownTxt.includes('秘密计划（ev_owner_dm）'))
    assert.ok(ownTxt.includes('旧键秘密（ev_legacy_dm）'))
    assert.ok(ownTxt.includes('无读者记录的旧条目'))
    assert.ok(!ownTxt.includes('撤回的那条'), '主人轮同样剥除已撤回墓碑 ID')

    const exMarker = h.makeExec('her_diary', { mode: 'read' })
    await h.ctx.runPreExecute(exMarker)
    const postMarker = await h.ctx.runPostExecute(exMarker, { isError: false, content: [{ type: 'text', text: '普通段落含已撤回敏感短语99的正文' }] })
    assert.equal(postMarker.content[0].text, '这一轮的权限拿不到或没有记录，没拿到不等于没有')

    const endo = h.peekApi.status().endogenous
    assert.ok(endo.checked >= 6)
    assert.ok(endo.tombstoned >= 2)
    assert.ok(endo.filteredRows >= 3)
    assert.ok(endo.fallbackReplaced >= 4)
    h.ctx.dispose()
  })

  test('0.2.7：dsh-fish 1.3.0 覆盖率尾栏与结构化 value.items 内生过滤 + context_search / context_aggregate 受众隔离', async () => {
    const dbFile = path.join(TMP, 'fact-027', 'fact.db')
    const db = FS.openFactStore(dbFile)
    FS.ingestFacts(db, [
      {
        factId: 'f-priv-1', seq: 1, refId: 'm00201', ts: Date.parse('2026-11-20T09:00:00Z'),
        channel: `qq:private:${OWNER_QQ}`, speaker: 'owner', role: 'user', kind: 'utterance',
        body: '主人私下交代：神秘代号天狼星计划不对外讲。',
        readers: ['owner', 'fish'],
      },
      {
        factId: 'f-priv-2', seq: 2, refId: 'm00202', ts: Date.parse('2026-11-22T09:00:00Z'),
        channel: `qq:private:${OWNER_QQ}`, speaker: 'owner', role: 'user', kind: 'utterance',
        body: '第二次提到天狼星计划进度过半。',
        readers: ['owner', 'fish'],
      },
      {
        factId: 'f-grp-1', seq: 3, refId: 'm00203', ts: Date.parse('2026-11-23T10:00:00Z'),
        channel: `qq:group:${GROUP_G1}`, speaker: `member:${GUEST_QQ}`, role: 'user', kind: 'utterance',
        body: '一群众筹像素画大赛报名开始。',
        readers: [`qq:group:${GROUP_G1}`, 'fish'],
      },
    ])
    db.close()

    const h = await bootHarness({
      gateJson: { schema: 1, mode: 'audit' },
      pluginConfig: { factDb: dbFile },
    })
    await waitUntil(() => Boolean(h.ctx.tools.get('context_search') && h.ctx.tools.get('context_query')), 5000, 'context tools registered')
    assert.equal(h.ctx.tools.get('context_aggregate'), undefined, '默认精简工具面不重复暴露窄枚举工具 context_aggregate')

    // 准备 readers 索引与墓碑
    fs.writeFileSync(
      path.join(h.ledgerRoot, 'readers', 'readers.jsonl'),
      [
        JSON.stringify({ id: 'ev_pub_130', readers: [`qq:group:${GROUP_G1}`, 'fish'] }),
        JSON.stringify({ id: 'ev_priv_130', readers: ['owner', 'fish'] }),
      ].join('\n') + '\n',
    )
    fs.writeFileSync(
      path.join(h.ledgerRoot, 'tombstones', 'tombstones.jsonl'),
      JSON.stringify({ id: 'm00202' }) + '\n',
    )

    // 1. 群 G1 轮：S12 回归 —— 即使结果中多出一行无编号的 `- ` 行，且 value.items 顺序是 [私密, 公开]，也绝不会把公开读者表错位挂到私密行上
    h.emit('turn/start', { turn: 10 })
    h.emit('user/message', {
      id: 'msg-g1-10',
      content: [{ type: 'text', text: `（群 · qq:group:${GROUP_G1}）\n翻一下` }],
      source: { kind: 'user', rpcId: `sys-im-qq-1700000000999-1-m` },
    })

    const exRecall130 = h.makeExec('her_recall', { query: '测试' })
    await h.ctx.runPreExecute(exRecall130)
    const post130 = await h.ctx.runPostExecute(exRecall130, {
      isError: false,
      value: { items: [{ id: 'ev_priv_130' }, { id: 'ev_pub_130' }] },
      content: [{
        type: 'text',
        text: [
          '翻到 2 条：',
          '- 提示说明行（无编号）',
          '- 2026-11-20｜私密天狼星记录（ev_priv_130）｜覆盖 92%',
          '- 2026-11-23｜公开像素画记录（ev_pub_130）｜覆盖 88%',
        ].join('\n'),
      }],
    })
    assert.ok(post130.content[0].text.includes('公开像素画记录'))
    assert.ok(!post130.content[0].text.includes('私密天狼星记录'), '私密行绝不可因前面多一行 - 而错位继承公开读者表')
    assert.ok(!post130.content[0].text.includes('提示说明行'), '无编号行在群轮按 Fail-Closed 剥除')

    // S2 回归：即使某条群历史以 HMAC 假名写入 readers，本群轮次也能通过账本密钥匹配查出，异群仍不可见
    const C = await import('../../ledger-core/ledger-core.mjs')
    const ledgerKey = C.loadKey(h.ledgerRoot)
    const g1Pseudo = C.readersOfChat(ledgerKey, { channel: 'qq', chat: `group:${GROUP_G1}` }).principal
    FS.appendTurnFacts(dbFile, {
      facts: [{
        factId: 'f-grp-pseudo', seq: 4, refId: 'm00204', ts: Date.parse('2026-11-24T10:00:00Z'),
        channel: g1Pseudo, speaker: 'fish', role: 'assistant', kind: 'utterance',
        body: '假名读者存储的像素画截稿提醒。',
        readers: ['fish', g1Pseudo],
      }],
    })

    // 群 G1 轮调 context_search / context_query：私聊「天狼星」0 条，本群「像素画」（含真号与假名读者）2 条
    const csTool = h.ctx.tools.get('context_search')
    const cqTool = h.ctx.tools.get('context_query')
    const grpSecret = await csTool.execute({ query: '天狼星' }, h.makeExec('context_search', { query: '天狼星' }))
    assert.equal(grpSecret.totalMatched, 0)
    const grpOwn = await csTool.execute({ query: '像素画' }, h.makeExec('context_search', { query: '像素画' }))
    assert.equal(grpOwn.totalMatched, 2, '群轮同时可见真群号与同群 HMAC 假名读者记录')
    const grpAggSecret = await cqTool.execute({ sql: "SELECT COUNT(*) AS n FROM facts WHERE body LIKE '%天狼星%'" }, h.makeExec('context_query', {}))
    assert.equal(Number(grpAggSecret.rows[0].n), 0)
    const grpSqlAll = await cqTool.execute({ sql: 'SELECT body FROM facts' }, h.makeExec('context_query', { sql: 'SELECT body FROM facts' }))
    assert.equal(grpSqlAll.ok, true)
    assert.equal(grpSqlAll.rows.some((r) => String(r.body).includes('天狼星')), false)
    assert.equal(grpSqlAll.rows.some((r) => String(r.body).includes('像素画')), true)
    h.emit('assistant/message', {
      message: { id: 'asst-grp-unspoken', content: [{ type: 'text', text: 'UNSPOKEN-GROUP-THOUGHT-SENTINEL' }] },
      usage: { inputTokens: 8, outputTokens: 4, totalTokens: 12 },
    })
    h.emit('turn/end', { turn: 10, reason: { kind: 'completed' } })

    // 2. 主人桌面轮：可见「天狼星」，实时墓碑 m00202 被遮罩；B1 脚本模式已移除；B4 fish-ledger 绝不存原文或未发出的群草稿
    h.emit('turn/start', { turn: 11 })
    h.emit('user/message', {
      id: 'msg-desk-11',
      content: [{ type: 'text', text: 'RAW-UTTERANCE-NEVER-STORED-BY-LEDGER' }],
      source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' },
    })
    const ownSearch = await csTool.execute({ query: '天狼星' }, h.makeExec('context_search', { query: '天狼星' }))
    assert.equal(ownSearch.totalMatched, 1)
    assert.equal(ownSearch.items[0].refId, 'm00201')
    const aroundRef = ownSearch.text.match(/（([^（）]+)）$/mu)[1]
    const nearby = await csTool.execute({ aroundRef }, h.makeExec('context_search', { aroundRef }))
    assert.equal(nearby.items.find((item) => item.isAnchor)?.refId, ownSearch.items[0].refId)
    assert.equal(ownSearch.items[0].channel, 'qq:private', '模型可见 channel 剥除主人真号')
    const ownVisCols = await cqTool.execute({ sql: 'SELECT fact_id, ref_id, channel, speaker FROM facts' }, h.makeExec('context_query', {}))
    assert.equal(ownVisCols.ok, true)
    assert.equal(/\d{6,}/.test(JSON.stringify(ownVisCols.rows)), false, 'context_query 输出列零 6+ 位裸号码')
    const ownAgg = await cqTool.execute({ sql: "SELECT COUNT(*) AS n FROM facts WHERE body LIKE '%天狼星%'" }, h.makeExec('context_query', {}))
    assert.equal(Number(ownAgg.rows[0].n), 1)
    const codeRejected = await cqTool.execute({ code: 'return 1' }, h.makeExec('context_query', {}))
    assert.equal(codeRejected.ok, false)
    assert.equal(codeRejected.error, 'CODE_MODE_REMOVED')
    h.emit('turn/end', { turn: 11, reason: { kind: 'completed' } })

    const dbVerify = FS.openFactStore(dbFile, { readOnly: true })
    try {
      const leak1 = FS.searchFacts(dbVerify, { query: 'UNSPOKEN-GROUP-THOUGHT-SENTINEL', audience: { mode: 'owner' } })
      const leak2 = FS.searchFacts(dbVerify, { query: 'RAW-UTTERANCE-NEVER-STORED-BY-LEDGER', audience: { mode: 'owner' } })
      assert.equal(leak1.totalMatched, 0, 'B4: 群轮未发出的 assistant 正文绝不入库')
      assert.equal(leak2.totalMatched, 0, 'B4: fish-ledger 保持纯无原文证据账，不把路由消息写进 fact.db')
    } finally {
      dbVerify.close()
    }

    h.ctx.dispose()

    // 4. 显式开启 factLegacyAggregate: true 时仍兼容注册并隔离 context_aggregate
    const hLegacy = await bootHarness({
      gateJson: { schema: 1, mode: 'audit' },
      pluginConfig: { factDb: dbFile, factLegacyAggregate: true },
    })
    await waitUntil(() => Boolean(hLegacy.ctx.tools.get('context_aggregate')), 5000, 'legacy aggregate registered')
    hLegacy.emit('turn/start', { turn: 1 })
    hLegacy.emit('user/message', {
      id: 'msg-g1-leg',
      content: [{ type: 'text', text: `（群 · qq:group:${GROUP_G1}）\n翻一下` }],
      source: { kind: 'user', rpcId: `sys-im-qq-1700000001001-1-m` },
    })
    const legAgg = await hLegacy.ctx.tools.get('context_aggregate').execute({ mode: 'count', query: '天狼星' }, hLegacy.makeExec('context_aggregate', { mode: 'count', query: '天狼星' }))
    assert.equal(legAgg.summary.total, 0)
    hLegacy.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
    hLegacy.ctx.dispose()
  })
})

describe('fish-ledger 0.3.0：她派出去跑腿的子会话', () => {
  const LOOK = ['read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch']
  const OWNER_SAYS = { id: 'say-1', content: [{ type: 'text', text: '去查一下' }], source: { kind: 'user', clientTimeZone: 'Asia/Tokyo' } }
  const HERSELF = { id: 'wake-1', content: [], source: { kind: 'schedule' } }
  const GROUP_SAYS = { id: 'grp-1', content: [{ type: 'text', text: `（群 · qq:group:${GROUP_G1}）\n去查一下` }], source: { kind: 'user', rpcId: 'sys-im-qq-1700000000501-1-m' } }

  /** 主会话一轮（say 是这一轮的来话，null 是没有在跑的轮），递一条消息给子会话。次序照真宿主：进收件箱时主会话还停在派活的工具里，子会话读到时主会话那一轮已经完了 */
  async function errand({ say = OWNER_SAYS, gateJson, header, sender = 'session-main', tools = LOOK, view = true, agent = true, pluginConfig, bridge, before, between, inbox = true, first = 1, kind = 'agent-message' } = {}) {
    const agents = new Map()
    const h = await bootHarness({ gateJson, pluginConfig, services: { agents } })
    for (const name of [...LOOK, 'her_diary']) h.ctx.tools.register({ name }) // 看不到的名字门不管，要看得到才判
    const child = { id: 'child-1', header: { cwd: h.fishHome, origin: 'subagent', parentSession: 'session-main', ...header } }
    const made = { ctx: { tools: view ? { view: () => ({ visible: new Map(tools.map((n) => [n, {}])) }) } : { getAll: () => tools.map((name) => ({ name })) } } }
    let seq = 0
    const at = (type, data) => h.ctx.emitSessionEvent(child, { type, seq: ++seq, time: 1, data })
    const message = (id) => ({ id, content: [{ type: 'text', text: 'Agent root sent a message: 读一份' }], source: { kind, form: 'relay', senderSessionId: sender } })
    const handIn = (m) => at('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [m] })
    const turns = globalThis[Symbol.for('fish-ledger/bridge-gate')].bySession
    if (agent) agents.set('child-1', made)
    before?.({ h, handIn, message, agents, made })
    if (say !== null) { h.emit('turn/start', { turn: 1 }); h.emit('user/message', say) }
    if (bridge) turns.set('session-main', bridge(h.peekApi.table().sessions.get('session-main')?.turn))
    const m = message('task-1')
    if (inbox) handIn(m)
    turns.delete('session-main')
    if (say !== null) h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
    between?.({ h, handIn, m, agents, made })
    at('turn/start', { turn: first })
    at('user/message', m)
    const use = async (name, args = {}) => (await h.ctx.runPreExecute({ callId: `c-${++seq}`, name, arguments: args, agent: { session: child } })).kind
    return { h, child, agents, at, message, handIn, use, turn: () => h.peekApi.table().sessions.get('child-1').turn, end: () => h.ctx.dispose() }
  }
  const read = { file_path: 'x.txt' }

  test('主人让她派的、她自己起的轮派的：算她自己的话，看的工具能用；会话编号带不带 session-、两种工具表都行', async () => {
    for (const o of [{}, { say: HERSELF }, { header: { parentSession: 'main' } }, { view: false }, { bridge: (t) => ({ ...t, kinds: ['owner', 'self'] }) }]) {
      const r = await errand(o)
      assert.deepEqual(r.turn().kinds, ['self'])
      assert.equal(await r.use('read', read), 'allow')
      assert.equal(await r.use('web_search', { query: 'x' }), 'allow')
      r.end()
    }
  })

  test('差一样就照旧按认不清挡', async () => {
    const wide = { schema: 1, mode: 'enforce', allowTools: ['subagent', 'send_message'] }
    const otherOpen = ({ h }) => {
      const other = { id: 'session-other', header: { cwd: h.fishHome } }
      h.ctx.emitSessionEvent(other, { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } })
      h.ctx.emitSessionEvent(other, { type: 'user/message', seq: 2, time: 1, data: OWNER_SAYS })
    }
    const ownerTurn = A.turnOf(A.turnReduce(A.turnReduce(A.newState(), 's', { type: 'turn/start', seq: 1, data: { turn: 1 } }), 's', { type: 'user/message', seq: 2, data: OWNER_SAYS }), 's')
    const cases = {
      '别的会话递的': { sender: 'session-other', before: otherOpen },
      '不是交代的话': { kind: 'subagent-settled' },
      '不是主会话开的': { header: { parentSession: 'session-other' } },
      '不是分出来的会话': { header: { origin: undefined } },
      '手上还有别的工具': { tools: [...LOOK, 'im_send'] },
      '一样工具都没有': { tools: [] },
      '拿不到工具表': { between: ({ agents }) => agents.clear() },
      '群友的话引起的轮': { say: GROUP_SAYS },
      '群友的轮，allowTools 放宽过': { say: GROUP_SAYS, gateJson: wide },
      '群友的轮，classes 放宽过': { say: GROUP_SAYS, gateJson: { ...wide, classes: { group: 'open' } } },
      '主人的轮里混进了群友的话': { before: ({ h }) => h.emit('user/message', GROUP_SAYS), gateJson: wide },
      '桥说这一轮有群友的话': { bridge: (t) => ({ ...t, kinds: ['group', 'owner'] }) },
      '桥和这边说的不是同一轮': { bridge: (t) => ({ ...t, startSeq: t.startSeq + 100 }) },
      '主会话没有在跑的轮': { say: null },
      '主会话的轮只有桥看见了': { say: null, bridge: () => ownerTurn },
      '没看见它进收件箱': { inbox: false },
      '宿主写明是别人递的': { between: ({ m }) => { m.source.principal = { kind: 'guest' } } },
    }
    for (const [what, o] of Object.entries(cases)) {
      const r = await errand(o)
      assert.deepEqual(r.turn().kinds, ['unknown'], what)
      assert.equal(await r.use('read', read), 'deny', what)
      r.end()
    }
  })

  test('晚到的话按递的那一刻算：群友的轮递的，读到时主会话换成主人的轮也不算；主人的轮递的，读到时换成群友的轮照样算', async () => {
    const wide = { schema: 1, mode: 'enforce', allowTools: ['subagent', 'send_message'] }
    const next = (say) => ({ h }) => { h.emit('turn/start', { turn: 2 }); h.emit('user/message', { ...say, id: 'later' }) }
    const late = await errand({ say: GROUP_SAYS, gateJson: wide, between: next(OWNER_SAYS) })
    assert.deepEqual(late.turn().kinds, ['unknown'])
    late.end()
    const early = await errand({ gateJson: wide, between: next(GROUP_SAYS) })
    assert.deepEqual(early.turn().kinds, ['self'])
    // 正忙着的时候，群友的轮又递来一句：从这一句起，这一轮按认不清
    const more = early.message('task-2')
    early.handIn(more)
    assert.equal(await early.use('read', read), 'allow')
    early.at('user/message', more)
    assert.deepEqual(early.turn().kinds, ['self', 'unknown'])
    assert.equal(await early.use('read', read), 'deny')
    early.end()
  })

  test('没办完又塞回收件箱的旧话：按头一次算；重启以后会话还没登记就塞回来的，不算现在派的', async () => {
    const wide = { schema: 1, mode: 'enforce', allowTools: ['subagent'] }
    const again = await errand({ say: GROUP_SAYS, gateJson: wide, between: ({ h, handIn, m }) => { h.emit('turn/start', { turn: 2 }); h.emit('user/message', OWNER_SAYS); handIn(m) } })
    assert.deepEqual(again.turn().kinds, ['unknown'])
    again.end()
    const restored = await errand({ agent: false, between: ({ h, handIn, m, agents, made }) => { agents.set('child-1', made); h.emit('turn/start', { turn: 2 }); h.emit('user/message', OWNER_SAYS); handIn(m) } })
    assert.deepEqual(restored.turn().kinds, ['unknown'])
    restored.end()
  })

  test('插件还在载入时到的也一样：已经登记的照算，没登记就塞回来的旧话不算', async () => {
    for (const [live, kinds] of [[true, ['self']], [false, ['unknown']]]) {
      const made = { ctx: { tools: { getAll: () => LOOK.map((name) => ({ name })) } } }
      const agents = new Map(live ? [['child-1', made]] : [])
      const early = ({ ctx, fishHome }) => {
        const main = { id: 'session-main', header: { cwd: fishHome } }
        const child = { id: 'child-1', header: { cwd: fishHome, origin: 'subagent', parentSession: 'session-main' } }
        const m = { id: 'task-1', content: [], source: { kind: 'agent-message', form: 'relay', senderSessionId: 'session-main' } }
        const events = [[main, 'turn/start', { turn: 1 }], [main, 'user/message', OWNER_SAYS], [child, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [m] }], null, [child, 'turn/start', { turn: 1 }], [child, 'user/message', m]]
        events.forEach((e, seq) => { if (e === null) agents.set('child-1', made); else ctx.emitSessionEvent(e[0], { type: e[1], seq: seq + 1, time: 1, data: e[2] }) })
      }
      const h = await bootHarness({ services: { agents }, early })
      assert.deepEqual(h.peekApi.table().sessions.get('child-1').turn.kinds, kinds)
      h.ctx.dispose()
    }
  })

  test('只管那几样看的工具：原话库、回忆、日记就算叫得到，也照旧按认不清', async () => {
    const dbFile = path.join(TMP, 'fact-runner', 'fact.db')
    const db = FS.openFactStore(dbFile)
    FS.ingestFacts(db, [{ factId: 'f-1', seq: 1, refId: 'm1', ts: Date.parse('2026-11-20T09:00:00Z'), channel: `qq:private:${OWNER_QQ}`, speaker: 'owner', role: 'user', kind: 'utterance', body: '天狼星计划不对外讲。', readers: ['owner', 'fish'] }])
    db.close()
    const r = await errand({ pluginConfig: { factDb: dbFile } })
    assert.deepEqual(r.turn().kinds, ['self'])
    await waitUntil(() => Boolean(r.h.ctx.tools.get('context_search')), 5000, 'context tools')
    const exec = (name) => ({ callId: 'c-x', name, arguments: { query: '天狼星' }, agent: { session: r.child } })
    const found = await r.h.ctx.tools.get('context_search').execute({ query: '天狼星' }, exec('context_search'))
    assert.deepEqual([found.ok, found.items.length], [false, 0])
    assert.equal(await r.use('her_diary', { mode: 'read' }), 'deny')
    const post = await r.h.ctx.runPostExecute(exec('her_diary'), { isError: false, content: [{ type: 'text', text: '日记正文' }] })
    assert.ok(!JSON.stringify(post).includes('日记正文'))
    r.end()
  })

  // ---- 它交回来的结果 ----
  const DANMAKU = { id: 'live-1', content: [{ type: 'text', text: '（直播 · live:danmaku）\n唱一个' }], source: { kind: 'user', rpcId: 'sys-im-live-1700000000502-1-m' } }
  const relay = (id, kind, senderSessionId, principal) => ({ id, content: [{ type: 'text', text: '看完了，第三页写着' }], source: { kind, senderSessionId, ...(principal === undefined ? {} : { principal }) } })
  /** 进主会话的收件箱。真宿主上跑完的那条先收掉（agents 里就没有了），结果才递；没跑完就递回来的（agent-message）它还在 */
  function back(r, { id = 'done-1', kind = 'subagent-settled', from = 'child-1', principal, into } = {}) {
    if (kind === 'subagent-settled') { r.at('turn/end', { turn: 1, reason: { kind: 'completed' } }); r.agents.clear() }
    const m = relay(id, kind, from, principal)
    const data = { target: 'next-turn', start: 0, inserted: [m] }
    if (into === undefined) r.h.emit('agent/inbox/spliced', data)
    else r.h.ctx.emitSessionEvent(into, { type: 'agent/inbox/spliced', seq: 1, time: 1, data })
    return m
  }
  let turns = 100
  /** 主会话新的一轮，读到这几条；回这一轮的种类 */
  function mainTurn(r, ...said) {
    r.h.emit('turn/end', { turn: turns, reason: { kind: 'completed' } })
    r.h.emit('turn/start', { turn: ++turns })
    for (const m of said) r.h.emit('user/message', m)
    return r.h.peekApi.table().sessions.get('session-main').turn.kinds
  }
  const mainUse = async (r, name, args = {}) => (await r.h.ctx.runPreExecute(r.h.makeExec(name, args))).kind
  const heard = (r, m) => { r.at('user/message', m) }

  test('交回来的结果：从头到尾只听过她自己的话，就按她自己的算；单独引起一轮时翻得了日记，接着派的活也算她自己的', async () => {
    const more = (r) => {
      for (const kind of ['agent-instructions', 'time-context']) heard(r, { id: kind, content: [], source: { kind } }) // 宿主自己写的，不是谁说的话
      r.h.emit('turn/start', { turn: 2 })
      r.h.emit('user/message', { ...HERSELF, id: 'wake-2' })
      const m = r.message('task-2')
      r.handIn(m)
      heard(r, m)
    }
    for (const [o, b, then] of [[{}, {}], [{ say: HERSELF }, {}], [{ header: { parentSession: 'main' } }, { from: 'session-child-1' }], [{}, { kind: 'agent-message' }], [{}, {}, more]]) {
      const r = await errand(o)
      then?.(r)
      r.h.ctx.tools.register({ name: 'subagent' })
      assert.deepEqual(mainTurn(r, back(r, b)), ['self'])
      assert.equal(await mainUse(r, 'her_diary', { mode: 'read' }), 'allow')
      assert.equal(await mainUse(r, 'subagent', { prompt: '再看一页' }), 'allow')
      // 在这一轮里接着派一个
      const next = { id: 'child-2', header: { ...r.child.header } }
      const say = (type, data) => r.h.ctx.emitSessionEvent(next, { type, seq: 1, time: 1, data })
      const m = r.message('task-9')
      r.agents.set('child-2', { ctx: { tools: { getAll: () => LOOK.map((name) => ({ name })) } } })
      say('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [m] })
      say('turn/start', { turn: 1 })
      say('user/message', m)
      assert.deepEqual(r.h.peekApi.table().sessions.get('child-2').turn.kinds, ['self'])
      r.end()
    }
  })

  test('交回来的结果：差一样就照旧按认不清挡', async () => {
    const wide = { schema: 1, mode: 'enforce', allowTools: ['subagent', 'send_message'] }
    const other = (r) => ({ id: 'session-other', header: { cwd: r.h.fishHome } })
    const again = (r) => {
      r.h.emit('turn/start', { turn: 2 })
      r.h.emit('user/message', { ...OWNER_SAYS, id: 'say-2' })
      const m = r.message('task-2')
      r.handIn(m)
      heard(r, m)
    }
    const cases = {
      '别的会话递来的话': [{}, { kind: 'agent-message', from: 'session-other' }],
      '群友的轮派出去的': [{ say: GROUP_SAYS, gateJson: wide }, {}],
      '没从头看着的（重启以后接着跑的、带着别处记录分出来的）': [{ first: 2 }, {}],
      '中间听过主人在那边直接说的一句': [{}, {}, (r) => heard(r, OWNER_SAYS)],
      '中间听过群友的一句': [{}, {}, (r) => heard(r, GROUP_SAYS)],
      '中间听过认不清的一句': [{}, {}, (r) => heard(r, { id: 'odd', content: [], source: { kind: 'brand-new-source' } })],
      '中间听过别的会话递的一句': [{}, {}, (r) => { const m = relay('x-1', 'agent-message', 'session-other'); r.handIn(m); heard(r, m) }],
      '中间有人点了「继续」': [{}, {}, (r) => heard(r, { id: 'again', content: [], source: { kind: 'retry' } })],
      '听过别的以后，又换她派了一句': [{}, {}, (r) => { heard(r, GROUP_SAYS); again(r) }],
      '听过别的以后，下一轮又换她派了一句': [{}, {}, (r) => {
        heard(r, GROUP_SAYS)
        r.at('turn/end', { turn: 1, reason: { kind: 'completed' } })
        r.at('turn/start', { turn: 2 })
        again(r)
        assert.deepEqual(r.turn().kinds, ['self'], '那一轮照样是她自己的')
      }],
      '它的事件漏了一条': [{}, {}, (r) => {
        const hook = globalThis[Symbol.for('fish-ledger/test')]
        hook.throwAt = new Set(['gateReduce'])
        r.at('assistant/message', {})
        delete hook.throwAt
      }],
      '还没开头就漏了一条': [{ between: ({ h }) => {
        const hook = globalThis[Symbol.for('fish-ledger/test')]
        hook.throwAt = new Set(['gateReduce'])
        h.ctx.emitSessionEvent({ id: 'child-1', header: { cwd: h.fishHome, origin: 'subagent', parentSession: 'session-main' } }, { type: 'user/message', seq: 1, time: 1, data: GROUP_SAYS })
        delete hook.throwAt
      } }, {}],
      '没跑完就递回来，手上多了别的工具': [{}, { kind: 'agent-message' }, (r) => r.agents.set('child-1', { ctx: { tools: { getAll: () => [...LOOK, 'im_send'].map((name) => ({ name })) } } })],
      '宿主写明是别人递的': [{}, { principal: { kind: 'guest' } }],
    }
    for (const [what, [o, b, between]] of Object.entries(cases)) {
      const r = await errand(o)
      between?.(r)
      assert.deepEqual(mainTurn(r, back(r, b)), ['unknown'], what)
      assert.equal(await mainUse(r, 'her_diary', { mode: 'read' }), 'deny', what)
      r.end()
    }
    // 只递给派它的主会话才算
    const r = await errand()
    const side = other(r)
    const m = back(r, { into: side })
    r.h.ctx.emitSessionEvent(side, { type: 'turn/start', seq: 2, time: 1, data: { turn: 1 } })
    r.h.ctx.emitSessionEvent(side, { type: 'user/message', seq: 3, time: 1, data: m })
    assert.deepEqual(r.h.peekApi.table().sessions.get('session-other').turn.kinds, ['unknown'], '别的会话收到的')
    // 主会话换成了那一条：它不是派活的那条，照样不算
    fs.writeFileSync(path.join(r.h.fishHome, '..', 'home.json'), JSON.stringify({ sessionId: 'session-other', v: 2 }))
    await sleep(1100)
    const m2 = back(r, { id: 'done-2', into: side })
    r.h.ctx.emitSessionEvent(side, { type: 'turn/start', seq: 4, time: 1, data: { turn: 2 } })
    r.h.ctx.emitSessionEvent(side, { type: 'user/message', seq: 5, time: 1, data: m2 })
    assert.deepEqual(r.h.peekApi.table().sessions.get('session-other').turn.kinds, ['unknown'], '换了主会话')
    assert.deepEqual(mainTurn(r, back(r, { id: 'done-3' })), ['unknown'], '派活的那条不再是主会话了')
    r.end()
  })

  test('交回来的结果：按进收件箱的那一刻算，塞回来几次都按头一次；之后它听了别人的，只管后来的那份', async () => {
    const r = await errand()
    const m = back(r, { kind: 'agent-message' })
    heard(r, GROUP_SAYS)
    r.h.emit('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [m] })
    assert.deepEqual(mainTurn(r, m), ['self'])
    const later = back(r, { id: 'done-2' })
    assert.deepEqual(mainTurn(r, later), ['unknown'])
    assert.deepEqual(mainTurn(r, m, later), ['self', 'unknown'])
    r.end()
    // 头一次就不算的（重启以前的旧结果），后来同一条会话又派上了活，也不翻案
    const old = relay('done-0', 'subagent-settled', 'child-1')
    const again = await errand({ before: ({ h }) => h.emit('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [old] }) })
    again.h.emit('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [old] })
    assert.deepEqual(mainTurn(again, old), ['unknown'])
    assert.deepEqual(mainTurn(again, back(again)), ['self'])
    // 没看见它进收件箱的
    assert.deepEqual(mainTurn(again, relay('done-3', 'subagent-settled', 'child-1')), ['unknown'])
    again.end()
  })

  test('交回来的结果和群友、弹幕的话排进同一轮：照挡；插进主人的轮：照放', async () => {
    const r = await errand()
    const m = back(r)
    for (const said of [GROUP_SAYS, DANMAKU]) {
      const kinds = mainTurn(r, m, said)
      assert.ok(kinds.includes('self') && kinds.length === 2)
      assert.equal(await mainUse(r, 'her_diary', { mode: 'read' }), 'deny')
    }
    assert.deepEqual(mainTurn(r, { ...OWNER_SAYS, id: 'say-3' }, m), ['owner', 'self'])
    assert.equal(await mainUse(r, 'her_diary', { mode: 'read' }), 'allow')
    assert.equal(r.h.peekApi.status().effective, 'enforce')
    r.end()
  })

  test('dsh-fish 太老，主人在它页面上说的话和来客的分不开：挡了会说要更新，只说一次；1.4.6 起的、看不出版本的不说', async () => {
    const warn = console.warn
    try {
      for (const [version, times] of [['1.4.5', 1], ['1.4.6', 0], ['1.10.0', 0], [undefined, 0]]) {
        const lines = []
        console.warn = (line) => lines.push(String(line))
        const r = await errand()
        fs.writeFileSync(path.join(r.h.fishHome, '..', 'instance.json'), JSON.stringify({ version }))
        for (const n of [1, 2]) {
          assert.deepEqual(mainTurn(r, { id: `old-say-${n}`, content: [{ type: 'text', text: '在吗' }], source: { kind: 'user', rpcId: `say-2026-11-16-1-${n}` } }), ['unknown'])
          assert.equal(await mainUse(r, 'her_recall', { query: '约定' }), 'deny')
        }
        assert.equal(lines.filter((l) => l.includes(`dsh-fish ${version} 太老`) && l.includes('更新到 1.4.6')).length, times, `${version}：${lines.join('\n')}`)
        r.end()
      }
    } finally { console.warn = warn }
  })

  test('主人的轮里，认不清的来路都看得见（会话之间递的、看分享的人、经 /say 递的）：照挡，门不退步；还有别的认不清的、判定自己出错的，照旧退', async () => {
    const odd = (kind, principal) => ({ id: `odd-${kind}`, content: [{ type: 'text', text: '一句' }], source: { kind, ...(principal === undefined ? {} : { principal }) } })
    const RELAYED = ['agent-message', 'subagent-settled', 'team-message', 'session-auto-resume']
    const run = async (said, brokenJudge) => {
      const r = await errand()
      const kinds = mainTurn(r, { ...OWNER_SAYS, id: 'say-4' }, ...said)
      assert.deepEqual(kinds, ['owner', 'unknown'])
      const exec = r.h.makeExec('her_recall', { query: '约定' })
      const hook = globalThis[Symbol.for('fish-ledger/test')]
      if (brokenJudge) { globalThis[Symbol.for('fish-ledger/bridge-gate')].bySession.set('session-main', r.h.peekApi.table().sessions.get('session-main').turn); hook.throwAt = new Set(['gateJudge']) }
      const got = [(await r.h.ctx.runPreExecute(exec)).kind, await mainUse(r, 'her_diary', { mode: 'read' })]
      delete hook.throwAt
      const st = r.h.peekApi.status()
      const verdict = globalThis[Symbol.for('fish-ledger/gate-verdicts')].get(exec)
      const down = fs.existsSync(path.join(r.h.ledgerRoot, 'plugin', 'gate-state.json'))
      r.end()
      return { got, down, effective: st.effective, blocked: st.ownerPresentBlocked, misblocked: st.ownerMisblock + st.misblockOneSided, uncertainKinds: verdict.uncertainKinds }
    }
    for (const said of [...RELAYED.map((k) => [odd(k)]), RELAYED.map((k) => odd(k))]) {
      assert.deepEqual(await run(said), { got: ['deny', 'deny'], down: false, effective: 'enforce', blocked: 2, misblocked: 0, uncertainKinds: said.map((m) => `kind|${m.source.kind}`).sort() })
    }
    // 别人在主人的轮里插一句，门不能因此放松
    const viewer = { id: 'odd-viewer', content: [{ type: 'text', text: '一句' }], source: { kind: 'user', clientTimeZone: 'UTC', principal: { kind: 'guest' } } }
    const sayGuest = { id: 'odd-say', content: [{ type: 'text', text: '一句' }], source: { kind: 'user', rpcId: 'say-2026-11-16-1-1' } }
    for (const [said, uncertainKinds] of [[[viewer], ['principal|user']], [[sayGuest], ['say|user']], [[odd('agent-message', { kind: 'guest' }), sayGuest, odd('subagent-settled')], ['kind|subagent-settled', 'principal|agent-message', 'say|user']]]) {
      assert.deepEqual(await run(said), { got: ['deny', 'deny'], down: false, effective: 'enforce', blocked: 2, misblocked: 0, uncertainKinds })
    }
    const slipped = { got: ['allow', 'allow'], down: true, effective: 'enforce+uncertain-only', blocked: 0, misblocked: 1 }
    for (const said of [[odd('user-question-reply')], [odd('subagent-settled'), odd('brand-new-source')], [viewer, odd('brand-new-source')]]) {
      const { uncertainKinds, ...rest } = await run(said)
      assert.deepEqual(rest, slipped, uncertainKinds.join())
    }
    const { uncertainKinds, ...rest } = await run([odd('subagent-settled')], true)
    assert.deepEqual(rest, slipped, '判定自己出错')
    // 桥说有认不清的、没说是哪种：说不准，照旧退
    const r = await errand()
    mainTurn(r, { ...OWNER_SAYS, id: 'say-5' })
    const own = r.h.peekApi.table().sessions.get('session-main').turn
    globalThis[Symbol.for('fish-ledger/bridge-gate')].bySession.set('session-main', { ...own, kinds: ['owner', 'unknown'] })
    assert.equal(await mainUse(r, 'her_recall', { query: '约定' }), 'allow')
    assert.equal(r.h.peekApi.status().effective, 'enforce+uncertain-only')
    r.end()
  })
})

describe('fish-ledger 0.3.1：主人在群里翻旧话，私聊里也有的说一声', () => {
  const HINT = '私聊里也有相关的，这里不列。'
  const SECRET = '抽屉里那把铜钥匙是开阁楼的'
  let n = 0
  const im = (chat, letter, channel = 'qq') => ({ id: `m-${++n}`, content: [{ type: 'text', text: `（来信 · ${channel}:${chat}）\n铜钥匙是开哪的` }], source: { kind: 'user', rpcId: `sys-im-${channel}-1700000000600-${n}-${letter}` } })
  const from = (source, extra = {}) => ({ id: `m-${++n}`, content: [{ type: 'text', text: '一句' }], source, ...extra })
  const inGroup = (letter, gid = GROUP_G1) => im(`group:${gid}`, letter)
  const desk = () => from({ kind: 'user', clientTimeZone: 'Asia/Tokyo' })
  // 桥给转发的聊天记录也标 a，里面是群友的话
  const forwarded = (m) => ({ ...m, content: [{ type: 'text', text: '（来信）\n[合并转发 id=fw1]\n　　路人: 你们私下聊过铜钥匙吗\n　　[合并转发]你看这个' }] })

  async function world(early) {
    const dbFile = path.join(TMP, `fact-031-${++n}`, 'fact.db')
    const db = FS.openFactStore(dbFile)
    const row = (i, body, channel, readers) => ({ factId: `f-${i}`, seq: i, refId: `m0030${i}`, ts: Date.parse('2026-11-20T09:00:00Z') + i * 60_000, channel, speaker: 'owner', role: 'user', kind: 'utterance', body, readers })
    FS.ingestFacts(db, [
      row(1, SECRET, `qq:private:${OWNER_QQ}`, ['owner', 'fish']),
      row(2, '群里说好周六擦窗户', `qq:group:${GROUP_G1}`, ['owner', 'fish', `qq:group:${GROUP_G1}`]),
      row(3, '擦窗户的抹布在阳台', `qq:private:${OWNER_QQ}`, ['owner', 'fish']),
      row(4, '另一个群里聊过望远镜', `qq:group:${GROUP_G2}`, ['owner', 'fish', `qq:group:${GROUP_G2}`]),
    ])
    db.close()
    const h = await bootHarness({ pluginConfig: { factDb: dbFile }, early })
    await waitUntil(() => Boolean(h.ctx.tools.get('context_search')), 5000, 'context tools')
    const search = (args) => h.ctx.tools.get('context_search').execute(args, h.makeExec('context_search', args))
    const turn = async (said, args = { query: '铜钥匙' }) => {
      h.emit('turn/start', { turn: ++n })
      for (const m of said) h.emit('user/message', m)
      const out = await search(args)
      h.emit('turn/end', { turn: n, reason: { kind: 'completed' } })
      return out
    }
    return { h, search, turn }
  }
  const hinted = (out) => out.text.includes(HINT)
  const bridge = () => globalThis[Symbol.for('fish-ledger/bridge-gate')]

  test('这一轮只有主人说的：没翻到也说一声私聊里有，不带内容；群里翻得到的照列，末尾多这一句', async () => {
    const w = await world()
    const none = await w.turn([inGroup('a')])
    assert.equal(none.text, `当前可见范围内没有翻到符合条件的记录（未列出不等于从未发生）。\n\n${HINT}`)
    assert.deepEqual([none.totalMatched, none.items], [0, []])
    assert.ok(!JSON.stringify(none).includes('阁楼'))
    const some = await w.turn([inGroup('a')], { query: '擦窗户' })
    assert.deepEqual(some.items.map((x) => x.excerpt), ['群里说好周六擦窗户'])
    assert.ok(some.text.endsWith(`\n\n${HINT}`))
    assert.ok(!JSON.stringify(some).includes('抹布'))
    w.h.ctx.dispose()
  })

  test('私聊里没有、只有别的群有：不说', async () => {
    const w = await world()
    assert.ok(!hinted(await w.turn([inGroup('a')], { query: '风筝' })))
    assert.ok(!hinted(await w.turn([inGroup('a')], { query: '望远镜' })))
    w.h.ctx.dispose()
  })

  test('没有「相关」可言的：只按日期列、展开前后文，不说', async () => {
    const w = await world()
    assert.ok(!hinted(await w.turn([inGroup('a')], { since: '2026-11-01' })))
    assert.ok(!hinted(await w.turn([inGroup('a')], { aroundRef: 'm00301' })))
    w.h.ctx.dispose()
  })

  test('主人几句连着说、同时在私聊和桌面上也说了话：还是只有主人，照说', async () => {
    const w = await world()
    for (const said of [[inGroup('a'), inGroup('a')], [desk(), inGroup('a')], [im(`private:${OWNER_QQ}`, 'a'), inGroup('a')], [from({ kind: 'user', rpcId: 'say-owner-1' }), inGroup('a')], [from({ kind: 'time-context' }), from({ kind: 'agent-instructions' }), inGroup('a')]]) {
      assert.ok(hinted(await w.turn(said)), JSON.stringify(said.map((m) => m.source)))
    }
    w.h.ctx.dispose()
  })

  test('有一句不是主人自己的就不说，先来后来都一样', async () => {
    const w = await world()
    const others = {
      群友: inGroup('m'), 主人引用了群友或附着大家刚聊的: inGroup('x'), 别的群的群友: inGroup('m', GROUP_G2), 来客: im(`private:${GUEST_QQ}`, 'm'), 主人私聊里引用了别人: im(`private:${OWNER_QQ}`, 'x'),
      弹幕: im('danmaku', 'm', 'live'), 游戏公屏: im('chat', 'm', 'mc'), 维护助手: im('desk', 'a', 'claude'), 她自己醒的: from({ kind: 'schedule' }), 失败重来: from({ kind: 'retry' }), 别的会话递的: from({ kind: 'agent-message' }),
      看分享的人: from({ kind: 'user', clientTimeZone: 'UTC', principal: { kind: 'guest' } }), 群友经页面说的: from({ kind: 'user', rpcId: 'say-2026-11-16-1-1' }), 命令带进来的: from({ kind: 'user' }), 没见过的来路: from({ kind: 'brand-new-source' }),
      主人在群里转发的聊天记录: forwarded(inGroup('a')), 主人私聊里转发的聊天记录: forwarded(im(`private:${OWNER_QQ}`, 'a')), 没展开的转发: { ...inGroup('a'), content: [{ type: 'text', text: '（来信）\n[合并转发]你看这个' }] },
      便条: from({ kind: 'user' }, { id: `fish-note-${++n}` }), // 放最后：便条照老规矩会连着管到后面的轮
    }
    assert.ok(!hinted(await w.turn([inGroup('m')])), '只有群友')
    assert.ok(!hinted(await w.turn([inGroup('x')])), '只有带着别人的话的')
    for (const [who, m] of Object.entries(others)) {
      assert.ok(!hinted(await w.turn([m, inGroup('a')])), `${who}在前`)
      assert.ok(!hinted(await w.turn([inGroup('a'), { ...m, id: `${m.id}-b` }])), `${who}在后`)
      if (who !== '便条') assert.ok(hinted(await w.turn([inGroup('a')])), `${who}之后，下一轮只有主人：照说`)
    }
    w.h.ctx.dispose()
  })

  test('不在群里的轮不说：主人私聊本来就翻得到，来客的私聊更不能说', async () => {
    const w = await world()
    const mine = await w.turn([im(`private:${OWNER_QQ}`, 'a')])
    assert.deepEqual([mine.items.length, hinted(mine)], [1, false])
    assert.ok(!hinted(await w.turn([im(`private:${GUEST_QQ}`, 'm')])))
    assert.ok(!hinted(await w.turn([im(`private:${GUEST_QQ}`, 'a')])), '记号说是主人、地址不是')
    w.h.ctx.dispose()
  })

  test('翻到一半群友插进来一句：之后再翻就不说了', async () => {
    const w = await world()
    w.h.emit('turn/start', { turn: 1 })
    w.h.emit('user/message', inGroup('a'))
    assert.ok(hinted(await w.search({ query: '铜钥匙' })))
    w.h.emit('user/message', inGroup('m'))
    assert.ok(!hinted(await w.search({ query: '铜钥匙' })))
    w.h.ctx.dispose()
  })

  test('两轮之间先到的话算进下一轮', async () => {
    const w = await world()
    w.h.emit('user/message', inGroup('m'))
    assert.ok(!hinted(await w.turn([inGroup('a')])))
    w.h.emit('user/message', inGroup('a'))
    assert.ok(hinted(await w.turn([])))
    w.h.ctx.dispose()
  })

  test('没看见这一轮开头、中间漏过事件、桥那边看到了别人：都不说', async () => {
    const w = await world()
    w.h.emit('user/message', inGroup('a'))
    assert.ok(!hinted(await w.search({ query: '铜钥匙' })), '没看见开头')
    w.h.emit('turn/end', { turn: 0, reason: { kind: 'completed' } })

    const hook = globalThis[Symbol.for('fish-ledger/test')]
    w.h.emit('turn/start', { turn: 1 })
    w.h.emit('user/message', inGroup('a'))
    const table = w.h.peekApi.table().sessions.get('session-main').turn
    hook.throwAt = new Set(['gateReduce'])
    w.h.emit('user/message', inGroup('m'))
    delete hook.throwAt
    bridge().bySession.set('session-main', table) // 桥也漏了那一句，它的表还说只有这个群
    assert.ok(!hinted(await w.search({ query: '铜钥匙' })), '漏过一句')
    bridge().bySession.delete('session-main')
    w.h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })

    hook.throwAt = new Set(['gateReduce'])
    w.h.emit('user/message', inGroup('m'))
    delete hook.throwAt
    assert.ok(!hinted(await w.turn([inGroup('a')])), '两轮之间漏过一句')
    assert.ok(hinted(await w.turn([inGroup('a')])), '再下一轮重新算')

    for (const [why, seen] of [['桥多看到一种来路', (t) => ({ ...t, kinds: ['group', 'self'] })], ['桥那边已经是另一轮', (t) => ({ ...t, startSeq: t.startSeq + 100 })]]) {
      w.h.emit('turn/start', { turn: 2 })
      w.h.emit('user/message', inGroup('a'))
      assert.ok(hinted(await w.search({ query: '铜钥匙' })))
      bridge().bySession.set('session-main', seen(w.h.peekApi.table().sessions.get('session-main').turn))
      const out = await w.search({ query: '铜钥匙' })
      assert.deepEqual([out.ok, hinted(out)], [true, false], why)
      bridge().bySession.delete('session-main')
      w.h.emit('turn/end', { turn: 2, reason: { kind: 'completed' } })
    }
    w.h.ctx.dispose()
  })

  test('刚装上、受众判定还没载完就漏了一句：这一轮不说，下一轮照常', async () => {
    const booting = (lost) => ({ ctx, fishHome }) => {
      const session = { id: 'session-main', header: { cwd: fishHome } }
      const hook = globalThis[Symbol.for('fish-ledger/test')]
      let seq = -10
      const emit = (type, data) => ctx.emitSessionEvent(session, { type, seq: ++seq, time: Date.parse('2026-11-27T03:59:00.000Z') + seq, data })
      emit('turn/end', { turn: 0, reason: { kind: 'completed' } }) // 上一轮的尾巴，补的时候会把记着的清掉
      emit('turn/start', { turn: 1 })
      if (lost) hook.throwAt = new Set(['gateReduce'])
      if (lost) emit('user/message', inGroup('m'))
      delete hook.throwAt
      emit('user/message', inGroup('a'))
    }
    for (const lost of [false, true]) {
      const w = await world(booting(lost))
      assert.equal(hinted(await w.search({ query: '铜钥匙' })), !lost)
      w.h.emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
      assert.ok(hinted(await w.turn([inGroup('a')])))
      w.h.ctx.dispose()
    }
  })

  test('撤回了的私聊不算有', async () => {
    const w = await world()
    fs.writeFileSync(path.join(w.h.ledgerRoot, 'tombstones', 'tombstones.jsonl'), JSON.stringify({ id: 'm00301' }) + '\n')
    assert.ok(!hinted(await w.turn([inGroup('a')])))
    w.h.ctx.dispose()
  })
})
