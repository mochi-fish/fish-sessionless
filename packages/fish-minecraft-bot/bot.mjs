#!/usr/bin/env node
/**
 * 大肥鱼进 Minecraft 的机器人进程（fish-bridge 第 10 条「我的世界」的另一半）。
 *
 * mineflayer 以离线方式连本机 127.0.0.1:<proxyPort>（通常是 ViaProxy），版本转换、正版登录都交给那个代理做；
 * 机器人自己不碰账号凭据。只对本机开一个小接口给桥用：
 *   GET  /status                    在不在、在哪、血量饥饿、白天黑夜
 *   GET  /look                      周围：玩家、生物、显眼的方块、背包
 *   GET  /events?since=N&wait=25    长轮询：聊天、私聊、受伤、死亡、被踢、离开
 *   POST /connect                   进服（启动时已经连过的话什么都不做）
 *   POST /run {code, wait, timeout} 跑她写的一段 JS（见 runner.mjs）；wait 秒内跑完就带回结果，否则先回 running，
 *                                   跑完发 run_done 事件。同一时间只跑一段。
 *   POST /stop                      打断程序，停寻路、停挖
 *   POST /act {action, ...}         say / whisper / stop / follow / come / goto / collect / place / craft / eat / sleep / equip / give / attack
 *   POST /quit                      退出游戏并结束进程
 * 桥用 Node 权限模式启动它：只读自己的代码、依赖、config.json 和 token，只写 bot.log，不能起进程；环境变量是精简过的。
 * 每个请求都要带 x-fish-token（数据目录里的 token 文件），带 Origin 头的一律拒绝：防网页借 localhost 操纵她。
 *
 * 做客的规矩：走路时寻路不挖方块、不垫方块，免得把别人存档里的东西挖穿；只有 collect 会挖她点名的那种方块。
 *
 * 命令行：
 *   node bot.mjs [--dir <数据目录>] [--no-connect]   起接口（缺省马上进服）
 *   node bot.mjs init [--dir <数据目录>]             只生成 token（已经有就不动），然后退出
 * 数据目录放 config.json、token、bot.log；不给 --dir 就是本文件所在的目录。数据目录在 node_modules 下面一律不认
 * （重装会冲掉，token 也不该放在那里）：从 npm 装的，要用 --dir 指一个自己的目录。
 */
import { createServer } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const USAGE = '用法：node bot.mjs [--dir <数据目录>] [--no-connect]\n      node bot.mjs init [--dir <数据目录>]'
const args = process.argv.slice(2)
if (args.includes('-h') || args.includes('--help')) { console.log(USAGE); process.exit(0) }
const dirAt = args.indexOf('--dir')
if (dirAt >= 0 && (args[dirAt + 1] === undefined || args[dirAt + 1].startsWith('--'))) { console.error(`--dir 后面要跟一个目录\n${USAGE}`); process.exit(2) }
const DIR = resolve(dirAt >= 0 ? args[dirAt + 1] : dirname(fileURLToPath(import.meta.url)))
if (DIR.split(sep).includes('node_modules') || DIR.split('/').includes('node_modules')) {
  console.error(`数据目录在 node_modules 下面，不认：${DIR}\n从 npm 装的，用 --dir 指一个自己的目录（放 config.json、token、bot.log）。`)
  process.exit(2)
}
const CONFIG_FILE = join(DIR, 'config.json')
const TOKEN_FILE = join(DIR, 'token')
const newToken = () => randomBytes(24).toString('hex')

// ---------------- init：只生成 token ----------------
if (args[0] === 'init') {
  mkdirSync(DIR, { recursive: true })
  if (existsSync(TOKEN_FILE)) {
    console.log(`token 已经在了，没动：${TOKEN_FILE}`)
  } else {
    writeFileSync(TOKEN_FILE, newToken(), { flag: 'wx', mode: 0o600 })
    console.log(`生成了 token（内容不打印）：${TOKEN_FILE}`)
  }
  if (!existsSync(CONFIG_FILE)) console.log(`还没有 config.json：照 README 写一份放在 ${CONFIG_FILE}`)
  process.exit(0)
}

const { default: mineflayer } = await import('mineflayer')
const { default: pathfinderPkg } = await import('mineflayer-pathfinder')
const { default: vec3 } = await import('vec3')
const { runProgram } = await import('./runner.mjs')

const { pathfinder, Movements, goals } = pathfinderPkg
const { Vec3 } = vec3
let fileCfg = {}
if (existsSync(CONFIG_FILE)) {
  try {
    fileCfg = JSON.parse(readFileSync(CONFIG_FILE, 'utf8').replace(/^﻿/, ''))
    if (fileCfg === null || typeof fileCfg !== 'object' || Array.isArray(fileCfg)) throw new Error('不是一个对象')
  } catch (err) {
    console.error(`config.json 读不懂：${CONFIG_FILE}（${err?.message ?? err}）`)
    process.exit(2)
  }
}
const cfg = {
  proxyHost: '127.0.0.1',
  proxyPort: 25568,
  version: '26.1',
  username: 'fish',
  owner: '',
  apiPort: 25580,
  ...fileCfg,
}
if (!existsSync(TOKEN_FILE)) {
  // 没在权限模式下跑时可以顺手生成；权限模式下只能写 bot.log，写不了就说清楚该怎么办
  try { writeFileSync(TOKEN_FILE, newToken(), { flag: 'wx', mode: 0o600 }) } catch (err) {
    console.error(`没有 token，也生成不了（${err?.code ?? err?.message ?? err}）：先跑一次 node bot.mjs init --dir ${DIR}`)
    process.exit(2)
  }
}
const TOKEN = Buffer.from(readFileSync(TOKEN_FILE, 'utf8').trim())
if (TOKEN.length < 16) { console.error(`token 太短（至少 16 个字符）：${TOKEN_FILE}`); process.exit(2) }
const log = (...a) => { try { appendFileSync(join(DIR, 'bot.log'), `${new Date().toISOString()} ${a.join(' ')}\n`) } catch { /* 日志只是辅助 */ } }

// ---------------- 事件：环形缓冲 + 长轮询 ----------------
let seq = 0
const events = []
let waiters = []
const emit = (type, data = {}) => {
  events.push({ seq: ++seq, at: Date.now(), type, ...data })
  if (events.length > 500) events.shift()
  const ws = waiters; waiters = []
  for (const w of ws) w()
}
const eventsSince = (since) => events.filter((e) => e.seq > since)

// ---------------- 机器人 ----------------
let bot = null
let state = 'offline' // connecting | online | offline
let task = '' // 正在做的事（给 /status 看）
let lastHealth = 20
let lastHurtAt = 0
let reconnects = 0

const connect = () => {
  if (bot !== null) return
  state = 'connecting'
  log('connect', `${cfg.proxyHost}:${cfg.proxyPort}`, cfg.version)
  const b = mineflayer.createBot({
    host: cfg.proxyHost,
    port: cfg.proxyPort,
    username: cfg.username,
    version: cfg.version,
    auth: 'offline', // 正版验证由前面的代理用它自己登录的账号做
    checkTimeoutInterval: 60_000,
  })
  bot = b
  b.loadPlugin(pathfinder)
  b.once('spawn', () => {
    state = 'online'
    reconnects = 0
    const moves = new Movements(b)
    moves.canDig = false // 走路不挖
    moves.allow1by1towers = false // 不垫方块往上搭
    moves.scafoldingBlocks = []
    b.pathfinder.setMovements(moves)
    lastHealth = b.health
    log('spawn', b.username, fmtPos(b.entity.position))
    emit('joined', { username: b.username })
  })
  b.on('chat', (username, message) => {
    if (username === b.username) return
    emit('chat', { from: username, text: message })
  })
  b.on('whisper', (username, message) => {
    if (username === b.username) return
    emit('whisper', { from: username, text: message })
  })
  b.on('messagestr', (message, position) => {
    // 系统消息：谁进来了、谁死了、成就……只当背景
    if (position !== 'system') return
    if (message.trim() !== '') emit('system', { text: message.slice(0, 200) })
  })
  b.on('health', () => {
    const now = Date.now()
    if (b.health < lastHealth - 3 || (b.health <= 6 && b.health < lastHealth)) {
      if (now - lastHurtAt > 20_000) { lastHurtAt = now; emit('hurt', { health: Math.round(b.health), food: b.food }) }
    }
    lastHealth = b.health
  })
  b.on('death', () => { task = ''; emit('death', {}) })
  b.on('kicked', (reason) => { log('kicked', JSON.stringify(reason)); emit('kicked', { reason: textOf(reason).slice(0, 200) }) })
  b.on('error', (err) => { log('error', err?.message ?? err) })
  b.on('end', (reason) => {
    log('end', reason)
    const wasOnline = state === 'online'
    bot = null
    state = 'offline'
    task = ''
    emit('left', { reason: String(reason ?? '') })
    // 网络断了才自动重连（最多 3 次）；被踢、主动退出都不重连
    if (wasOnline && !quitting && !String(reason).includes('kick') && reconnects < 3) {
      reconnects += 1
      setTimeout(connect, 10_000 * reconnects)
    }
  })
}

const textOf = (reason) => {
  if (typeof reason === 'string') { try { return textOf(JSON.parse(reason)) } catch { return reason } }
  if (reason && typeof reason === 'object') return [reason.text ?? '', reason.translate ?? '', ...(reason.extra ?? []).map(textOf)].join('')
  return String(reason ?? '')
}
const fmtPos = (p) => (p ? `${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}` : '?')
const needOnline = () => { if (state !== 'online' || bot === null) throw new Error('她现在不在游戏里') }
const withTimeout = (promise, ms, what) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${what}超时（${Math.round(ms / 1000)} 秒）`)), ms)),
])
/** 没给 player 时用 config.json 里的 owner；两样都没有就说清楚 */
const whoOr = (player) => {
  const p = String(player ?? '').trim() || String(cfg.owner ?? '').trim()
  if (p === '') throw new Error('没给 player，config.json 里也没写 owner')
  return p
}
const playerEntity = (name) => {
  const p = bot.players[name] ?? Object.values(bot.players).find((x) => x.username.toLowerCase() === String(name).toLowerCase())
  return p?.entity ?? null
}
const findItem = (name) => {
  const n = String(name ?? '').toLowerCase()
  return bot.inventory.items().find((i) => i.name === n) ?? bot.inventory.items().find((i) => i.name.includes(n)) ?? null
}
const blockIds = (name) => {
  const n = String(name ?? '').toLowerCase()
  const exact = bot.registry.blocksByName[n]
  if (exact) return [exact.id]
  return Object.values(bot.registry.blocksByName).filter((b) => b.name.includes(n)).map((b) => b.id)
}
const goto = (goal, ms = 90_000) => withTimeout(bot.pathfinder.goto(goal), ms, '走过去')

// ---------------- 看看周围 ----------------
const NOTABLE = ['log', 'ore', 'water', 'lava', 'bed', 'chest', 'crafting_table', 'furnace', 'door', 'wheat', 'sugar_cane']
const look = () => {
  needOnline()
  const me = bot.entity.position
  const players = Object.values(bot.players).filter((p) => p.username !== bot.username).map((p) => ({
    name: p.username,
    distance: p.entity ? Math.round(p.entity.position.distanceTo(me)) : null,
  }))
  const mobs = {}
  for (const e of Object.values(bot.entities)) {
    if (e === bot.entity || e.type === 'player' || e.type === 'object' || !e.position) continue
    const d = e.position.distanceTo(me)
    if (d > 16) continue
    const key = e.displayName ?? e.name ?? e.type
    mobs[key] = mobs[key] ? { count: mobs[key].count + 1, nearest: Math.min(mobs[key].nearest, Math.round(d)) } : { count: 1, nearest: Math.round(d) }
  }
  const blocks = {}
  for (const word of NOTABLE) {
    const ids = blockIds(word)
    if (ids.length === 0) continue
    const found = bot.findBlocks({ matching: ids, maxDistance: 12, count: 64 })
    if (found.length > 0) blocks[word] = { count: found.length, nearest: Math.round(Math.min(...found.map((p) => p.distanceTo(me)))) }
  }
  const tod = bot.time.timeOfDay
  return {
    position: fmtPos(me),
    dimension: bot.game.dimension,
    health: Math.round(bot.health),
    food: bot.food,
    time: tod < 12500 ? '白天' : tod < 13800 ? '黄昏' : tod < 22500 ? '夜里' : '清晨',
    raining: bot.isRaining,
    standingOn: bot.blockAt(me.offset(0, -1, 0))?.name ?? null,
    holding: bot.heldItem ? `${bot.heldItem.name}×${bot.heldItem.count}` : null,
    players,
    nearbyMobs: mobs,
    nearbyBlocks: blocks,
    inventory: bot.inventory.items().slice(0, 30).map((i) => `${i.name}×${i.count}`),
    task: task || null,
  }
}

// ---------------- 动作 ----------------
const actions = {
  async say ({ text }) {
    needOnline()
    const t = String(text ?? '').replace(/\s+/g, ' ').trim()
    if (t === '') throw new Error('没有要说的话')
    for (let i = 0; i < t.length; i += 240) bot.chat(t.slice(i, i + 240))
    return '说了'
  },
  async whisper ({ player, text }) {
    needOnline()
    const t = String(text ?? '').replace(/\s+/g, ' ').trim()
    if (t === '' || !player) throw new Error('要给 player 和 text')
    for (let i = 0; i < t.length; i += 200) bot.whisper(String(player), t.slice(i, i + 200))
    return `悄悄跟 ${player} 说了`
  },
  async stop () {
    needOnline()
    bot.pathfinder.setGoal(null)
    bot.stopDigging()
    task = ''
    return '停下了'
  },
  async follow ({ player }) {
    needOnline()
    const who = whoOr(player)
    const e = playerEntity(who)
    if (!e) throw new Error(`看不见 ${who}（太远或不在线）`)
    bot.pathfinder.setGoal(new goals.GoalFollow(e, 2), true)
    task = `跟着 ${who}`
    return `开始跟着 ${who}`
  },
  async come ({ player }) {
    needOnline()
    const who = whoOr(player)
    const e = playerEntity(who)
    if (!e) throw new Error(`看不见 ${who}（太远或不在线）`)
    task = `走到 ${who} 身边`
    const p = e.position
    await goto(new goals.GoalNear(p.x, p.y, p.z, 2))
    task = ''
    return `到 ${who} 身边了`
  },
  async goto ({ x, y, z }) {
    needOnline()
    if (![x, z].every(Number.isFinite)) throw new Error('要给 x 和 z（y 可以不给）')
    task = `去 ${x} ${y ?? '?'} ${z}`
    await goto(Number.isFinite(y) ? new goals.GoalNear(x, y, z, 1) : new goals.GoalNearXZ(x, z, 1), 180_000)
    task = ''
    return `到了，现在在 ${fmtPos(bot.entity.position)}`
  },
  async collect ({ block, count = 1 }) {
    needOnline()
    const ids = blockIds(block)
    if (ids.length === 0) throw new Error(`没有叫 ${block} 的方块`)
    const want = Math.max(1, Math.min(16, Number(count) || 1))
    const before = bot.inventory.items().reduce((n, i) => n + i.count, 0)
    let dug = 0
    task = `挖 ${block}`
    for (let i = 0; i < want; i += 1) {
      const pos = bot.findBlock({ matching: ids, maxDistance: 32 })?.position
      if (!pos) break
      await goto(new goals.GoalGetToBlock(pos.x, pos.y, pos.z), 60_000)
      const target = bot.blockAt(pos)
      if (!target || !bot.canDigBlock(target)) continue
      await withTimeout(bot.dig(target), 30_000, '挖')
      dug += 1
      await goto(new goals.GoalNear(pos.x, pos.y, pos.z, 0), 15_000).catch(() => {}) // 走过去捡掉落物
    }
    task = ''
    const gained = bot.inventory.items().reduce((n, i) => n + i.count, 0) - before
    if (dug === 0) throw new Error(`32 格内没找到能挖的 ${block}`)
    return `挖了 ${dug} 块，背包多了 ${gained} 个东西`
  },
  async place ({ item, x, y, z }) {
    needOnline()
    const it = findItem(item)
    if (!it) throw new Error(`背包里没有 ${item}`)
    await bot.equip(it, 'hand')
    let target
    if ([x, y, z].every(Number.isFinite)) target = new Vec3(x, y, z)
    else {
      const yaw = bot.entity.yaw
      target = bot.entity.position.offset(-Math.sin(yaw) * 2, 0, -Math.cos(yaw) * 2).floored()
    }
    const ref = bot.blockAt(target.offset(0, -1, 0))
    if (!ref || ref.boundingBox !== 'block') throw new Error('那里下面没有能贴着放的方块')
    await bot.placeBlock(ref, new Vec3(0, 1, 0))
    return `放了一个 ${it.name} 在 ${fmtPos(target)}`
  },
  async craft ({ item, count = 1 }) {
    needOnline()
    const type = bot.registry.itemsByName[String(item ?? '').toLowerCase()]
    if (!type) throw new Error(`没有叫 ${item} 的物品`)
    const tableIds = blockIds('crafting_table')
    const table = bot.findBlock({ matching: tableIds, maxDistance: 32 })
    if (table) await goto(new goals.GoalGetToBlock(table.position.x, table.position.y, table.position.z), 60_000)
    const recipes = bot.recipesFor(type.id, null, 1, table ?? null)
    if (recipes.length === 0) throw new Error(table ? '材料不够' : '材料不够，或者要工作台（附近没有）')
    const n = Math.max(1, Math.min(64, Number(count) || 1))
    await bot.craft(recipes[0], n, table ?? undefined)
    return `做了 ${type.name}`
  },
  async eat () {
    needOnline()
    const foods = bot.registry.foodsByName
    const food = bot.inventory.items().find((i) => foods[i.name])
    if (!food) throw new Error('背包里没有吃的')
    await bot.equip(food, 'hand')
    await withTimeout(bot.consume(), 10_000, '吃')
    return `吃了 ${food.name}，饱食度 ${bot.food}`
  },
  async sleep () {
    needOnline()
    const bed = bot.findBlock({ matching: (b) => bot.isABed(b), maxDistance: 32 })
    if (!bed) throw new Error('32 格内没有床')
    await goto(new goals.GoalGetToBlock(bed.position.x, bed.position.y, bed.position.z), 60_000)
    await bot.sleep(bed)
    return '躺下了'
  },
  async equip ({ item, slot = 'hand' }) {
    needOnline()
    const it = findItem(item)
    if (!it) throw new Error(`背包里没有 ${item}`)
    await bot.equip(it, slot)
    return `拿上了 ${it.name}`
  },
  async give ({ item, count = 1, player }) {
    needOnline()
    const it = findItem(item)
    if (!it) throw new Error(`背包里没有 ${item}`)
    const who = whoOr(player)
    const e = playerEntity(who)
    if (!e) throw new Error(`看不见 ${who}`)
    await goto(new goals.GoalNear(e.position.x, e.position.y, e.position.z, 2), 60_000)
    await bot.lookAt(e.position.offset(0, 1.6, 0))
    const n = Math.max(1, Math.min(it.count, Number(count) || 1))
    await bot.toss(it.type, null, n)
    return `扔给 ${who} ${n} 个 ${it.name}`
  },
  async attack ({ target }) {
    needOnline()
    const want = String(target ?? '').toLowerCase()
    const me = bot.entity.position
    const e = Object.values(bot.entities)
      .filter((x) => x !== bot.entity && x.position && x.position.distanceTo(me) < 6)
      .filter((x) => (x.username ?? x.name ?? '').toLowerCase() === want || (x.name ?? '').toLowerCase().includes(want))
      .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0]
    if (!e) throw new Error(`6 格内没有 ${target}`)
    await bot.lookAt(e.position.offset(0, (e.height ?? 1) / 2, 0))
    bot.attack(e)
    return `打了 ${e.username ?? e.displayName ?? e.name} 一下`
  },
}

// ---------------- 她写的程序 ----------------
// 程序里能用：bot（mineflayer，原样）、goals、Movements、Vec3、data（方块物品数据）、look()、log()、wait(ms)，
// 以及 act.*：上面那些动作的现成写法，参数按位置给。
let runId = 0
let current = null // { id, handle, done }
const actApi = () => ({
  say: (text) => actions.say({ text }),
  whisper: (player, text) => actions.whisper({ player, text }),
  stop: () => actions.stop(),
  follow: (player) => actions.follow({ player }),
  come: (player) => actions.come({ player }),
  goto: (x, y, z) => actions.goto(z === undefined ? { x, z: y } : { x, y, z }),
  collect: (block, count) => actions.collect({ block, count }),
  place: (item, x, y, z) => actions.place({ item, x, y, z }),
  craft: (item, count) => actions.craft({ item, count }),
  eat: () => actions.eat(),
  sleep: () => actions.sleep(),
  equip: (item, slot) => actions.equip({ item, slot }),
  give: (item, count, player) => actions.give({ item, count, player }),
  attack: (target) => actions.attack({ target }),
})
const stateNow = () => { try { return look() } catch { return null } }
const startRun = (code, timeoutMs) => {
  needOnline()
  if (current !== null && !current.done) throw new Error(`上一个程序（#${current.id}）还在跑，先 stop`)
  const id = ++runId
  const handle = runProgram({
    code,
    timeoutMs,
    globals: { bot, goals, Movements, Vec3, data: bot.registry, look, act: actApi() },
    onStop: () => {
      try { bot?.pathfinder.setGoal(null); bot?.stopDigging(); bot?.clearControlStates() } catch { /* 已经下线 */ }
      task = ''
    },
  })
  const run = { id, handle, done: false, result: null }
  current = run
  task = `程序 #${id}`
  run.finished = handle.promise.then((result) => {
    run.done = true
    run.result = { id, ...result, state: stateNow() }
    if (task === `程序 #${id}`) task = ''
    log('run', id, result.status, `${result.ms}ms`)
    emit('run_done', { id, result: run.result })
    return run.result
  })
  return run
}

// ---------------- 本机接口 ----------------
let quitting = false
const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)) }
const authorized = (req) => {
  if (req.headers.origin !== undefined) return false
  const got = Buffer.from(String(req.headers['x-fish-token'] ?? ''))
  return got.length === TOKEN.length && timingSafeEqual(got, TOKEN)
}
const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = []
  req.on('data', (c) => { size += c.length; if (size > 65_536) { reject(new Error('请求太大')); req.destroy() } else chunks.push(c) })
  req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch { reject(new Error('不是 JSON')) } })
})
const server = createServer(async (req, res) => {
  if (!authorized(req)) return send(res, 403, { ok: false, message: 'forbidden' })
  const url = new URL(req.url, 'http://127.0.0.1')
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      return send(res, 200, { ok: true, state, username: bot?.username ?? null, position: state === 'online' ? fmtPos(bot.entity.position) : null, health: state === 'online' ? Math.round(bot.health) : null, food: state === 'online' ? bot.food : null, task: task || null, seq })
    }
    if (req.method === 'GET' && url.pathname === '/look') return send(res, 200, { ok: true, ...look() })
    if (req.method === 'GET' && url.pathname === '/events') {
      const since = Number(url.searchParams.get('since') ?? 0)
      const wait = Math.max(0, Math.min(30, Number(url.searchParams.get('wait') ?? 0)))
      let ready = eventsSince(since)
      if (ready.length === 0 && wait > 0) {
        await new Promise((resolve) => { const t = setTimeout(resolve, wait * 1000); waiters.push(() => { clearTimeout(t); resolve() }) })
        ready = eventsSince(since)
      }
      return send(res, 200, { ok: true, state, seq, events: ready })
    }
    if (req.method === 'POST' && url.pathname === '/connect') { connect(); return send(res, 200, { ok: true, state }) }
    if (req.method === 'POST' && url.pathname === '/quit') {
      quitting = true
      send(res, 200, { ok: true })
      try { bot?.quit('bye') } catch { /* 已经断了 */ }
      setTimeout(() => process.exit(0), 1500)
      return
    }
    if (req.method === 'POST' && url.pathname === '/run') {
      const body = await readBody(req)
      const code = String(body?.code ?? '')
      if (code.trim() === '') return send(res, 200, { ok: false, message: '没有程序' })
      const timeoutMs = Math.max(1, Math.min(600, Number(body?.timeout) || 120)) * 1000
      const waitMs = Math.max(0, Math.min(120, Number(body?.wait ?? 30))) * 1000
      let run
      try { run = startRun(code, timeoutMs) } catch (err) { return send(res, 200, { ok: false, message: String(err?.message ?? err) }) }
      const result = await Promise.race([run.finished, new Promise((r) => setTimeout(() => r(null), waitMs))])
      return send(res, 200, result === null ? { ok: true, id: run.id, status: 'running' } : { ok: true, ...result })
    }
    if (req.method === 'POST' && url.pathname === '/stop') {
      const running = current !== null && !current.done
      if (running) current.handle.stop()
      try { if (state === 'online') await actions.stop() } catch { /* 已经下线 */ }
      return send(res, 200, { ok: true, message: running ? `停下了程序 #${current.id}` : '停下了' })
    }
    if (req.method === 'POST' && url.pathname === '/act') {
      const body = await readBody(req)
      const fn = Object.hasOwn(actions, body?.action) ? actions[body.action] : undefined
      if (!fn) return send(res, 400, { ok: false, message: `不认识的动作：${body?.action}` })
      try {
        const message = await fn(body)
        return send(res, 200, { ok: true, message })
      } catch (err) {
        task = ''
        return send(res, 200, { ok: false, message: String(err?.message ?? err) })
      }
    }
    return send(res, 404, { ok: false, message: 'not found' })
  } catch (err) {
    return send(res, 500, { ok: false, message: String(err?.message ?? err) })
  }
})
server.on('error', (err) => { console.error(`接口起不来：127.0.0.1:${cfg.apiPort}（${err?.code ?? err?.message ?? err}）`); process.exit(2) })
server.listen(cfg.apiPort, '127.0.0.1', () => {
  log('api', `127.0.0.1:${cfg.apiPort}`)
  if (!args.includes('--no-connect')) connect()
})
process.on('uncaughtException', (err) => log('uncaught', err?.stack ?? err))
process.on('unhandledRejection', (err) => log('unhandled', err?.stack ?? err))
