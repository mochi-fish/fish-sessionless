import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createRimworld, parseReply } from '../rimworld.mjs'
import { createShow } from '../show.mjs'
import { blocker } from '../text.mjs'
import { mockClaudeBridge } from './mock-claudebridge.mjs'

const until = async (ok, what) => {
  for (let i = 0; i < 400; i++) { if (await ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
/** 假的游戏会话：记下递过去的话，由测试扮演模型。 */
function brain() {
  const b = { said: [], opened: 0 }
  b.open = async (_ctx, o) => {
    b.opened++
    Object.assign(b, { on: o.on, tools: Object.fromEntries(o.tools.map(x => [x.name, x])) })
    return { id: 'g' + b.opened, async say(n, text) { b.turn = n; b.said.push(text) }, async cancel() {}, async close() {} }
  }
  b.end = (text = '无', reason = 'completed') => { b.on.step(b.turn); b.on.text(b.turn, text); b.on.end(b.turn, reason) }
  b.use = (name, args) => b.tools[name].run(args)
  return b
}
async function playing(t, { where, ...options } = {}) {
  const mod = await mockClaudeBridge({ where })
  const b = brain()
  const notes = []
  const facts = []
  const game = createRimworld({}, { url: mod.url, dir: '/x', startMs: 0, pollMs: 5, restMs: 5, open: b.open, blocked: blocker(['坏词']), on: { note: (text, talk) => notes.push({ text, talk }), fact: f => facts.push(f), leak() {} }, ...options })
  const timer = setInterval(game.tick, 5)
  t.after(async () => { clearInterval(timer); await game.stop(); mod.close() })
  await game.start()
  return { mod, b, notes, facts, game }
}

test('回话后面跟着的提醒和前面的 JSON 分开', () => {
  assert.deepEqual(parseReply('{"a":1}\nNEW WARNINGS: 没床'), { data: { a: 1 }, tail: 'NEW WARNINGS: 没床' })
  assert.deepEqual(parseReply('Saving'), { tail: '' })
})

test('玩一会儿：进殖民地、下命令、时间走完叫醒、出事马上讲', async t => {
  const { mod, b, notes, facts, game } = await playing(t, { ban: ['BadMachine'] })
  await until(() => b.said.length === 1, '第一轮')
  assert.match(b.said[0], /进了殖民地「鱼塘」/)
  assert.equal(game.state().world, '鱼塘')
  assert.match(await b.use('designate', { order: 'chop' }), /"did":"designate"/)
  assert.match(await b.use('draft', { pawn: '谁' }), /^没做成：No colonist/)
  assert.match(await b.use('place_blueprint', { def: 'badmachine', x: 1, z: 1 }), /直播里不用 BadMachine/)
  assert.match(await b.use('use_tool', { name: 'trade_open', args: { what: 'BadMachine' } }), /直播里不用/)
  assert.equal(mod.count('place_blueprint') + mod.count('trade_open'), 0)
  assert.match(await b.use('pass_time', { hours: 99 }), /时间在走了/)
  assert.deepEqual(mod.calls.findLast(c => c.name === 'play_start').args, { hours: 24, speed: 'superfast', stop_on_events: true })
  assert.match(await b.use('pass_time', { hours: 1 }), /已经在走了/)
  b.end('去砍树啦')
  assert.deepEqual(notes.at(-1), { text: '去砍树啦', talk: true })
  await delay(50)
  assert.equal(b.said.length, 1) // 时间还在走，不催
  assert.equal(mod.count('play_start'), 1)

  mod.warn = '有人没有床'
  mod.halt()
  await until(() => b.said.length === 2, '走完叫醒')
  assert.match(b.said[1], /时间走了 2 小时，走完了/)
  assert.match(b.said[1], /有人没有床/)
  assert.equal(mod.count('set_time'), 0)

  await b.use('pass_time', { hours: 5 })
  b.end()
  mod.event('袭击：海盗', { important: true, kind: 'ThreatBig' })
  mod.event('小鱼死了', { important: true, kind: 'Death' })
  mod.halt('stopped: important event')
  await until(() => b.said.length === 3, '出事叫醒')
  assert.match(b.said[2], /要紧：袭击：海盗/)
  assert.equal(b.said[2].match(/袭击：海盗/g).length, 1)
  assert.deepEqual(notes.filter(n => n.text === '袭击：海盗'), [{ text: '袭击：海盗', talk: true }])
  assert.deepEqual(facts, [{ type: 'death', text: '小鱼死了' }])
})

test('忘了让时间走就替她走；出过事只走一点点', async t => {
  const { mod, b } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  b.end('盖房子')
  await until(() => mod.count('play_start') === 1, '替她走')
  assert.equal(mod.run.hours, 1)
  mod.event('着火', { important: true, kind: 'Fire' })
  mod.halt('stopped: important event')
  await until(() => b.said.length === 2, '叫醒')
  b.end()
  await until(() => mod.count('play_start') === 2, '再走')
  assert.equal(mod.run.hours, 0.3)
})

test('存档占住时钟、主线程忙，都不算停；弹窗挡住就停下来告诉她', async t => {
  const { mod, b } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('pass_time', { hours: 6 })
  b.end()
  mod.run.state = 'stopped: paused_by_user_or_game (speed is Superfast but the clock is held; a long event is running)'
  await delay(50)
  mod.busy = true
  await delay(50)
  mod.busy = false
  mod.run.state = 'running'
  await delay(50)
  assert.equal(b.said.length, 1)
  mod.dialogs = [{ index: 1, type: 'Dialog_NamePlayerFaction', title: '起个名字' }]
  mod.halt('stopped: blocked_by_dialog (see get_open_dialogs)')
  await until(() => b.said.length === 2, '弹窗叫醒')
  assert.match(b.said[1], /弹窗挡住了[\s\S]*起个名字/)
  assert.equal(mod.calls.findLast(c => c.name === 'set_time').args.speed, 'paused')
})

test('只看得到、读得到自己的存档；作弊和退游戏的工具找不到也调不了', async t => {
  const { mod, b } = await playing(t, { where: 'menu' })
  mod.saves = ['主人的殖民地', '大肥鱼-鱼塘']
  await until(() => b.said.length === 1, '主菜单也叫她')
  assert.match(b.said[0], /主菜单/)
  assert.match(await b.use('pass_time', { hours: 1 }), /还没进殖民地/)
  const listed = await b.use('list_saves')
  assert.match(listed, /大肥鱼-鱼塘/)
  assert.doesNotMatch(listed, /主人的/)
  assert.match(await b.use('load_game', { name: '主人的殖民地' }), /只能读你自己的/)
  for (const name of ['大肥鱼/../主人的殖民地', '大肥鱼\\..\\主人的殖民地', '大肥鱼..']) assert.match(await b.use('load_game', { name }), /只能读你自己的/)
  assert.equal(mod.count('load_game'), 0)
  for (const name of ['quit_game', 'spawn_thing', 'macro_run', 'manage_save', 'save_game', 'play_for']) {
    assert.match(await b.use('use_tool', { name }), /没有这个工具/)
    assert.equal(mod.count(name), 0)
  }
  assert.equal(await b.use('find_tools', {}), 'get_game_state、trade_open、list_windows')
  assert.match(await b.use('find_tools', { query: 'trade' }), /"name":"trade_open"/)
  assert.match(await b.use('use_tool', { name: 'trade_open', args: {} }), /trade_open/)

  await b.use('load_game', { name: '大肥鱼-鱼塘' })
  b.end()
  await until(() => b.said.length === 2, '读完档')
  assert.match(b.said[1], /进了殖民地/)
  assert.match(await b.use('load_game', { name: '大肥鱼-鱼塘' }), /只能在主菜单/)
  assert.match(await b.use('go_to_main_menu'), /先用 save_game/)
  await b.use('save_game', { name: '../鱼塘' })
  assert.equal(mod.saves.at(-1), '大肥鱼-鱼塘')
  assert.match(await b.use('go_to_main_menu'), /Going/)
  b.end()

  // 换到另一个殖民地，上一个存过不算
  await until(() => b.said.length === 3, '回到主菜单')
  await b.use('load_game', { name: '大肥鱼-鱼塘' })
  b.end()
  await until(() => b.said.length === 4, '进了另一个')
  assert.match(await b.use('go_to_main_menu'), /先用 save_game/)
  assert.equal(mod.count('go_to_main_menu'), 1)
})

test('叫时间走还没回话：再叫不重复发；这时收播重开，旧的不影响新的一场', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  let go
  mod.slow = { play_start: new Promise(r => { go = r }) }
  const first = b.use('pass_time', { hours: 2 })
  await until(() => mod.count('play_start') === 1, '发出去了')
  assert.match(await b.use('pass_time', { hours: 2 }), /已经在走了/)
  assert.equal(mod.count('play_start'), 1)
  go()
  assert.match(await first, /时间在走了/)
  b.end()
  mod.halt()
  await until(() => b.said.length === 2, '走完')

  mod.slow = { play_start: new Promise(r => { go = r }) }
  b.end() // 忘了让时间走，插件替她走
  await until(() => mod.count('play_start') === 2, '替她走')
  await game.stop()
  await game.start()
  await until(() => b.said.length === 3, '新的一场')
  go()
  await delay(50)
  assert.equal(game.state().goals, 0)
  assert.equal(game.state().error, undefined)
  mod.slow = undefined
  assert.match(await b.use('pass_time', { hours: 1 }), /时间在走了/)
  assert.equal(game.state().goals, 1)
})

test('镜头跟着命令和要紧的事走；挡画面的窗口自己关掉，别的窗口不动', async t => {
  const { mod, b } = await playing(t)
  const camera = () => mod.calls.filter(c => c.name === 'focus_camera').map(c => c.args)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('place_blueprint', { x: 10, z: 20, x2: 14, z2: 20 })
  await b.use('get_map_region', { x: 1, z: 1 })
  assert.deepEqual(camera(), [{ x: 12, z: 20, zoom: 18 }])
  mod.windows = ['Verse.EditWindow_Log', 'Verse.Dialog_MessageBox', 'ClaudeBridge.Window_AiLog']
  await delay(30)
  assert.equal(mod.windows.length, 3) // 她正在动手，编号别变
  await b.use('pass_time', { hours: 2 })
  b.end()
  await until(() => mod.windows.length === 1, '时间在走时就关掉')
  mod.event('袭击', { important: true, kind: 'ThreatBig' })
  mod.halt('stopped: important event')
  await until(() => b.said.length === 2, '出事叫醒')
  assert.deepEqual(mod.windows, ['Verse.Dialog_MessageBox'])
  assert.deepEqual(camera().at(-1), { x: 12, z: 34, zoom: 26 })
})

test('想到一半闭嘴，恢复后她手上的事再说一遍', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('pass_time', { hours: 2 })
  b.end()
  mod.event('访客倒地流血', { important: true })
  mod.halt('stopped: important event')
  await until(() => b.said.length === 2, '出事叫醒')
  await game.hold()
  await game.resume()
  await until(() => b.said.length === 3, '接着玩')
  assert.match(b.said[2], /访客倒地流血[\s\S]*接着玩/)
})

test('想的时候那一段走完了、她又让时间走：不为「走完了」再叫一次', async t => {
  const { mod, b } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('pass_time', { hours: 2 })
  mod.halt()
  await until(async () => /时间在走了/.test(await b.use('pass_time', { hours: 3 })), '又走了')
  b.end()
  await delay(50)
  assert.equal(b.said.length, 1)
  mod.halt()
  await until(() => b.said.length === 2, '走完叫醒')
  assert.equal(b.said[1].match(/走完了/g).length, 2)
  assert.doesNotMatch(b.said[1], /时间又接着走了/)
})

test('闭嘴时游戏暂停，恢复后接着；收播停下来再存一份', async t => {
  const { mod, b, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  await b.use('pass_time', { hours: 6 })
  await game.hold()
  assert.equal(mod.paused, true)
  assert.match(await b.use('designate', {}), /先别动/)
  await game.resume()
  await until(() => b.said.length === 2, '接着玩')
  assert.match(b.said[1], /接着玩/)
  assert.match(await game.type('大家好'), /没有公屏/)
  await b.use('pass_time', { hours: 6 })
  await game.stop()
  assert.equal(mod.paused, true)
  assert.deepEqual(mod.saves, ['大肥鱼-下播时'])
  assert.equal(game.state().phase, 'off')
})

test('连不上、版本太旧，说清楚；玩到一半游戏没了会讲', async t => {
  const on = { note() {}, leak() {} }
  await assert.rejects(createRimworld({}, { url: 'http://127.0.0.1:1/mcp', on }).start(), /连不上 RimWorld/)
  const old = await mockClaudeBridge()
  t.after(old.close)
  old.names = ['draft']
  await assert.rejects(createRimworld({}, { url: old.url, on }).start(), /少了工具/)
  const { mod, b, notes, game } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  mod.close()
  await until(() => notes.some(n => n.text === '游戏断了。'), '断了')
  assert.match(game.state().error, /连不上/)
})

test('整场：选 RimWorld 开玩，她派的活到得了，换不了正在玩的游戏', async t => {
  const mod = await mockClaudeBridge()
  const b = brain()
  const heard = []
  const dir = mkdtempSync(join(tmpdir(), 'fish-rim-'))
  const show = createShow({}, { rimworld: { url: mod.url, startMs: 60_000, pollMs: 5, restMs: 5 }, pace: { quietMs: 0, maxWaitMs: 0 }, minSentence: 2 }, dir, {
    async open(_ctx, o) {
      return {
        id: 's', async cancel() {}, async close() {},
        async say(turn, text) {
          heard.push(text)
          o.on.text(turn, text.includes('RimWorld 开了') ? '开玩咯开玩咯。[游戏：先盖间屋子]' : '好呀好呀。')
          o.on.end(turn, 'completed')
        },
      }
    },
    openGame: b.open,
  })
  t.after(async () => { await show.close(); mod.close(); rmSync(dir, { recursive: true, force: true }) })
  show.join((type, d) => { if (type === 'line') setTimeout(() => show.ended(d.id), 5) }, false)
  await show.start({ handoff: '玩游戏', confirm: true })
  await assert.rejects(show.play(true, 'constructor'), /没有这个游戏/)
  await show.play(true, 'rimworld')
  assert.deepEqual([show.state().game.kind, show.state().game.name], ['rimworld', 'RimWorld'])
  await assert.rejects(show.play(true, 'minecraft'), /已经在玩/)
  await until(() => b.said.length, '游戏那面开始想')
  assert.match(b.said[0], /"先盖间屋子"/)
  b.end('在盖屋子')
  await until(() => heard.some(x => x.includes('- 在盖屋子')), '讲给观众')
  await show.play(false)
  await until(() => heard.some(x => x.includes('RimWorld 关了')), '说一声')
})

test('回话断了：命令说不知道做没做；时间在走就接着盯，查不到就停住', async t => {
  const { mod, b } = await playing(t)
  await until(() => b.said.length === 1, '第一轮')
  mod.cut.add('designate')
  await assert.rejects(b.use('designate', { order: 'chop' }), err => err.unsure === true)
  assert.equal(b.tools.designate.reads({}), false)
  assert.equal(b.tools.get_health.reads({}), true)
  assert.equal(b.tools.use_tool.reads({ name: 'trade_open' }), false)

  // 时间已经走起来了，只是没听到回话
  mod.cut = new Set(['play_start'])
  assert.match(await b.use('pass_time', { hours: 2 }), /时间在走了/)
  b.end()
  mod.halt()
  await until(() => b.said.length === 2, '照样盯着，走完叫醒')
  assert.match(b.said[1], /走完了/)

  // 走没走也问不到：先停住，再告诉她
  mod.cut = new Set(['play_start', 'play_status'])
  assert.match(await b.use('pass_time', { hours: 2 }), /^没做成：.*时间先停着/)
  assert.equal(mod.paused, true)
})
