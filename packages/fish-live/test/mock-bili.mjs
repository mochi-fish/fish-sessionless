import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { pack, sign, unpack } from '../bili.mjs'

// 假的 B 站开放平台：验签名、开场、关场、心跳，再加一个只够测试用的 WebSocket 服务端。

export async function mockBili({ keys, port = 0 }) {
  const calls = []
  const sockets = new Set()
  const m = { calls, sockets, beats: 0, games: 0, start: undefined, url: '' }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const reply = (code, message, data) => res.end(JSON.stringify({ code, message, data }))
    const want = sign(body, keys, Number(req.headers['x-bili-timestamp']) * 1000, req.headers['x-bili-signature-nonce'])
    if (Object.entries(want).some(([k, v]) => req.headers[k] !== v)) return reply(4002, '签名异常')
    const data = JSON.parse(body)
    calls.push({ path: req.url, ...data })
    if (req.url === '/v2/app/start') {
      const refused = m.start?.()
      if (refused) return reply(...refused)
      if (data.code !== keys.code) return reply(7007, '身份码错误')
      return reply(0, '0', {
        game_info: { game_id: 'g' + ++m.games },
        websocket_info: { auth_body: '{"key":"k"}', wss_link: [m.url.replace('http', 'ws') + '/sub'] },
        anchor_info: { room_id: 12345, uname: '主播' },
      })
    }
    reply(...(m[req.url]?.() ?? [0, '0', {}]))
  })
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const send = buf => {
      const head = Buffer.alloc(4)
      head[0] = 0x82; head[1] = 126; head.writeUInt16BE(buf.length, 2)
      socket.write(Buffer.concat([head, buf]))
    }
    let buf = Buffer.alloc(0)
    socket.on('data', c => {
      buf = Buffer.concat([buf, c])
      while (buf.length >= 6) {
        const size = buf[1] & 127 // 客户端发来的都很短
        if (buf.length < 6 + size) return
        const [op, mask, data] = [buf[0] & 15, buf.subarray(2, 6), Buffer.from(buf.subarray(6, 6 + size))]
        buf = buf.subarray(6 + size)
        if (op === 8) return socket.end()
        data.forEach((v, i) => { data[i] = v ^ mask[i % 4] })
        for (const p of unpack(data)) {
          if (p.op === 7) { send(pack(8, String(p.body) === '{"key":"k"}' ? '{"code":0}' : '{"code":-1}')); sockets.add(send) }
          if (p.op === 2) { m.beats++; send(Buffer.concat([pack(3), Buffer.alloc(4)])) }
        }
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(send))
    m.drop = () => socket.destroy()
  })
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  m.url = 'http://127.0.0.1:' + server.address().port
  m.send = (...messages) => { for (const s of sockets) s(Buffer.concat(messages.map(x => Buffer.isBuffer(x) ? x : pack(5, JSON.stringify(x))))) }
  m.close = () => { m.drop?.(); server.closeAllConnections(); server.close() }
  return m
}
