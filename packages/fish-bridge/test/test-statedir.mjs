// 状态目录（见 docs/zh/bridge/operations.md「状态目录」）：解出来在任何 node_modules 下面就不起（apply 什么都不挂、什么都不写）；插件配置的 stateDir 认绝对路径和 ~ 开头的；
// 认不了的键记在 status.identity.config.bad。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LABEL, OWNER, done, identity, mount, ok, scratch, until } from './_harness.mjs'

const tmp = scratch('statedir')
const id = await identity()

// 1) 测试副本装在 node_modules 里：状态目录就是桥旁边 = 在 node_modules 下面 → 不起
{
  const m = await mount({ tmp: join(tmp, 'a'), identity: id, bridgeAt: 'prof/node_modules/@mochi-fish/fish-bridge/dist/fish-bridge.mjs' })
  const hooks = Object.values(m.listeners).reduce((n, a) => n + a.length, 0)
  ok(hooks === 0 && m.guards.length === 0 && m.registered.size === 0, `n1 状态目录在 node_modules 下面：一个钩子都不挂（${hooks}）`)
  ok(readdirSync(dirname(m.bridgeFile)).every((f) => f === 'fish-bridge.mjs'), 'n2 node_modules 里一个文件都不写')
}

// 2) 插件配置的 stateDir 指到 node_modules 下面 → 一样不起
{
  const t = join(tmp, 'b')
  mkdirSync(t, { recursive: true })
  const bad = join(t, 'x', 'node_modules', 'state')
  const m = await mount({ tmp: t, identity: id, test: false, config: { stateDir: bad } })
  const hooks = Object.values(m.listeners).reduce((n, a) => n + a.length, 0)
  ok(hooks === 0 && !existsSync(bad), 'n3 配置的 stateDir 在 node_modules 下面：不起、不建目录')
}

// 3) 配置的 stateDir：~ 开头按家目录展开；相对路径不认（照缺省走），记在 bad 里
{
  const t = join(tmp, 'c')
  mkdirSync(t, { recursive: true })
  const m = await mount({ tmp: t, identity: id, test: false, config: { stateDir: '~/fb-state', fishHome: 'relative/home', identityFile: join(t, 'identity.json'), extra: 1 } })
  const want = join(m.home, 'fb-state', 'local-bridge.status.json')
  const st = await m.readStatus()
  ok(existsSync(want), 'n4 stateDir 写 ~/… 按家目录展开')
  ok(JSON.stringify(st.identity?.config?.bad) === JSON.stringify(['fishHome']) && st.identity?.config?.unknown === 1, `n5 认不了的键记在 bad / unknown（${JSON.stringify(st.identity?.config)}）`)
  ok(st.identity?.file === 'ok' && st.identity?.owner === true, 'n6 配置的 identityFile 读进来了')
}

// 4) 测试副本（FISH_BRIDGE_TEST=1）的状态写在桥旁边，文件名保留 local-bridge. 前缀
{
  const m = await mount({ tmp: join(tmp, 'd'), identity: id })
  await m.readStatus()
  ok(existsSync(join(dirname(m.bridgeFile), 'local-bridge.status.json')), 'n7 测试副本：状态文件在桥旁边（local-bridge.status.json）')
  // 状态目录在她的路径门里：她的文件工具读不了
  const r = m.runGuards({ name: 'read', arguments: { file_path: join(m.stateDir, 'local-bridge.status.json') } })
  ok(r !== undefined, 'n8 她读不了状态目录里的文件')
}

// 5) stateDir 指到旧桥原来的目录（换桥时状态接得上）：文件名照旧是 local-bridge.*.json，原来写下的开关和状态照读
{
  const t = join(tmp, 'e')
  mkdirSync(t, { recursive: true })
  const old = join(t, 'old-bridge-dir')
  mkdirSync(old, { recursive: true })
  writeFileSync(join(old, 'local-bridge.group-name.json'), '{"on": true, "peek": true}')
  writeFileSync(join(old, 'local-bridge.debounce.json'), '{"ms": 0}')
  writeFileSync(join(old, 'local-bridge.helper.json'), JSON.stringify({ wsId: 'ws-1', sessionId: 'helper-1', createdAt: '2026-01-01T00:00:00.000Z', model: null, last: 'cat' }))
  const m = await mount({ tmp: t, identity: id, test: false, config: { stateDir: old } })
  const st = await m.readStatus()
  ok(existsSync(join(old, 'local-bridge.status.json')), 'n9 状态写回原来的目录、原来的文件名')
  ok(st.groups?.nameTrigger === true && st.groups?.peekTrigger === true, 'n10 原来的 local-bridge.group-name.json 照认')
  // 防抖的开关每条消息现读：{"ms":0} 时主人的一条私聊马上送成一轮（缺省要静 10 秒）
  const ChatBridge = await m.ChatBridge()
  await until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  const ob = new ChatBridge({ groups: [] })
  ob.onSessionEvent()
  await ob.dispatchFollowup(`private:${OWNER}`, '在吗', 'admin', LABEL)
  ok(await until(() => m.prompts.length >= 1, 3000), 'n11 原来的 local-bridge.debounce.json 照认（{"ms":0}：马上送到）')
  const h = JSON.parse(readFileSync(join(old, 'local-bridge.helper.json'), 'utf8'))
  ok(h.sessionId === 'helper-1' && h.last === 'cat', 'n12 旧的 helper.json 没有被改写（旧值 cat 读成主人，下次写时才写 owner）')
}

done(tmp)
