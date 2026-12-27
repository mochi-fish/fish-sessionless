import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

// 假的 MaiCraft：会话编号、游标、长轮询、目标的开始和结束，都照 1.0.0-rc5 的接口文档来。

const schema = (properties, required) => ({ type: 'object', properties, ...required && { required } })
const text = { type: 'string' }
export const TOOLS = [
  { name: 'observe', description: '看世界和自己', inputSchema: schema({ what: text }) },
  { name: 'lookup', description: '查资料', inputSchema: schema({ topic: text, id: text }) },
  { name: 'execute', description: '下达一个目标', inputSchema: schema({ goal: { type: 'object' } }, ['goal']) },
  { name: 'goal', description: '管目标', inputSchema: schema({ operation: text, goal_id: { type: 'integer' } }, ['operation']) },
  { name: 'events', description: '读事件', inputSchema: schema({ topic: text }) },
]

export async function mockMaicraft({ port = 0, world = { id: 'w1', name: '测试世界' }, goalMs } = {}) {
  // cut：这些工具照做，但回话之前断线。写「goal」或「goal:get」
  const m = { calls: [], goals: [], world, sessions: new Set(), tools: TOOLS, cut: new Set() }
  const streams = {}
  const waiting = new Set()
  const wake = () => { for (const w of [...waiting]) w() }
  const reset = () => { for (const t of ['self', 'chat']) streams[t] = { id: randomUUID(), list: [] } }
  reset()
  m.emit = (event, topic = 'self') => {
    const s = streams[topic]
    s.list.push({ cursor: s.list.length + 1, ...event })
    wake()
  }
  m.enter = to => { m.world = to; if (to) reset(); wake() }
  m.finish = (id, status = 'done', message = '做完了') => {
    const g = m.goals.find(x => x.goal_id === id)
    if (g.state === 'finished') return
    Object.assign(g, { state: 'finished', status, summary: message, result: { status, summary: message } })
    m.emit({ kind: 'finished', goal_id: id, ability: g.ability, message, status })
  }
  /** 游戏重启：会话全没了，事件流换新 */
  m.restart = () => { m.sessions.clear(); reset(); wake() }

  async function events({ topic = 'self', stream_id, after_cursor = 0, wait_ms = 0 }, res) {
    const page = () => {
      const s = streams[topic]
      const changed = stream_id !== undefined && stream_id !== s.id
      const fresh = s.list.filter(e => e.cursor > (changed ? 0 : after_cursor))
      return { stream_id: s.id, cursor: s.list.length, has_more: false, cursor_status: changed ? 'stream_changed' : 'valid', events: fresh, world: m.world }
    }
    let p = page()
    if (!p.events.length && p.cursor_status === 'valid' && wait_ms) {
      await new Promise(r => {
        const done = () => { clearTimeout(t); waiting.delete(done); r() }
        const t = setTimeout(done, wait_ms)
        waiting.add(done)
        res.once('close', done)
      })
      p = page()
    }
    return p
  }
  async function tool(name, args, res) {
    if (name === 'events') return events(args, res)
    m.calls.push({ name, args })
    if (!m.world) return { error: { code: 'not_in_world', message: '不在世界里' } }
    if (name === 'execute') {
      if (args.goal.ability === 'maicraft:nope') return { error: { code: 'unknown_ability', message: '没有这个能力' } }
      if (args.dry_run) return { plan_id: 'p1' }
      for (const g of m.goals) if (g.state === 'running') m.finish(g.goal_id, 'cancelled', '目标被新任务替换')
      const g = { goal_id: m.goals.length + 1, ability: args.goal.ability, purpose: args.goal.purpose, state: 'running' }
      m.goals.push(g)
      m.emit({ kind: 'started', goal_id: g.goal_id, ability: g.ability, message: '开始了' })
      if (goalMs) setTimeout(() => m.finish(g.goal_id, 'done', '拿到 4 个橡木原木（12, 64, -8）'), goalMs)
      return { goal_id: g.goal_id, ability: g.ability, state: 'running' }
    }
    if (name === 'goal') {
      if (args.operation === 'list') return { goals: m.goals }
      const g = m.goals.find(x => x.goal_id === args.goal_id)
      if (args.operation === 'cancel') m.finish(g.goal_id, 'cancelled', '取消了')
      if (args.operation === 'pause') { g.state = 'paused'; m.emit({ kind: 'paused', goal_id: g.goal_id, message: '暂停了' }) }
      if (args.operation === 'resume') { g.state = 'running'; m.emit({ kind: 'resumed', goal_id: g.goal_id, message: '接着做' }) }
      return g
    }
    if (name === 'observe') return { summary: '附近有几棵橡树' }
    return { abilities: args.query ? [] : [{ ability: 'maicraft:obtain', mode: 'controls_player' }, { ability: 'maicraft:remember', mode: 'memory_only' }] }
  }

  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const plain = (code, words) => { res.writeHead(code); res.end(words) }
    const sid = req.headers['mcp-session-id']
    if (req.method === 'DELETE') { m.sessions.delete(sid); return plain(204) }
    const { id, method, params } = JSON.parse(body)
    const reply = (result, headers) => { res.writeHead(200, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify({ jsonrpc: '2.0', id, ...result })) }
    if (method === 'initialize') {
      const made = randomUUID()
      m.sessions.add(made)
      return reply({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'maicraft', version: 'mock' } } }, { 'mcp-session-id': made })
    }
    if (!sid) return plain(400, 'MCP session header is required')
    if (!m.sessions.has(sid)) return plain(404, 'Unknown or expired MCP session')
    if (id === undefined) return plain(202)
    if (method === 'tools/list') return reply({ result: { tools: m.tools } })
    if (method === 'resources/list') return reply({ result: { resources: [{ uri: 'skill://survival/survival-opening/SKILL.md', name: 'survival-opening', description: '生存开局' }] } })
    if (method === 'resources/read') {
      return params.uri.startsWith('skill://') ? reply({ result: { contents: [{ uri: params.uri, text: '# 生存开局\n先弄木头。' }] } }) : reply({ error: { code: -32602, message: '没有这项技能' } })
    }
    if (method !== 'tools/call') return reply({ error: { code: -32601, message: 'Method not found' } })
    const data = await tool(params.name, params.arguments, res)
    if (m.cut.has(params.name) || m.cut.has(`${params.name}:${params.arguments.operation}`)) return req.socket.destroy()
    const out = data.error ? { ok: false, ...data } : { ok: true, data }
    reply({ result: { content: [{ type: 'text', text: JSON.stringify(out) }], isError: !out.ok } })
  })
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  m.url = `http://127.0.0.1:${server.address().port}/mcp`
  m.close = () => { server.closeAllConnections(); server.close() }
  return m
}

if (process.argv[1] === import.meta.filename) {
  const m = await mockMaicraft({ port: Number(process.argv[2] ?? 8766), goalMs: 8000 })
  console.log('假的 MaiCraft：' + m.url)
}
