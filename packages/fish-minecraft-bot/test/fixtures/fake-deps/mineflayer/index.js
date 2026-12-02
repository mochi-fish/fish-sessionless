'use strict'
// 测试用的假 mineflayer：createBot 回一个不连网的假机器人，下一拍就 spawn。
// 说过的话记在 bot.said 里，测试用 /run 读回来。
const { EventEmitter } = require('node:events')
const { Vec3 } = require('vec3')
function createBot (opts) {
  const b = new EventEmitter()
  b.options = opts
  b.username = opts.username
  b.health = 20
  b.food = 20
  b.entity = { position: new Vec3(1, 64, 2), yaw: 0 }
  b.players = {
    [opts.username]: { username: opts.username, entity: b.entity },
    Alex: { username: 'Alex', entity: { position: new Vec3(4, 64, 2) } },
  }
  b.entities = { 1: { type: 'mob', name: 'cow', displayName: 'Cow', position: new Vec3(3, 64, 3) } }
  b.registry = { blocksByName: { oak_log: { id: 1, name: 'oak_log' } }, itemsByName: {}, foodsByName: {} }
  b.time = { timeOfDay: 1000 }
  b.game = { dimension: 'overworld' }
  b.isRaining = false
  b.inventory = { items: () => [] }
  b.heldItem = null
  b.blockAt = () => ({ name: 'grass_block' })
  b.findBlocks = () => []
  b.findBlock = () => null
  b.said = []
  b.chat = (t) => { b.said.push(t) }
  b.whisper = (p, t) => { b.said.push(`${p}:${t}`) }
  b.loadPlugin = (fn) => fn(b)
  b.stopDigging = () => {}
  b.clearControlStates = () => {}
  b.quit = () => { setImmediate(() => b.emit('end', 'quit')) }
  setImmediate(() => b.emit('spawn'))
  return b
}
module.exports = { createBot }
