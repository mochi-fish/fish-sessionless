// 压缩代理的目录：trillion-context（billion-context 的 fork）改了名字，旧装法的目录还叫 billion-context。
// 她的路径门和受众堤两个名字都封；给了 DSH_BC_STATE_DIR / DSH_BC_CONFIG_DIR 就只认环境变量。
// 目录要真的在（不在的目录没有东西可护，桥按真路径比）。
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { done, identity, mount, ok, scratch } from './_harness.mjs'

const tmp = scratch('proxy-dirs')
const id = await identity()
const FILE_REASON = '这个文件不对你开放。'
const NAMES = ['trillion-context', 'billion-context']
const makeDirs = (home) => {
  for (const n of [...NAMES, 'other-proxy']) {
    mkdirSync(join(home, '.local', 'state', n, 'sessions'), { recursive: true })
    mkdirSync(join(home, '.config', n), { recursive: true })
  }
}

{
  const m = await mount({ tmp: join(tmp, 'a'), identity: id })
  makeDirs(m.home)
  const state = (n) => join(m.home, '.local', 'state', n, 'sessions', 'x.json')
  const conf = (n) => join(m.home, '.config', n, `${n}.json`)
  for (const n of NAMES) {
    ok(m.runGuards({ name: 'read', arguments: { file_path: state(n) } }) === FILE_REASON, `p1 她读不了 ~/.local/state/${n} 里的文件`)
    ok(m.runGuards({ name: 'write', arguments: { file_path: state(n), content: 'x' } }) === FILE_REASON, `p2 她写不了 ~/.local/state/${n} 里的文件`)
    ok(m.runGuards({ name: 'powershell', arguments: { command: `Get-Content ~/.config/${n}/${n}.json` } }) === FILE_REASON, `p3 命令行里带 ${n} 的一律不开`)
    ok(m.runGuards({ name: 'powershell', arguments: { command: `cat ~/.config/${n.toUpperCase()}/x` } }) === FILE_REASON, `p4 ${n} 不分大小写`)
  }
  const other = m.runGuards({ name: 'read', arguments: { file_path: join(m.home, '.local', 'state', 'other-proxy', 'sessions', 'x.json') } })
  ok(other === undefined, `p5 对照：别的名字的状态目录不归这两道管（${other}）`)

  // 群里那一轮（有别人的话）：配置目录读写都不开
  const group = { session: { id: 'onebot-group-987654321', header: { cwd: m.fishHome } }, ctx: { tools: {}, on: () => {} } }
  for (const n of NAMES) {
    const r = m.runGuards({ agent: group, name: 'read', arguments: { file_path: conf(n) } })
    ok(typeof r === 'string' && r.includes('这个目录不开'), `p6 群那一轮读不了 ~/.config/${n}（${r}）`)
    const w = m.runGuards({ agent: group, name: 'write', arguments: { file_path: conf(n), content: '{}' } })
    ok(typeof w === 'string' && w.includes('不改你家目录和配置里的文件'), `p7 群那一轮改不了 ~/.config/${n}（${w}）`)
  }
  const oc = m.runGuards({ agent: group, name: 'read', arguments: { file_path: join(m.home, '.config', 'other-proxy', 'x.json') } })
  ok(oc === undefined, `p7b 对照：群那一轮读别的名字的配置目录不归这道管（${oc}）`)
}

// 环境变量给了就只认它：缺省的两个名字不再按路径封（命令行按名字封照旧）
{
  const t = join(tmp, 'b')
  const bcState = join(t, 'bc-state')
  mkdirSync(bcState, { recursive: true })
  const m = await mount({ tmp: t, identity: id, env: { DSH_BC_STATE_DIR: bcState } })
  try {
    makeDirs(m.home)
    ok(m.runGuards({ name: 'read', arguments: { file_path: join(bcState, 'x.json') } }) === FILE_REASON, 'p8 DSH_BC_STATE_DIR 指的目录她读不了')
    const r = m.runGuards({ name: 'read', arguments: { file_path: join(m.home, '.local', 'state', 'trillion-context', 'sessions', 'x.json') } })
    ok(r === undefined, `p9 给了 DSH_BC_STATE_DIR，缺省的 ~/.local/state/trillion-context 不按路径封（${r}）`)
    ok(m.runGuards({ name: 'powershell', arguments: { command: 'type %USERPROFILE%\\.local\\state\\trillion-context\\x' } }) === FILE_REASON, 'p10 命令行按名字封照旧')
  } finally {
    delete process.env.DSH_BC_STATE_DIR
  }
}

done(tmp)
