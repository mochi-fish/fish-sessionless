import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.mjs'

const owner = { signal: { aborted: false }, principal: { kind: 'owner' } }

/** 起插件，取出宿主那条控制台路由；connection 是宿主认人的服务 */
function panel(t, connection) {
  const home = mkdtempSync(join(tmpdir(), 'fish-live-'))
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const offs = []
  t.after(() => {
    for (const off of offs) off?.()
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  const routes = {}
  const ctx = {
    get: name => name === 'connection' ? connection : undefined,
    on: () => () => {},
    effect: fn => offs.push(fn()),
    inject: (_names, fn) => fn(ctx),
    webServer: { register: r => { routes[r.path] = r.handler; return () => {} } },
  }
  apply(ctx, {})
  return async peer => {
    const res = { writeHead(code) { this.code = code }, end() {} }
    await routes['/fish-live/panel']({ method: 'GET', url: '/fish-live/panel/', headers: { host: '127.0.0.1:1' } }, res, peer)
    return res.code
  }
}

test('宿主交来了 peer 就用它，不另外去问', async t => {
  const open = panel(t, { admit: () => assert.fail('不该再问') })
  assert.equal(await open(owner), 200)
  assert.equal(await open({ signal: { aborted: false }, principal: { kind: 'guest' } }), 403)
})

test('旧宿主不交 peer：自己问 connection.admit，认得出主人才放行', async t => {
  assert.equal(await panel(t, { admit: ({ url }) => { assert.equal(url, 'http://127.0.0.1:1/fish-live/panel/'); return { peer: owner } } })(), 200)
})

test('旧宿主没认出人，或没有这个服务，都不放行', async t => {
  assert.equal(await panel(t, { admit: () => ({ rejection: 401 }) })(), 403)
  assert.equal(await panel(t, undefined)(), 403)
})
