import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { createBili, createIntake, pack, sign } from '../bili.mjs'
import { mockBili } from './mock-bili.mjs'

const KEYS = { code: 'CODE123', appId: '42', keyId: 'kid', keySecret: 'top-secret' }
const until = async (ok, what) => {
  for (let i = 0; i < 300; i++) { if (ok()) return; await delay(10) }
  assert.fail('等不到：' + what)
}
async function setup(t, { save = KEYS, timing } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'fish-live-'))
  const mock = await mockBili({ keys: KEYS })
  const events = []
  const bili = createBili({ directory, host: mock.url, accept: createIntake(e => events.push(e)), timing: { retryMs: 10, coolMs: 10, ...timing } })
  if (save) bili.save(save)
  t.after(async () => { await bili.disconnect(); mock.close(); rmSync(directory, { recursive: true, force: true }) })
  return { directory, mock, events, bili, on: () => until(() => bili.state().status === 'on', '连上') }
}
const dm = (id, msg = '你好', uname = '甲') => ({ cmd: 'LIVE_OPEN_PLATFORM_DM', data: { msg_id: id, uname, msg } })

test('签名和算好的一致', () => {
  // 期望值用 Python 的 hmac/hashlib 另算
  assert.equal(sign('{"a":1}', { keyId: 'kid', keySecret: 'sec' }, 1_700_000_000_000, 'n').authorization, '70b4c031f68fb6a498d649e2baa1b59d1dfb380eaf393df284c94403e9165c8f')
})

test('B 站：连上、收各种消息、去重、压缩包，断开时关场', async t => {
  const { directory, mock, events, bili, on } = await setup(t)
  bili.connect()
  assert.throws(() => bili.connect(), /已经在连/)
  assert.throws(() => bili.clear(), /先断开/)
  await on()
  assert.equal(bili.state().room, 12345)
  assert.deepEqual(mock.calls[0], { path: '/v2/app/start', code: 'CODE123', app_id: 42 })
  mock.send(dm('1'), dm('1'), pack(5, '不是 JSON'))
  const both = Buffer.concat([
    pack(5, JSON.stringify({ cmd: 'LIVE_OPEN_PLATFORM_SUPER_CHAT', data: { msg_id: '2', uname: '乙', message: '加油', rmb: 30 } })),
    pack(5, JSON.stringify({ cmd: 'LIVE_OPEN_PLATFORM_GUARD', data: { msg_id: '3', user_info: { uname: '丙' }, guard_level: 3, guard_num: 1, guard_unit: '月' } })),
  ])
  const zipped = pack(5, deflateSync(both))
  zipped.writeUInt16BE(2, 6)
  mock.send(zipped)
  const gift = { uname: '丁', gift_name: '小花花', gift_num: 2 }
  mock.send({ cmd: 'LIVE_OPEN_PLATFORM_SEND_GIFT', data: { ...gift, msg_id: '4', paid: false } }, { cmd: 'LIVE_OPEN_PLATFORM_SEND_GIFT', data: { ...gift, msg_id: '5', paid: true } }, { cmd: 'LIVE_OPEN_PLATFORM_LIKE', data: {} })
  await until(() => events.length === 4, '四条')
  assert.deepEqual(events, [
    { kind: 'chat', user: '甲', text: '你好' },
    { kind: 'sc', user: '乙', text: '（30 元）加油', yuan: 30 },
    { kind: 'guard', user: '丙', text: '开通了舰长 ×1月' },
    { kind: 'gift', user: '丁', text: '送了小花花 ×2' },
  ])
  assert.ok(mock.beats >= 1)
  assert.ok(existsSync(join(directory, 'bili-game')))
  await bili.disconnect()
  assert.deepEqual(mock.calls.at(-1), { path: '/v2/app/end', app_id: 42, game_id: 'g1' })
  assert.ok(!existsSync(join(directory, 'bili-game')))
  assert.equal(bili.state().status, 'off')
})

test('B 站：断线自己连回来；场次过期或被关就重开一场', async t => {
  const { mock, events, bili, on } = await setup(t, { timing: { appBeat: 40 } })
  const signals = []
  t.mock.method(globalThis, 'AbortController', class extends AbortController { constructor() { super(); signals.push(this.signal) } })
  bili.connect()
  await on()
  mock.drop()
  await until(() => bili.state().status !== 'on', '断了')
  await on()
  assert.equal(mock.games, 1)
  await until(() => mock.calls.some(c => c.path === '/v2/app/heartbeat' && c.game_id === 'g1'), '场次心跳')
  mock.send({ cmd: 'LIVE_OPEN_PLATFORM_INTERACTION_END', data: { game_id: 'g1' } })
  await until(() => mock.games === 2, '重开')
  await on()
  mock['/v2/app/heartbeat'] = () => { delete mock['/v2/app/heartbeat']; return [7003, '心跳过期'] }
  await until(() => mock.games === 3, '又重开')
  await on()
  assert.equal(getEventListeners(signals[0], 'abort').length, 1, '重连几次也只留一个监听器')
  mock.send(dm('9', '还在吗'))
  await until(() => events.length === 1, '还收得到')
})

test('B 站：很久没动静当断线', async t => {
  const { mock, bili, on } = await setup(t, { timing: { deadMs: 60, wsBeat: 10_000 } })
  bili.connect()
  await on()
  await until(() => mock.beats >= 2, '重连')
})

test('B 站：先关掉上次没关的场；上一场还在就等，钥匙不对就停', async t => {
  const { directory, mock, bili, on } = await setup(t)
  writeFileSync(join(directory, 'bili-game'), 'old')
  let busy = 2
  mock.start = () => busy-- > 0 ? [7002, '房间重复游戏'] : undefined
  bili.connect()
  await on()
  assert.deepEqual(mock.calls[0], { path: '/v2/app/end', app_id: 42, game_id: 'old' })
  await bili.disconnect()

  bili.save({ code: 'WRONG' })
  bili.connect()
  await until(() => bili.state().status === 'off', '停下')
  assert.match(bili.state().error, /身份码错误（7007）/)
  bili.save({ code: KEYS.code, keySecret: 'nope' })
  bili.connect()
  await until(() => bili.state().status === 'off', '停下')
  assert.match(bili.state().error, /签名/)
})

test('钥匙：只存本机，状态里看不到，空着不改', async t => {
  const { directory, bili } = await setup(t, { save: null })
  assert.throws(() => bili.connect(), /四样/)
  assert.throws(() => bili.save({ appId: 'abc' }), /项目 ID/)
  assert.throws(() => bili.save({ code: '有 空格' }), /身份码/)
  bili.save(KEYS)
  bili.save({ code: 'NEW', keySecret: ' ' })
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'bili.json'), 'utf8')), { ...KEYS, code: 'NEW' })
  if (process.platform !== 'win32') assert.equal(statSync(join(directory, 'bili.json')).mode & 0o777, 0o600)
  const shown = JSON.stringify(bili.state())
  for (const v of ['NEW', ...Object.values(KEYS)]) assert.ok(!shown.includes(v))
  bili.clear()
  assert.deepEqual(Object.values(bili.state().saved), [false, false, false, false])
})
