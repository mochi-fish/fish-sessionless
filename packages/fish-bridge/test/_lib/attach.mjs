// 桥接上 onebot（import 用例放好的假 lib、换掉 ChatBridge 原型上的方法）是异步的，慢的机器上要两三百毫秒。
// 用例原来在 apply 之后只睡固定的几十毫秒就开始发消息，赶不上时第一条走了假 onebot 原来的方法、不进她会话。
// 这里等到原型上的 dispatchFollowup 不再是用例写的那份（桥换上了自己的），最多等 ms 毫秒；等不到也返回（让后面的断言照实报）。
// libDir 不给就照桥自己的找法（DSH_HOME 下 profiles/desktop/node_modules/dsh-onebot-qq/lib）；那里没有假 lib 就马上返回。
// 计时和等待不用 Date / 全局 setTimeout（用例常把它们换成假的）。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'

export async function waitOnebotAttached (libDir, ms = 5000) {
  const dir = libDir ?? (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib') : '')
  const file = join(dir, 'bridge.js')
  if (dir === '' || !existsSync(file)) return false
  const src = readFileSync(file, 'utf8')
  if (!src.includes('dispatchFollowup')) return false
  const { ChatBridge } = await import(pathToFileURL(file).href)
  const t0 = performance.now()
  while (performance.now() - t0 < ms) {
    const now = String(ChatBridge?.prototype?.dispatchFollowup ?? '')
    if (now !== '' && !src.includes(now)) return true
    await delay(20)
  }
  return false
}
