#!/usr/bin/env node
// lib/isolation.mjs 的单测：线上的根（压缩代理新旧两个目录名都算）、代理拷贝的环境断言（新旧两种环境变量名）。
//   node tests/test-isolation.mjs
// 只在系统临时目录下自己建的目录里动（假家目录也在那里），不碰本机真的家目录。输出 PASS/FAIL 行；有失败退 1。
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MUST_SWAP, assertNotLive, assertProxyEnv, liveRoots, norm } from '../lib/isolation.mjs'
import { ZONE_PORT } from '../lib/paths.mjs'

const T = mkdtempSync(join(tmpdir(), 'ob-isolation-test-'))
let pass = 0
let fail = 0
const check = (id, ok, what, detail = '') => {
  if (ok) pass += 1; else fail += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}) ${what}${detail ? ` (${detail})` : ''}`)
}
const throws = (fn) => { try { fn(); return null } catch (e) { return e.code === 'ISOLATION' ? e.message : `other: ${e.message}` } }

try {
  // a：线上的根
  const home = join(T, 'fake-home')
  mkdirSync(home, { recursive: true })
  const roots = liveRoots(home).map(norm)
  const want = ['trillion-context', 'billion-context'].flatMap((n) => [['.config', n], ['.local', 'share', n], ['.local', 'state', n], ['.cache', n]])
  check('a1', want.every((segs) => roots.includes(norm(join(home, ...segs)))), '压缩代理 config / share / state / cache 新旧两个目录名都在线上的根里')
  for (const n of ['trillion-context', 'billion-context']) {
    const m = throws(() => assertNotLive(join(home, '.local', 'state', n, 'x.log'), 'p', liveRoots(home)))
    check(`a2-${n}`, m !== null && m.includes('线上的根'), `~/.local/state/${n} 下面的路径不许用`, m ?? '没拦')
  }
  check('a3', throws(() => assertNotLive(join(home, '.local', 'state', 'other-proxy', 'x'), 'p', liveRoots(home))) === null, '对照：别的名字不算线上的根')

  // b：代理拷贝的环境
  const run = join(T, 'run')
  mkdirSync(run, { recursive: true })
  const base = () => {
    const env = Object.fromEntries(MUST_SWAP.map((k) => [k, join(run, k.toLowerCase())]))
    return { ...env, BILI_ZONE_PORT: String(ZONE_PORT), BILI_STRICT_PORT: '1' }
  }
  check('b1', throws(() => assertProxyEnv(base(), run)) === null, '合规的环境过得去')
  check('b2', throws(() => assertProxyEnv({ ...base(), TRILLION_ZONE_PORT: String(ZONE_PORT) }, run)) === null, 'TRILLION_ZONE_PORT 和 BILI_ZONE_PORT 一样：过')
  let m = throws(() => assertProxyEnv({ ...base(), TRILLION_ZONE_PORT: '18787' }, run))
  check('b3', m !== null && m.includes('TRILLION_ZONE_PORT'), 'TRILLION_ZONE_PORT 和 BILI_ZONE_PORT 不一样：拦', m ?? '没拦')
  m = throws(() => assertProxyEnv({ ...base(), TRILLION_STRICT_PORT: '0' }, run))
  check('b4', m !== null && m.includes('TRILLION_STRICT_PORT'), 'TRILLION_STRICT_PORT 不是 1：拦', m ?? '没拦')
  m = throws(() => assertProxyEnv({ ...base(), TRILLION_LAUNCHER_LANE: 'dsh' }, run))
  check('b5', m !== null && m.includes('TRILLION_LAUNCHER_LANE'), '带着 TRILLION_LAUNCHER_LANE（线上的记号）：拦', m ?? '没拦')
  m = throws(() => assertProxyEnv({ ...base(), TRILLION_CONFIG_FILE: join(T, 'outside.json') }, run))
  check('b6', m !== null && m.includes('TRILLION_CONFIG_FILE'), 'TRILLION_CONFIG_FILE 不在这次跑的目录下面：拦', m ?? '没拦')
  check('b7', throws(() => assertProxyEnv({ ...base(), TRILLION_CONFIG_FILE: join(run, 'cfg', 'trillion-context.json') }, run)) === null, 'TRILLION_CONFIG_FILE 在这次跑的目录下面：过')
} finally {
  try { rmSync(T, { recursive: true, force: true }) } catch { /* */ }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
