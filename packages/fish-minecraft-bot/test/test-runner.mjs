// runner.mjs 的测试：不带参数跑（node test/test-runner.mjs，或 node --test）。不起机器人、不连网。
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { errorInfo, plain, runProgram } from '../runner.mjs'

const fakeBot = () => {
  const b = new EventEmitter()
  b.username = 'fish'
  b.health = 20
  return b
}

test('plain：Vec3 写成「x y z」、Map/Set 展开、循环剪掉、函数和 bigint 变字', () => {
  const loop = { a: 1 }
  loop.self = loop
  const v = plain({ pos: { x: 1.26, y: 64, z: -2.04 }, m: new Map([['k', 1]]), s: new Set([1, 2]), loop, f: function named () {}, big: 10n, e: new Error('坏了') })
  assert.equal(v.pos, '1.3 64 -2')
  assert.deepEqual(v.m, { k: 1 })
  assert.deepEqual(v.s, [1, 2])
  assert.equal(v.loop.self, '[循环]')
  assert.equal(v.f, '[函数 named]')
  assert.equal(v.big, '10')
  assert.equal(v.e, 'Error: 坏了')
  let deep = { v: 0 }
  for (let i = 0; i < 10; i++) deep = { d: deep }
  assert.match(JSON.stringify(plain(deep)), /\[太深\]/)
})

test('errorInfo：指到她写的第几行', () => {
  const err = new Error('x')
  err.stack = 'Error: x\n    at program.js:3:7'
  assert.deepEqual(errorInfo(err), { message: 'x', line: 3 })
  assert.deepEqual(errorInfo('纯文字'), { message: '纯文字' })
})

test('跑完带回返回值和日志', async () => {
  const bot = fakeBot()
  const h = runProgram({ code: 'log("开始", { a: 1 })\nreturn bot.username + "!"', globals: { bot } })
  const r = await h.promise
  assert.equal(r.status, 'done')
  assert.equal(r.value, 'fish!')
  assert.deepEqual(r.logs, ['开始 {"a":1}'])
  assert.ok(r.ms >= 0)
})

test('出错报她的行号；语法错也是', async () => {
  const r = await runProgram({ code: 'const a = 1\n\nnull.boom()', globals: {} }).promise
  assert.equal(r.status, 'error')
  assert.equal(r.error.line, 3)
  const s = await runProgram({ code: 'const = ;', globals: {} }).promise
  assert.equal(s.status, 'error')
  assert.ok(typeof s.error.message === 'string' && s.error.message.length > 0)
})

test('不给 require / process / setTimeout，eval 和 new Function 拒', async () => {
  for (const code of ['return typeof require', 'return typeof process', 'return typeof setTimeout']) {
    const r = await runProgram({ code, globals: {} }).promise
    assert.equal(r.value, 'undefined', code)
  }
  const e = await runProgram({ code: 'return eval("1+1")', globals: {} }).promise
  assert.equal(e.status, 'error')
  const f = await runProgram({ code: 'return new Function("return 1")()', globals: {} }).promise
  assert.equal(f.status, 'error')
})

test('超时停得下来，onStop 被叫一次，之后再碰 bot 就抛', async () => {
  const bot = fakeBot()
  let stops = 0
  const box = {}
  const h = runProgram({ code: 'box.bot = bot\nwhile (true) { await wait(20) }', globals: { bot, box }, timeoutMs: 120, onStop: () => { stops++ } })
  const r = await h.promise
  assert.equal(r.status, 'timeout')
  assert.equal(stops, 1)
  assert.throws(() => box.bot.username, /程序超时，已停下/)
})

test('stop：她挂的监听一律摘掉', async () => {
  const bot = fakeBot()
  const h = runProgram({ code: 'bot.on("chat", () => {})\nbot.once("health", () => {})\nawait wait(5000)', globals: { bot }, timeoutMs: 10_000 })
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(bot.listenerCount('chat'), 1)
  h.stop()
  const r = await h.promise
  assert.equal(r.status, 'stopped')
  assert.equal(bot.listenerCount('chat'), 0)
  assert.equal(bot.listenerCount('health'), 0)
})

test('跑完以后后台还在等的 await 碰到 bot 也停', async () => {
  const bot = fakeBot()
  const box = {}
  const r = await runProgram({ code: 'box.later = (async () => { await wait(30); return bot.username })().catch((e) => e.message)\nreturn 1', globals: { bot, box } }).promise
  assert.equal(r.status, 'done')
  assert.equal(await box.later, '程序已停下')
})

test('act.* 跑着时照常，跑完以后再叫就拒', async () => {
  const calls = []
  const act = { say: (t) => { calls.push(t); return '说了' } }
  const box = {}
  const r = await runProgram({ code: 'await act.say("一")\nbox.act = act\nreturn 0', globals: { act, box } }).promise
  assert.equal(r.status, 'done')
  assert.deepEqual(calls, ['一'])
  assert.throws(() => box.act.say('二'), /程序已停下/)
  assert.deepEqual(calls, ['一'])
})

test('日志和返回值有上限', async () => {
  const r = await runProgram({ code: 'for (let i = 0; i < 200; i++) log("x".repeat(1000))\nreturn "y".repeat(10000)', globals: {} }).promise
  assert.equal(r.logs.length, 81)
  assert.equal(r.logs[0].length, 300)
  assert.equal(r.logs[80], '……后面的日志省略了')
  assert.match(r.value, /截断了，共 \d+ 字/)
  assert.ok(r.value.length < 3100)
})

test('程序里 new Movements(bot) 拿到的是原来的 bot（不是包过的）', async () => {
  const bot = fakeBot()
  class Movements { constructor (b) { this.b = b } }
  const box = {}
  const r = await runProgram({ code: 'box.m = new Movements(bot)\nreturn 1', globals: { bot, Movements, box } }).promise
  assert.equal(r.status, 'done')
  assert.equal(box.m.b, bot)
  // 跑完以后寻路还在用它：碰它的 bot 不该抛
  assert.equal(box.m.b.username, 'fish')
})
