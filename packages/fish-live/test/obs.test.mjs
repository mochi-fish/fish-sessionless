import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { stopStream } from '../obs.mjs'

const sha = text => createHash('sha256').update(text).digest('base64')
const text = s => { const body = Buffer.from(s); return Buffer.concat([body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]), body]) }

/** 假的 OBS：按 obs-websocket 5 的握手认密码 */
async function obs(t, { password = 'pw', status = { result: true, code: 100 } } = {}) {
  const asked = []
  const server = createServer()
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {})
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
      + createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n')
    const send = (op, d) => socket.write(text(JSON.stringify({ op, d })))
    send(0, { rpcVersion: 1, authentication: { challenge: 'c', salt: 's' } })
    let buf = Buffer.alloc(0)
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 6) {
        const long = (buf[1] & 127) === 126
        const size = long ? buf.readUInt16BE(2) : buf[1] & 127
        const at = long ? 8 : 6
        if (buf.length < at + size) return
        const type = buf[0] & 15
        const mask = buf.subarray(at - 4, at)
        const body = Buffer.from(buf.subarray(at, at + size)).map((b, i) => b ^ mask[i % 4])
        buf = buf.subarray(at + size)
        if (type === 8) return socket.end(Buffer.from([0x88, 0]))
        const { op, d } = JSON.parse(body)
        if (op === 1 && d.authentication !== sha(sha(password + 's') + 'c')) return socket.end(Buffer.from([0x88, 2, 4009 >> 8, 4009 & 255]))
        if (op === 1) send(2, { negotiatedRpcVersion: 1 })
        if (op === 6) { asked.push(d.requestType); send(7, { requestId: d.requestId, requestStatus: status }) }
      }
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const dir = mkdtempSync(join(tmpdir(), 'fish-obs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify({ server_enabled: true, server_port: server.address().port, server_password: 'pw' }))
  return { asked, file }
}

test('停 OBS 推流：用 OBS 自己存的端口和密码', async t => {
  const a = await obs(t)
  await stopStream({ file: a.file })
  assert.deepEqual(a.asked, ['StopStream'])
  // 本来就没在推，也算成
  await stopStream({ file: (await obs(t, { status: { result: false, code: 501 } })).file })
})

test('停不成时说清楚原因，不带密码', async t => {
  await assert.rejects(stopStream({ file: (await obs(t, { password: '别的' })).file }), err => /不认 WebSocket 密码/.test(err.message) && !err.message.includes('pw'))
  await assert.rejects(stopStream({ file: (await obs(t, { status: { result: false, code: 500, comment: '忙' } })).file }), /没停成：忙/)
  await assert.rejects(stopStream({ file: '/没有/config.json' }), /开启 WebSocket 服务器/)
})
