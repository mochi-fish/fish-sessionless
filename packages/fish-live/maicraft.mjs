// 连 MaiCraftMod：它在游戏进程里开着一个只听本机的 MCP 服务（Streamable HTTP，每次回一个 JSON）。
// 这里只管传话，不认识具体玩法。

import { notSent, unsure } from './text.mjs'

const PROTOCOL = '2025-11-25'

export function createMaicraft({ url }) {
  let opening // 握手：Promise<{ id, version, resources }>
  let rpcId = 0

  async function post(session, body, { signal, ms = 30_000 } = {}) {
    const timeout = AbortSignal.timeout(ms)
    let res
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json', accept: 'application/json, text/event-stream',
          ...session && { 'mcp-session-id': session.id, 'mcp-protocol-version': session.version },
        },
        body: JSON.stringify({ jsonrpc: '2.0', ...body }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      if (res.status === 404 && session) { await res.body?.cancel(); return }
      if (!res.ok) throw new Error(`MaiCraft 回了 ${res.status}：${(await res.text()).slice(0, 200)}`)
      if (body.id === undefined) { await res.body?.cancel(); return {} }
      const reply = await res.json()
      if (reply.error) throw new Error('MaiCraft 说：' + String(reply.error.message).slice(0, 300))
      return { result: reply.result, id: res.headers.get('mcp-session-id') }
    } catch (err) {
      if (signal?.aborted) throw signal.reason
      if (timeout.aborted) throw unsure('MaiCraft 太久没回话。')
      if (err instanceof TypeError && !notSent(err)) throw unsure('没等到回话就连不上 MaiCraft 了。')
      if (err instanceof TypeError) throw new Error('连不上 MaiCraft。游戏开了吗，装了 MaiCraftMod 吗？')
      throw err
    }
  }

  async function handshake() {
    const { result, id } = await post(undefined, {
      id: ++rpcId, method: 'initialize',
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'fish-live', version: '0.1.0' } },
    }, { ms: 5000 })
    if (!id) throw new Error('这个地址不像 MaiCraft：没给会话编号。')
    const session = { id, version: result.protocolVersion, resources: result.capabilities?.resources !== undefined }
    await post(session, { method: 'notifications/initialized' })
    return session
  }
  const open = () => opening ??= handshake().catch(err => {
    opening = undefined
    throw new Error(err.message) // 握手没成，要做的事还没发出去，不算「不知道」
  })

  async function rpc(method, params, options) {
    for (let again = false; ; again = true) {
      const mine = open()
      const reply = await post(await mine, { id: ++rpcId, method, params }, options)
      if (reply) return reply.result
      // 404：游戏重启过，或者太久没说话。它没受理这一次，重新握手再问不会做两遍
      if (again) throw new Error('MaiCraft 的会话一建好就没了。')
      if (opening === mine) opening = undefined
    }
  }

  return {
    /** 调一个工具，拿回它的 { ok, data, notes, next } 或 { ok: false, error }。图片不要。 */
    async call(name, args, options) {
      const { content } = await rpc('tools/call', { name, arguments: args }, options)
      return JSON.parse(content.find(b => b.type === 'text').text)
    },
    async tools() { return (await rpc('tools/list', {})).tools },
    /** 随 mod 发的玩法技能；没有就是空的。 */
    async skills() { return (await open()).resources ? (await rpc('resources/list', {})).resources : [] },
    async skill(uri, options) { return (await rpc('resources/read', { uri }, options)).contents[0].text },
    async close() {
      const mine = opening
      opening = undefined
      const session = await mine?.catch(() => {})
      if (!session) return
      await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': session.id, 'mcp-protocol-version': session.version }, signal: AbortSignal.timeout(2000) }).catch(() => {})
    },
  }
}
