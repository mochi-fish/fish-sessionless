#!/usr/bin/env node
// fish-listening.mjs <port> [<port>…] —— 健康检查：本容器里这些 TCP 端口都有人在听就退 0。
// 只读 /proc/net/tcp{,6}，不发连接（不打扰 DSH 的 Host/Origin 检查、不留访问记录）。
import { readFileSync } from 'node:fs'

const want = process.argv.slice(2).map(Number)
if (want.length === 0 || want.some(p => !Number.isInteger(p) || p < 1 || p > 65535)) {
  console.error('usage: fish-listening.mjs <port>…'); process.exit(2)
}
const listening = new Set()
for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
  let text = ''
  try { text = readFileSync(f, 'utf8') } catch { continue }
  for (const line of text.trim().split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/)
    if (cols[3] === '0A') listening.add(parseInt(cols[1].split(':')[1], 16))
  }
}
const missing = want.filter(p => !listening.has(p))
if (missing.length) { console.error('not listening: ' + missing.join(',')); process.exit(1) }
