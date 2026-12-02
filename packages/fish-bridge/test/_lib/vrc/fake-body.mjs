// 假的 vrc_body.py：记下启动参数和收到的每条 op（JSONL），按协议回事件。
// node fake-body.mjs <记录文件> 再跟桥给的参数。环境变量：
//   FAKE_BODY_NO_SERVER   不报动作模型连上
//   FAKE_BODY_SLOW_QUIT   收到 quit 不走
//   FAKE_BODY_DROP_AFTER  这么多毫秒后报动作模型断了、身体交还（reason server）
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [rec, ...rest] = process.argv.slice(2)
const log = (o) => appendFileSync(rec, JSON.stringify(o) + '\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
log({ start: rest, pid: process.pid })
out({ ev: 'ready' })
if (!process.env.FAKE_BODY_NO_SERVER) setTimeout(() => out({ ev: 'server', up: true, fps: 30 }), 50)
if (process.env.FAKE_BODY_STALL_AFTER) setTimeout(() => out({ ev: 'doing', free: true, reason: 'stall' }), Number(process.env.FAKE_BODY_STALL_AFTER))
if (process.env.FAKE_BODY_DROP_AFTER) setTimeout(() => { out({ ev: 'server', up: false, error: 'closed' }); out({ ev: 'doing', free: true, reason: 'server' }) }, Number(process.env.FAKE_BODY_DROP_AFTER))
const slowQuit = Boolean(process.env.FAKE_BODY_SLOW_QUIT)
const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const op = JSON.parse(line)
  log({ op, pid: process.pid })
  if (op.op === 'do') out({ ev: 'doing', motion: op.motion, once: op.once, seconds: op.seconds })
  else if (op.op === 'steps') out({ ev: 'doing', steps: op.steps })
  else if (op.op === 'stop') out({ ev: 'doing', stopped: true })
  else if (op.op === 'free') out({ ev: 'doing', free: true })
  else if (op.op === 'chatbox') out({ ev: 'chatbox_sent', id: op.id })
  else if (op.op === 'quit' && !slowQuit) { out({ ev: 'bye' }); setTimeout(() => process.exit(0), 20) }
})
rl.on('close', () => { log({ stdinClosed: true }); if (!slowQuit) process.exit(0) })
setInterval(() => {}, 1000)
