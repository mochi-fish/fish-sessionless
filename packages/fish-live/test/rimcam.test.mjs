import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCamera } from '../rimcam.mjs'

function rig(list = []) {
  const r = { t: 0, shots: [], list }
  r.camera = createCamera({ now: () => r.t, people: async () => r.list, shoot: async s => { r.shots.push(s) } })
  return r
}
const pawn = (id, pos, ...flags) => ({ id, name: '人' + id, pos, flags })

test('动手：一轮的命令合成一框，大房子拉远，差不多就不动', async () => {
  const r = rig()
  await r.camera.did({ x: 100, z: 100 })
  assert.deepEqual(r.shots, [{ x: 100, z: 100, zoom: 18 }])
  r.t = 1000
  await r.camera.did({ x: 100, z: 100, x2: 140, z2: 130 }) // 刚动过，先记着
  assert.equal(r.shots.length, 1)
  r.t = 5000
  await r.camera.tick(false)
  assert.deepEqual(r.shots[1], { x: 120, z: 115, zoom: 22 })
  r.t = 10_000
  await r.camera.did({ x: 118, z: 112 })
  assert.equal(r.shots.length, 2)
  r.t = 20_000
  await r.camera.did({ x: 10, z: 10 }) // 太远，装不进一框，只看新的
  assert.deepEqual(r.shots[2], { x: 10, z: 10, zoom: 18 })
  await r.camera.did({ target_id: 5 })
  assert.equal(r.shots.length, 3)
})

test('出事：马上移过去，袭击拉远、有人倒下推近，看够了才让别的打断', async () => {
  const r = rig()
  await r.camera.did({ x: 100, z: 100 })
  await r.camera.event('ThreatBig', '5,200')
  assert.deepEqual(r.shots[1], { x: 5, z: 200, zoom: 26 })
  r.t = 1000
  await r.camera.event('Death', '50,60')
  assert.deepEqual(r.shots[2], { x: 50, z: 60, zoom: 15 })
  await r.camera.event('NegativeEvent', null)
  r.t = 6000
  await r.camera.did({ x: 100, z: 100 })
  assert.equal(r.shots.length, 3)
  r.t = 9001
  await r.camera.tick(false)
  assert.equal(r.shots.length, 4)
})

test('闲着：在工地和小人之间轮，先看在走动的；时间停着不动；打仗框住被征召的人', async () => {
  const r = rig([pawn(1, '10,10'), pawn(2, '90,90'), pawn(3, '60,20')])
  await r.camera.did({ x: 50, z: 50 })
  r.t = 13_000
  await r.camera.tick(false)
  assert.equal(r.shots.length, 1)
  await r.camera.tick(true)
  assert.deepEqual(r.shots[1], { x: 10, z: 10, zoom: 15 })
  r.t = 26_000
  await r.camera.tick(true)
  assert.deepEqual(r.shots[2], { x: 50, z: 50, zoom: 18 })
  r.list = [pawn(1, '10,10'), pawn(2, '90,90'), pawn(3, '70,20')]
  r.t = 39_000
  await r.camera.tick(true)
  assert.deepEqual(r.shots[3], { x: 70, z: 20, zoom: 15 })
  r.list = [pawn(1, '10,10', 'drafted'), pawn(2, '40,30', 'drafted', 'bleeding'), pawn(3, '70,20')]
  r.t = 52_000
  await r.camera.tick(true)
  assert.deepEqual(r.shots[4], { x: 25, z: 20, zoom: 18 })
  r.list[1].pos = '150,30'
  r.t = 56_000 // 打仗时跟得勤
  await r.camera.tick(true)
  assert.deepEqual(r.shots[5], { x: 80, z: 20, zoom: 34 })
})

test('没动成下次照样移；画面差不多没动时不重新计时', async () => {
  const r = rig()
  const shots = []
  let fail = true
  const camera = createCamera({ now: () => r.t, people: async () => [], shoot: async s => { shots.push(s); if (fail) throw new Error('超时') } })
  await assert.rejects(camera.did({ x: 100, z: 100 }))
  fail = false
  r.t = 5000
  await camera.did({ x: 100, z: 100 })
  assert.equal(shots.length, 2)
  r.t = 10_000
  await camera.did({ x: 101, z: 100 }) // 差不多，不动
  assert.equal(shots.length, 2)
  r.t = 11_000
  camera.rest()
  await camera.did({ x: 10, z: 10 }) // 不用再等 4 秒
  assert.equal(shots.length, 3)
})
