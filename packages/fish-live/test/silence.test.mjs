import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createSilencer } from '../silence.mjs'
import { COOKIE, mockWeb } from './mock-web.mjs'

const until = async ok => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 10)) } assert.fail('等不到') }
async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'fish-silence-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const web = await mockWeb(t)
  const make = () => createSilencer({ directory, hosts: web.hosts, timing: { pollMs: 10, lookMs: 0 } })
  const q = make()
  t.after(() => q.cancel())
  const login = async () => { web.scan = 0; await q.scan(); await until(() => q.ready) }
  return { directory, web, make, q, login, file: join(directory, 'bili-login.json') }
}

test('扫码登录：给出二维码，扫到、确认，存成只有本人能读；重开还在，删掉就没了', async t => {
  const { web, make, q, file } = await setup(t)
  await q.scan()
  assert.match(q.state().scan.svg, /^<svg/)
  web.scan = 86090
  await until(() => q.state().scan.status === 'scanned')
  web.scan = 0
  await until(() => q.ready)
  assert.deepEqual(q.state(), { name: '主播', room: 777, known: 0, error: undefined, scan: undefined })
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(web.calls.filter(c => /qrcode/.test(c.path)).every(c => c.cookie === undefined))
  assert.ok(web.calls.filter(c => !/qrcode/.test(c.path)).every(c => c.cookie === COOKIE))
  assert.ok(make().ready)
  assert.ok(!/sess|csrf/.test(JSON.stringify(make().state())))
  q.forget()
  assert.ok(!q.ready && !existsSync(file) && !make().ready)
})

test('码过期、取消、不是主播号：都不算登录', async t => {
  const { web, q, file } = await setup(t)
  web.scan = 86038
  await q.scan()
  await until(() => /过期/.test(q.state().error))
  web.scan = 86101
  await q.scan()
  q.cancel()
  web.scan = 0
  await new Promise(r => setTimeout(r, 40))
  assert.ok(!q.ready && !q.state().scan)
  web.room = 0
  await q.scan()
  await until(() => /没有直播间/.test(q.state().error))
  assert.ok(!q.ready && !existsSync(file))
})

test('禁言：先认最近弹幕里的，没有再按名字搜，一字不差才算；能解除', async t => {
  const { web, q, login } = await setup(t)
  await login()
  web.history = [{ uid: 11, nickname: '坏人' }, { uid: 0, nickname: '没给编号' }]
  q.heard('坏人')
  await until(() => q.state().known === 1)
  web.history = []
  const uid = await q.mute('坏人')
  assert.equal(uid, 11)
  const { form } = web.calls.findLast(c => c.path.endsWith('AddSilentUser'))
  assert.deepEqual(form, { room_id: '777', tuid: '11', mobile_app: 'web', type: '2', hour: '0', csrf_token: 'csrf', csrf: 'csrf' })
  assert.equal(web.count('type'), 0)
  await q.unmute(uid)
  assert.equal(web.muted.size, 0)
  web.users = [{ mid: 21, uname: '路人甲2' }, { mid: 22, uname: '路人甲' }]
  assert.equal(await q.mute('路人甲'), 22)
  await assert.rejects(q.mute('路人'), /没查到/)
  web.fail.type = 412
  await assert.rejects(q.mute('没给编号'), /没查到这个人的 uid（B 站回了 412）/)
  assert.deepEqual([...web.muted], ['22'])
})

test('登录过期：说清楚，之后不再拿旧登录去看弹幕', async t => {
  const { web, q, login } = await setup(t)
  await login()
  web.fail.gethistory = -101
  await assert.rejects(q.mute('坏人'), /重新扫码/)
  assert.match(q.state().error, /过期/)
  const before = web.calls.length
  q.heard('别人')
  await new Promise(r => setTimeout(r, 30))
  assert.equal(web.calls.length, before)
})

test('看弹幕看到一半删了登录：结果不留，也不再禁', async t => {
  const { web, q, login } = await setup(t)
  await login()
  web.history = [{ uid: 11, nickname: '坏人' }]
  q.heard('坏人')
  q.forget()
  await new Promise(r => setTimeout(r, 50))
  assert.equal(q.state().known, 0)
  await assert.rejects(q.mute('坏人'), /没登录/)
})
