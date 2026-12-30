// 两种接口的读和写：DSH 自带的 DeepSeek 那条线用 Anthropic 的 Messages 格式，自己填的多半是 OpenAI 的 Chat Completions。
// 读成同一个样子：{ system, tools, messages: [{ role, text, thinking, calls, results }] }。thinking 是她以前想过的，DSH 每次都原样带上，也要算字数

/** 压缩代理自己替模型写小结时，请求里的这句话 */
export const PROXY_SUMMARY = /Output ONLY the (?:distilled )?summary text/

const textOf = (c) => typeof c === 'string' ? c
  : Array.isArray(c) ? c.map((b) => typeof b === 'string' ? b : b?.text ?? b?.thinking ?? textOf(b?.content)).filter(Boolean).join('\n') : ''

export function parse (api, body) {
  const all = body.messages ?? []
  if (api === 'openai-completions') {
    const top = all.findIndex((m) => m.role !== 'system' && m.role !== 'developer')
    return {
      system: all.slice(0, top < 0 ? all.length : top).map((m) => textOf(m.content)).join('\n'),
      tools: (body.tools ?? []).map((t) => t.function),
      messages: all.slice(top < 0 ? all.length : top).map((m) => m.role === 'tool'
        ? { role: 'user', text: '', thinking: '', calls: [], results: [{ id: m.tool_call_id, text: textOf(m.content) }] }
        : { role: m.role, text: textOf(m.content), thinking: m.reasoning_content ?? '', calls: (m.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, args: c.function.arguments })), results: [] }),
    }
  }
  return {
    system: textOf(body.system),
    tools: (body.tools ?? []).map((t) => ({ name: t.name, description: t.description, parameters: t.input_schema })),
    messages: all.map((m) => {
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? []
      return {
        role: m.role,
        text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
        thinking: blocks.filter((b) => b.type === 'thinking').map((b) => b.thinking).join('\n'),
        calls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: JSON.stringify(b.input) })),
        results: blocks.filter((b) => b.type === 'tool_result').map((b) => ({ id: b.tool_use_id, text: textOf(b.content) })),
      }
    }),
  }
}

/** 模型读到的全部字，按它读的先后接成一串：算字数、比前缀、找原话都用它 */
export const flat = (p) => JSON.stringify(p.tools) + '\n' + p.system + p.messages.map((m) =>
  `\n<${m.role}>${m.thinking ? `[想] ${m.thinking}\n` : ''}${m.text}${m.calls.map((c) => `\n[${c.name}] ${c.args}`).join('')}${m.results.map((r) => `\n[=] ${r.text}`).join('')}`).join('')

/** 把一句回答写成流：usage 是 { hit, miss, out } */
export function render (api, { text = '', thinking = '', calls = [] }, usage, id = 'x') {
  const line = (data, event) => `${event ? `event: ${event}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
  if (api === 'openai-completions') {
    const chunk = (delta, finish_reason = null) => ({ id, object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta, finish_reason }] })
    return line(chunk({ role: 'assistant' })) + (thinking ? line(chunk({ reasoning_content: thinking })) : '') + (text ? line(chunk({ content: text })) : '') +
      (calls.length ? line(chunk({ tool_calls: calls.map((c, index) => ({ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) })) : '') +
      line({ ...chunk({}, calls.length ? 'tool_calls' : 'stop'), usage: { prompt_tokens: usage.hit + usage.miss, completion_tokens: usage.out, total_tokens: usage.hit + usage.miss + usage.out, prompt_cache_hit_tokens: usage.hit, prompt_cache_miss_tokens: usage.miss } }) + line('[DONE]')
  }
  const ev = (type, data) => line({ type, ...data }, type)
  let index = -1
  return ev('message_start', { message: { id, type: 'message', role: 'assistant', content: [], model: 'fake', usage: { input_tokens: usage.miss, cache_read_input_tokens: usage.hit, output_tokens: 0 } } }) +
    (thinking ? ev('content_block_start', { index: ++index, content_block: { type: 'thinking', thinking: '', signature: '' } }) + ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking } }) + ev('content_block_delta', { index, delta: { type: 'signature_delta', signature: 'fake' } }) + ev('content_block_stop', { index }) : '') +
    (text ? ev('content_block_start', { index: ++index, content_block: { type: 'text', text: '' } }) + ev('content_block_delta', { index, delta: { type: 'text_delta', text } }) + ev('content_block_stop', { index }) : '') +
    calls.map((c) => ev('content_block_start', { index: ++index, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } }) +
      ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.args) } }) + ev('content_block_stop', { index })).join('') +
    ev('message_delta', { delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.out } }) + ev('message_stop', {})
}

/** 从回来的字里读用量，流和整段都认；没报就是 undefined */
export function usageOf (text) {
  let u
  const take = (raw) => {
    if (!raw) return
    u ??= { hit: 0, miss: 0, out: 0 }
    if (raw.prompt_tokens !== undefined) {
      u.hit = raw.prompt_cache_hit_tokens ?? raw.prompt_tokens_details?.cached_tokens ?? 0
      u.miss = raw.prompt_tokens - u.hit
      u.out = raw.completion_tokens ?? u.out
      return
    }
    u.miss = raw.input_tokens === undefined ? u.miss : raw.input_tokens + (raw.cache_creation_input_tokens ?? 0)
    u.hit = raw.cache_read_input_tokens ?? u.hit
    u.out = raw.output_tokens ?? u.out
  }
  for (const l of text.trimStart().startsWith('{') ? [text] : text.split('\n').filter((x) => x.startsWith('data: {')).map((x) => x.slice(6))) {
    try { const d = JSON.parse(l); take(d.message?.usage); take(d.usage) } catch { /* 半行 */ }
  }
  return u
}

/** 回答里调了哪些工具，按先后 */
export const callsOf = (text) => [...text.matchAll(/"type":\s*"tool_use"[^{}]*?"name":\s*"([\w.-]+)"|"function":\s*\{\s*"name":\s*"([\w.-]+)"/g)].map((m) => m[1] ?? m[2])
