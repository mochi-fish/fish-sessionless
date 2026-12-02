// 假的动作服务器：只开一个 TCP 端口，可以晚几毫秒才开。node fake-server.mjs <端口> <记录文件> [延迟毫秒]
import { createServer } from 'node:net'
import { appendFileSync } from 'node:fs'
const [port, rec, delay = '0'] = process.argv.slice(2)
appendFileSync(rec, JSON.stringify({ serverStarted: Number(port), pid: process.pid }) + '\n')
setTimeout(() => createServer((s) => s.end()).listen(Number(port), '127.0.0.1'), Number(delay))
