// compare.mjs 和 golden.mjs 共用：比两份 run-one 的输出差在哪。
// 消息按 id 对齐；文字等长时列逐字替换，不等长时去掉相同的头尾给中间那段。

export const cp = (s) => Array.from(String(s))
export const clip = (s, n = 90) => { const t = String(s).replace(/\n/g, '⏎'); return cp(t).length > n ? cp(t).slice(0, n).join('') + '…' : t }

/** id 的类别：去掉末尾的编号，「desk-2」「desk-3」算一类 */
export const cat = (id) => String(id).replace(/-(run|loose)-\d+$/, '').replace(/-new(-\d+)?$/, '').replace(/-[a-z]*\d+[a-z]*$/, '')
const key = (m) => JSON.stringify(m.blocks)
export const byId = (ms) => new Map(ms.map((m) => [m.id, m]))

/** 两段字差在哪：等长就列逐字替换，不等长就去掉相同的头尾给中间那段 */
export const textDiff = (a, b) => {
  const A = cp(a), B = cp(b)
  if (A.length === B.length) {
    const subs = []
    for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) subs.push(`${A[i]}→${B[i]}`)
    return { sameLength: true, subs }
  }
  let p = 0; while (p < A.length && p < B.length && A[p] === B[p]) p++
  let s = 0; while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++
  return { sameLength: false, from: A.slice(p, A.length - s).join(''), to: B.slice(p, B.length - s).join('') }
}

/** 一条消息两边的差：{ subs: [逐字替换], other: [别的差] } */
export const msgDiff = (a, b) => {
  const subs = []; const other = []
  if (a.blocks.length !== b.blocks.length) other.push(`块数 ${a.blocks.length} → ${b.blocks.length}`)
  const n = Math.min(a.blocks.length, b.blocks.length)
  for (let i = 0; i < n; i++) {
    const x = a.blocks[i], y = b.blocks[i]
    if (JSON.stringify(x) === JSON.stringify(y)) continue
    if (x.type === 'text' && y.type === 'text') {
      const d = textDiff(x.text, y.text)
      if (d.sameLength) subs.push(...d.subs)
      else other.push(`块 ${i}：「${clip(d.from)}」→「${clip(d.to)}」`)
    } else other.push(`块 ${i}：${x.type} → ${y.type}`)
  }
  return { subs, other }
}

/** 比两份请求的消息：每条不同的 id（changed / only-left / only-right），以及两边都有的消息先后一不一致 */
export const diffMessages = (A, B) => {
  const a = byId(A), b = byId(B)
  const rows = []
  for (const [id, m] of a) {
    const o = b.get(id)
    if (o === undefined) rows.push({ id, role: m.role, kind: 'only-left' })
    else if (key(m) !== key(o)) rows.push({ id, role: m.role, kind: 'changed', ...msgDiff(m, o) })
  }
  for (const [id, m] of b) if (!a.has(id)) rows.push({ id, role: m.role, kind: 'only-right' })
  const orderSame = JSON.stringify(A.map((m) => m.id).filter((id) => b.has(id))) === JSON.stringify(B.map((m) => m.id).filter((id) => a.has(id)))
  return { rows, orderSame }
}

/** 比两份工具说明（按名字对齐） */
export const diffTools = (A, B) => {
  if (!A || !B) return A === B ? [] : [{ name: '(tools)', what: '一边没有' }]
  const a = new Map(A.map((t) => [t.name, t])), b = new Map(B.map((t) => [t.name, t]))
  const rows = []
  for (const [name, t] of a) {
    const o = b.get(name)
    if (o === undefined) { rows.push({ name, what: '只在左边' }); continue }
    if (JSON.stringify(t) === JSON.stringify(o)) continue
    const parts = []
    if (t.description !== o.description) { const d = textDiff(t.description ?? '', o.description ?? ''); parts.push(d.sameLength ? `说明：${d.subs.join(' ')}` : `说明：「${clip(d.from, 60)}」→「${clip(d.to, 60)}」`) }
    for (const k of new Set([...Object.keys(t.params ?? {}), ...Object.keys(o.params ?? {})])) {
      if (JSON.stringify(t.params?.[k]) === JSON.stringify(o.params?.[k])) continue
      const d = textDiff(t.params?.[k]?.description ?? '', o.params?.[k]?.description ?? '')
      parts.push(d.sameLength ? `参数 ${k}：${d.subs.join(' ')}` : `参数 ${k}：「${clip(d.from, 50)}」→「${clip(d.to, 50)}」`)
    }
    if (t.deferLoading !== o.deferLoading) parts.push(`deferLoading ${t.deferLoading} → ${o.deferLoading}`)
    rows.push({ name, what: parts.join('；') })
  }
  for (const name of b.keys()) if (!a.has(name)) rows.push({ name, what: '只在右边' })
  return rows
}

/** 同一类、同一种差的合成一行 */
export const groupRows = (rows) => {
  const g = new Map()
  for (const r of rows) {
    const k = `${cat(r.id)} | ${r.role} | ${r.kind}${r.kind === 'changed' ? ' | ' + (r.subs.length > 0 ? r.subs.join(' ') : '') + (r.other.length > 0 ? ' ' + r.other.join('；') : '') : ''}`
    g.set(k, [...(g.get(k) ?? []), r.id])
  }
  return g
}
export const groupLines = (rows, indent = '  ') => {
  if (rows.length === 0) return [indent + '（一条不差）']
  return [...groupRows(rows)].map(([k, ids]) => `${indent}${ids.length} 条  ${k}   [${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ', …' : ''}]`)
}

/** 两份桥之间要逐字相同的那几个场景（宿主存下来的同一份历史） */
export const HISTORY_SCENARIOS = ['S1-base', 'S5-anthropic', 'S8-long-mixed']
