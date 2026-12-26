import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// 让本机的 OBS 停推流，走 OBS 自带的 WebSocket（28 版起）。
// 端口和密码现读 OBS 自己存的那份，不用主人再填一遍，也不写进我们的配置和日志。

const folder = () => process.platform === 'win32' ? process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
  : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
export const settingsFile = () => join(folder(), 'obs-studio', 'plugin_config', 'obs-websocket', 'config.json')

const HOW = '在 OBS 的「工具 → WebSocket 服务器设置」里勾上「开启 WebSocket 服务器」。'
const NOT_RUNNING = 501 // 本来就没在推流
const hash = text => createHash('sha256').update(text).digest('base64')

/** 停推流。本来就没在推也算成。 */
export function stopStream({ file = settingsFile(), timeoutMs = 5000 } = {}) {
  let set
  try { set = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return Promise.reject(new Error('读不到 OBS 的 WebSocket 设置。' + HOW)) }
  return new Promise((done, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${set.server_port ?? 4455}`)
    const finish = why => {
      clearTimeout(timer)
      ws.onclose = ws.onerror = null
      ws.close()
      why ? no(new Error(why)) : done()
    }
    const timer = setTimeout(() => finish('OBS 没答话。'), timeoutMs)
    ws.onerror = () => finish('连不上 OBS。OBS 开着的话，' + HOW)
    ws.onclose = ({ code }) => finish(code === 4009 ? 'OBS 不认 WebSocket 密码。重开一次 OBS 再试。' : 'OBS 断开了连接。')
    ws.onmessage = ({ data }) => {
      const { op, d } = JSON.parse(data)
      const send = (op, d) => ws.send(JSON.stringify({ op, d }))
      if (op === 0) {
        const { challenge, salt } = d.authentication ?? {}
        send(1, { rpcVersion: 1, eventSubscriptions: 0, ...challenge && { authentication: hash(hash((set.server_password ?? '') + salt) + challenge) } })
      } else if (op === 2) send(6, { requestType: 'StopStream', requestId: 'stop' })
      else if (op === 7) finish(d.requestStatus.result || d.requestStatus.code === NOT_RUNNING ? undefined : 'OBS 没停成：' + (d.requestStatus.comment ?? d.requestStatus.code))
    }
  })
}
