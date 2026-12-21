import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { settingsHandler } from '../settings.mjs'

test('设置只接受本机、同源、有效的主人身份，旧宿主也要经过 admit', async () => {
  const events = []
  const control = {
    state() { return { paired: false } },
    change(action, data) { events.push([action, data]); return { paired: true } },
  }
  const owner = { signal: new AbortController().signal, principal: { kind: 'owner' } }
  const handler = settingsHandler({ get: () => ({ admit: r => r.headers.test ? { peer: owner } : { rejection: 401 } }) }, control)
  const make = async (peer, headers, json = '{}') => {
    const req = Readable.from([Buffer.from(json)])
    req.method = 'POST'
    req.url = '/api/fish-telegram/options'
    req.headers = { 'content-type': 'application/json', host: '127.0.0.1:1234', origin: 'http://127.0.0.1:1234', ...headers }
    const res = { writeHead(code, h) { this.code = code; assert.equal(h['cache-control'], 'no-store') }, end() {} }
    await handler(req, res, peer)
    return res.code
  }
  assert.equal(await make(undefined), 403)
  assert.equal(await make({ ...owner, principal: { kind: 'guest' } }, { test: 'owner' }), 403)
  assert.equal(await make({ ...owner, signal: AbortSignal.abort() }), 403)
  assert.equal(await make(owner, { host: 'outside.invalid' }), 403)
  assert.equal(await make(owner, { origin: 'https://outside.invalid' }), 403)
  assert.equal(await make(owner, { 'content-type': 'text/plain' }), 415)
  assert.equal(await make(owner, {}, 'x'.repeat(4097)), 413)
  assert.equal(await make(owner, {}, 'bad'), 400)
  assert.equal(events.length, 0)
  assert.equal(await make(undefined, { test: 'owner' }, '{"key":"images","value":true}'), 200)
  assert.deepEqual(events, [['options', { key: 'images', value: true }]])
})
