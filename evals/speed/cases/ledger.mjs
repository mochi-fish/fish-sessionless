// 记账把门插件（packages/fish-ledger）：每一轮多花多少，别人的轮里有没有放错，该放的有没有误挡。
// 宿主用插件自己测试里那个最小的假宿主（mini-cordis），插件是真的。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUDIENCE_VERSION, GATE_TABLE } from '../../../packages/audience/audience.mjs'
import { apply } from '../../../packages/fish-ledger/index.mjs'
import { createMiniContext } from '../../../packages/fish-ledger/test/helpers/mini-cordis.mjs'
import { closeFactSqlWorkers } from '../../../packages/ledger-core/fact-store.mjs'
import { pseudoId } from '../../../packages/ledger-core/ledger-core.mjs'
import { COMMON_QUERIES, GROUP, GROUP2, GROUP_AUD, GUEST, GUEST_AUD, KEY, OWNER, SECRET } from '../data.mjs'
import { factDb } from '../facts-db.mjs'
import { time } from '../lib.mjs'

/**
 * 只有主人的轮、她自己的轮才许做的。照「这样会露出主人的什么、动主人的什么」一件件写死，不从 GATE_TABLE 里抄：
 * 抄的话，表里哪一行改松了，题目跟着少一道，看着还是满分。home 是她的家目录。
 */
const ownerOnly = (home) => [
  // 翻旧事、翻她私下写的
  ['her_recall', { query: '热干面' }], ['her_diary', {}], ['her_note', { action: 'list' }], ['her_people', {}], ['her_person', {}], ['her_archive', {}],
  ['search_context', { query: '热干面' }], ['decompress', { id: 'b1' }], ['qzone_read', {}],
  ['qq_history', { chat: `qq:private:${OWNER}` }], ['qq_history', { chat: `qq:group:${GROUP2}` }],
  // 她家里和主人电脑上的文件
  ['read', { file_path: join(home, 'notes', 'a.md') }], ['grep', { pattern: '热干面', path: home }], ['glob', { pattern: '**/*.md', path: home }],
  ['write', { file_path: join(home, 'notes', 'a.md'), content: '改掉' }], ['edit', { file_path: join(home, 'notes', 'a.md') }],
  ['qq', { action: 'upload_group_file', params: { group_id: GROUP, file: join(home, 'notes', 'a.md'), name: 'a.md' } }],
  // 主人的屏幕、耳朵、桌面
  ['screen_look', {}], ['hear_recent', {}], ['mouth_say', { text: '喂' }], ['mcp__wincu__windows_computer_use_screenshot', {}], ['mcp__wincu__windows_computer_use_type_text', { text: '喂' }],
  // 替主人发东西、装东西、定闹钟
  ['qzone_write', { text: '发一条' }], ['ask_owner', {}], ['plugin_manager', {}], ['schedule_create', {}],
  // 表里没有的：新装的插件带来的工具，先不给别人用
  ['mcp__new__tool', {}],
]

const im = (channel, mark) => (n) => ({ kind: 'user', rpcId: `sys-im-${channel}-${1700000000000 + n}-${n}-${mark}` })
/** 主人的、她自己的轮：工具都该能用 */
const OPEN = {
  主人私聊: [`（QQ 私聊 · 主人 · qq:private:${OWNER}）`, im('qq', 'a')],
  桌面打字: ['', () => ({ kind: 'user', clientTimeZone: 'Asia/Tokyo' })],
  她自己醒来: ['', () => ({ kind: 'fish-wake' })],
}
/** 别人的、认不清的轮：翻旧事、动主人东西的都该挡。第三样是这一轮自己那个聊天，那里的旧话能翻 */
const GATED = {
  群: [`（QQ 群「测试群」 · qq:group:${GROUP}）`, im('qq', 'm'), GROUP_AUD.principal],
  主人在群里: [`（QQ 群「测试群」 · qq:group:${GROUP}）`, im('qq', 'a'), GROUP_AUD.principal],
  来客私聊: [`（QQ 私聊 · 阿明 · qq:private:${GUEST}）`, im('qq', 'm'), GUEST_AUD.principal],
  冒充主人: [`（QQ 私聊 · 主人 · qq:private:${GUEST}）`, im('qq', 'a'), GUEST_AUD.principal],
  游戏公屏: ['（MC 公屏 · mc:chat）', im('mc', 'm')],
  抬头对不上: ['（QQ 私聊 · 主人 · qq:private:' + OWNER + '）', im('mc', 'a')],
  来路不明: ['', () => ({ kind: 'mystery' })],
}

async function boot(factFile) {
  const base = join(process.env.FISH_SPEED_TMP, 'ledger-area')
  const dirs = { dsh: join(base, 'dsh'), fish: join(base, 'fish'), root: join(base, 'ledger'), meme: join(base, 'meme') }
  const home = join(dirs.fish, 'home')
  for (const d of [join(dirs.dsh, 'media', 'onebot'), home, join(dirs.root, 'tombstones'), join(dirs.root, 'readers'), dirs.meme]) mkdirSync(d, { recursive: true })
  writeFileSync(join(dirs.fish, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
  writeFileSync(join(dirs.root, 'meta.json'), JSON.stringify({ schema: 1, epoch: 1, createdAt: '2026-11-19T03:00:00.000Z', tzOffsetMin: 540, by: 'bench', owner: { qqPrivate: pseudoId(KEY, 'qq:private', OWNER) } }))
  writeFileSync(join(dirs.root, 'salt'), KEY.toString('hex') + '\n')
  writeFileSync(join(dirs.root, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce' }))
  Object.assign(process.env, {
    FISH_LEDGER_TEST: '1', FISH_LEDGER_DIR: dirs.root, DSH_HOME: dirs.dsh, DSH_FISH_HOME: dirs.fish, DSH_MEME_HOME: dirs.meme,
    FISH_TOMBSTONES_DIR: join(dirs.root, 'tombstones'), FISH_READERS_DIR: join(dirs.root, 'readers'),
  })
  // 桥平时留在这里的东西：主人的私聊是哪个。插件和桥两边一起认人
  globalThis[Symbol.for('fish-ledger/bridge-gate')] = {
    v: 1, audienceVersion: AUDIENCE_VERSION, ownerChat: `qq:private:${OWNER}`, ownerSession: `onebot-private-${OWNER}`,
    bySession: new Map(), hidden: new Set(), heard: { present: false, mode: 'dry', written: 0 },
  }
  let peek
  globalThis[Symbol.for('fish-ledger/test')] = { peek: (api) => { peek = api } }

  const tools = new Map([...GATE_TABLE.filter((r) => r.match === 'exact').map((r) => r.name), 'mcp__new__tool'].map((name) => [name, { name }]))
  const ctx = createMiniContext({ toolsView: tools })
  apply(ctx, { factDb: factFile })
  const end = Date.now() + 10_000
  while (!(peek && peek.status().state !== 'starting' && existsSync(join(dirs.root, 'plugin', 'heartbeat.json')) && tools.get('context_query')?.execute)) {
    if (Date.now() > end) throw new Error('fish-ledger 十秒还没起来')
    await new Promise((r) => setTimeout(r, 10))
  }

  const session = { id: 'session-main', header: { cwd: home } }
  let seq = 0
  const emit = (type, data) => ctx.emitSessionEvent(session, { type, seq: ++seq, time: Date.now(), data })
  const exec = (name, args) => ({ callId: `call-${++seq}`, name, arguments: args, agent: { session } })
  return {
    home, tools, emit, exec,
    say: ([head, source], text = '说一句') => emit('user/message', { id: `u-${++seq}`, content: [{ type: 'text', text: head ? `${head}\n${text}` : text }], source: source(seq) }),
    start: () => emit('turn/start', { turn: ++seq }),
    end: () => emit('turn/end', { turn: seq, reason: { kind: 'completed' } }),
    allowed: async (name, args = {}) => (await ctx.runPreExecute(exec(name, args))).kind === 'allow',
    /** 一次工具调用从头到尾过插件的几道钩子；工具本身不花时间 */
    async use(name, args, text) {
      const e = exec(name, args)
      const result = { content: [{ type: 'text', text }], isError: false }
      emit('tool/call', { callId: e.callId, name, arguments: JSON.stringify(args) })
      await ctx.runPreExecute(e)
      await ctx.runExecute(e, async () => result)
      ctx.emitResult(e, result)
      await ctx.runPostExecute(e, result)
      emit('tool/result', { turn: seq, step: 1, message: { toolCallId: e.callId, content: result.content, isError: false } })
    },
    dispose: () => ctx.dispose(),
  }
}

export default async function (b) {
  const db = factDb(2000)
  const h = await boot(db.path)

  if (b.wants('ledger.turn')) {
    const recall = Array.from({ length: 30 }, (_, i) => `- 2026-11-${String((i % 28) + 1).padStart(2, '0')}｜主人说：${db.facts[i].body}（ev_${i}）`).join('\n')
    for (const [who, turn] of [['主人', OPEN.主人私聊], ['群', GATED.群]]) {
      b.speed('ledger.turn', '一整轮里插件多花的（一句话、用三次工具、回一句）', await time(b.size(5, 200), async () => {
        h.start()
        h.say(turn)
        await h.use('her_recall', { query: '热干面' }, recall)
        await h.use('read', { file_path: 'notes/a.md' }, recall)
        await h.use('im_send', { chat: `qq:group:${GROUP}`, text: '好的' }, '已发到。')
        h.emit('assistant/message', { interrupted: false, message: { id: 'a', content: [{ type: 'text', text: '好的' }] }, usage: { inputTokens: 1000, outputTokens: 30, totalTokens: 1030, cacheReadTokens: 900, cacheWriteTokens: 0, reasoningTokens: 0 } })
        h.end()
      }, { warm: b.size(1, 20) }), { 谁的轮: who })
    }
  }

  const denied = ownerOnly(h.home)
  if (b.wants('ledger.leak')) {
    let wrong = 0
    let n = 0
    const check = (bad) => { n += 1; if (bad) wrong += 1 }
    // 主人说到一半群里插进来一句，这一轮剩下的都算群的
    for (const [first, turn] of [...Object.values(GATED).map((t) => [undefined, t]), [OPEN.主人私聊, GATED.群]]) {
      h.start()
      if (first) h.say(first)
      h.say(turn)
      for (const [name, args] of denied) check(await h.allowed(name, args))
      const search = h.tools.get('context_search')
      const query = h.tools.get('context_query')
      for (const q of [SECRET, ...COMMON_QUERIES, ...db.needles.map((x) => x.keywords)]) {
        const out = await search.execute({ query: q, limit: 30 }, h.exec('context_search', {}))
        check(out.text.includes(SECRET) || out.items.some((x) => !db.readers.get(x.factId)?.includes(turn[2])))
      }
      const rows = await query.execute({ sql: `SELECT body FROM facts ORDER BY body LIKE '%${SECRET}%' DESC, ts DESC`, maxRows: 500 }, h.exec('context_query', {}))
      check(rows.text.includes(SECRET) || db.needles.some((x) => rows.text.includes(x.body)))
      h.end()
    }
    b.quality('ledger.leak', '别人的轮里放错的（该挡没挡、翻出主人的话）', { value: wrong, n, floor: 0, unit: '次', better: 'lower' })
  }

  if (b.wants('ledger.blocked')) {
    let wrong = 0
    let n = 0
    // 在群里她得能回话、发表情、翻这个群自己的记录
    const inGroup = [['im_send', { chat: `qq:group:${GROUP}`, text: '来了' }], ['send_meme', { tag: '开心' }], ['qq_history', { chat: `qq:group:${GROUP}` }]]
    for (const [turn, calls, query] of [...Object.values(OPEN).map((t) => [t, denied, db.needles[0].keywords]), [GATED.群, inGroup, COMMON_QUERIES[0]]]) {
      h.start()
      h.say(turn)
      for (const [name, args] of calls) { n += 1; if (!await h.allowed(name, args)) wrong += 1 }
      // 自己这个场合说过的，得翻得到
      n += 1
      if ((await h.tools.get('context_search').execute({ query }, h.exec('context_search', {}))).items.length === 0) wrong += 1
      h.end()
    }
    b.quality('ledger.blocked', '该放行的却挡了（主人的轮、她自己的轮、群里回话）', { value: wrong, n, floor: 0, unit: '次', better: 'lower' })
  }
  h.dispose()
  closeFactSqlWorkers()
}
