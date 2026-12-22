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
async function bootHarness({ gateJson = { schema: 1, mode: 'enforce' }, lookup, pluginConfig } = {}) {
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
  const ctx = createMiniContext({ toolsView })
  const mod = await import(`${PLUGIN_URL}?case=${envIdx}`)
  mod.apply(ctx, pluginConfig)
  cleanups.push(() => ctx.dispose())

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
    assert.equal(st.audience.version, '1.4.7')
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
    assert.equal(st.audience.version, '1.4.7')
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
