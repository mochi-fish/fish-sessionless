import { createServer } from 'node:http'

// 假的 ClaudeBridge：回话的样子照 0.15.1 的源码来。没有会话编号，做没做成看 isError，JSON 后面可能另起一行跟着提醒。

const NAMES = ['get_colony_overview', 'list_colonists', 'get_colonist', 'get_health', 'check_colony', 'get_threats', 'food_forecast',
  'get_map_region', 'find_things', 'inspect_cell', 'query_defs', 'blueprint_status', 'list_workbenches',
  'designate', 'place_blueprint', 'create_zone', 'set_forbidden', 'add_bill', 'get_research', 'set_research',
  'set_work_priority', 'assign_owner', 'list_orders', 'give_order', 'list_gizmos', 'use_gizmo', 'draft', 'move_pawn', 'attack', 'combat_config',
  'list_letters', 'open_letter', 'get_open_dialogs', 'choose_dialog_option', 'click_dialog_button', 'close_dialog', 'inspect_window', 'window_action', 'name_colony',
  'colony_setup', 'read_guide', 'play_start', 'play_for', 'play_status', 'set_time', 'get_events', 'get_game_state', 'save_game', 'load_game', 'list_saves', 'go_to_main_menu',
  'trade_open', 'focus_camera', 'list_windows', 'quit_game', 'spawn_thing', 'macro_run', 'manage_save']

export async function mockClaudeBridge({ port = 0, where = 'colony' } = {}) {
  const m = { calls: [], where, seq: 3, events: [], run: undefined, paused: true, dialogs: [], windows: [], people: [], warn: '', saves: [], names: NAMES, cut: new Set() } // cut：照做，但回话之前断线
  m.event = (label, { important = false, kind = 'NeutralEvent', text = label } = {}) => m.events.push({ seq: ++m.seq, tick: 1, date: '春季第 3 天', kind, important, label, text, where: '12,34' })
  /** 时间停下：state 照 play_status 的写法 */
  m.halt = (state = 'finished') => { m.run.state = state; m.paused = true }
  const state = () => m.where === 'colony'
    ? { program_state: 'Playing', paused: m.paused, date: '春季第 3 天', map: '鱼塘', colonists: 3, latest_event_seq: m.seq, ...m.dialogs.length && { open_dialogs: m.dialogs } }
    : { program_state: 'Entry', note: m.where === 'menu' ? 'No game loaded. Ask the user to start or load a colony.' : 'The game is loading. Try again in a few seconds.' }
  function tool(name, args) {
    if (name === 'get_game_state') {
      const tail = m.warn
      m.warn = ''
      return JSON.stringify(state()) + (tail && '\nNEW WARNINGS: ' + tail)
    }
    if (name === 'get_events') return JSON.stringify({ latest_seq: m.seq, events: m.events.filter(e => e.seq > args.since) })
    if (name === 'play_start') { m.run = { from: m.seq, hours: args.hours, state: 'running' }; m.paused = false; return `Running ${args.hours} h` }
    if (name === 'play_status') {
      if (m.busy) throw new Error("Timed out waiting for the game's main thread.")
      return JSON.stringify({ state: m.run.state, hours_done: 2, hours_asked: m.run.hours, date: '春季第 3 天', events: m.events.filter(e => e.seq > m.run.from), messages: [] })
    }
    if (name === 'set_time') { m.paused = args.speed === 'paused'; return JSON.stringify(state()) }
    if (name === 'list_saves') return JSON.stringify(m.saves.map(name => ({ name, saved: '2026-12-27 12:00', size_kb: 1 })))
    if (name === 'save_game') { m.saves.push(args.name); return `Saving as '${args.name}'` }
    if (name === 'load_game') { m.where = 'colony'; return 'Loading' }
    if (name === 'go_to_main_menu') { m.where = 'menu'; return 'Going to the main menu.' }
    if (name === 'list_colonists') return JSON.stringify(m.people)
    if (name === 'list_windows') return JSON.stringify(m.windows.map((type, index) => ({ index, type })))
    if (name === 'close_dialog') { m.windows.splice(args.index, 1); return 'Closed' }
    if (name === 'draft' && args.pawn !== '小鱼') throw new Error('No colonist named ' + args.pawn)
    return JSON.stringify({ did: name })
  }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const { id, method, params } = JSON.parse(body)
    let result
    if (method === 'tools/list') result = { tools: m.names.map(name => ({ name, description: name === 'spawn_thing' ? 'DEBUG: spawn items' : 'Do ' + name, inputSchema: { type: 'object', properties: {} } })) }
    else {
      m.calls.push({ name: params.name, args: params.arguments })
      await m.slow?.[params.name]
      try { result = { content: [{ type: 'text', text: tool(params.name, params.arguments) }], isError: false } } catch (err) { result = { content: [{ type: 'text', text: err.message }], isError: true } }
      if (m.cut.has(params.name)) return req.socket.destroy()
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  await new Promise(r => server.listen(port, '127.0.0.1', r))
  m.url = `http://127.0.0.1:${server.address().port}/mcp`
  m.close = () => { server.closeAllConnections(); server.close() }
  m.count = name => m.calls.filter(c => c.name === name).length
  return m
}
