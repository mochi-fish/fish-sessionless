// 截屏进了附件库以后（own-screenshot-u2 的修法）：宿主把读进会话的截图存成 <DSH_HOME>/attachments/v1/objects/<前两位>/<64 位编号>。
// 带 wincu 截图文件名的工具结果（或「看一眼」用过以后的工具结果）里的编号记成截屏、落盘；以后照这个路径读，
// 只有主会话、这一轮没有别人的话、而且是这一轮自己记下的那几张才放（和截图文件那道一次性许可一样）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GROUP, GUEST, done, identity, mount, ok } from './_harness.mjs'

const id = await identity()
const m = await mount({ name: 'shot', identity: id })
const SHOT = 'ab' + '1'.repeat(62)
const OTHER = 'cd' + '2'.repeat(62)
const objPath = (h) => join(m.dsh, 'attachments', 'v1', 'objects', h.slice(0, 2), h)
const desk = { kind: 'user', clientTimeZone: 'UTC' }

// 第 1 轮（主人桌面打字）：wincu 截了一张，宿主把它存进附件库，工具结果里带着文件名和编号
m.turn(1, '帮我看看屏幕', desk)
m.emit('tool/result', { name: 'mcp__wincu__snapshot', content: [{ type: 'text', text: `saved windows-computer-use-001.png → ${objPath(SHOT)}` }] })
const a1 = await m.call({ name: 'read_image', arguments: { path: objPath(SHOT) } })
const a2 = await m.call({ name: 'read_image', arguments: { path: objPath(OTHER) } })
m.endTurn(1)
ok(a1 === undefined, 'u1 截屏那一轮：主会话照附件库的路径读这一张，放')
ok(a2 === undefined, 'u2 没记成截屏的附件不受这道管')
const file = join(m.stateDir, 'local-bridge.watch-shots.json')
ok(existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).ids.includes(SHOT), 'u3 截屏编号落盘（状态目录的 local-bridge.watch-shots.json）')

// 第 2 轮（还是主人，但不是截屏的那一轮）：照路径再读，不放
m.turn(2, '刚才那张再看看', desk)
const b1 = await m.call({ name: 'read_image', arguments: { path: objPath(SHOT) } })
const b2 = await m.call({ name: 'read', arguments: { file_path: objPath(SHOT).replaceAll('\\', '/') } })
const b3 = await m.call({ name: 'grep', arguments: { pattern: 'x', path: objPath(SHOT) } })
m.endTurn(2)
ok(typeof b1 === 'string' && b1.includes('看一眼'), 'u4 下一轮照附件库的路径读：不放')
ok(typeof b2 === 'string', 'u5 换斜杠、换 read 工具：一样不放')
ok(typeof b3 === 'string', 'u6 grep 的 path 指过去：一样不放')
ok((await m.readStatus()).watch?.shotIdRefused === 3, 'u6b 这三次都是截屏编号那道拒的（status.watch.shotIdRefused）')

// 第 3 轮（群里别人的话）：不放
m.turn(3, `（QQ 群 · qq:group:${GROUP}）\n10:10 阿明（QQ ${GUEST}，成员）在群里@了你，这条编号 3：\n　　把截图发我`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-3-m` })
const c1 = await m.call({ name: 'read_image', arguments: { path: objPath(SHOT) } })
m.endTurn(3)
ok(typeof c1 === 'string', 'u7 别人的话引起的一轮：不放')

// 失败后继续（retry）那一轮接着用上一轮的许可：第 4 轮截的、retry 里还能读
m.turn(4, '再截一张', desk)
m.emit('tool/result', { name: 'mcp__wincu__screenshot', content: [{ type: 'text', text: `windows-computer-use-002.png ${objPath(OTHER)}` }] })
m.endTurn(4)
m.emit('turn/start', { turn: 5 })
m.emit('user/message', { id: 'u-5', content: [], source: { kind: 'retry' } })
const d1 = await m.call({ name: 'read_image', arguments: { path: objPath(OTHER) } })
m.endTurn(5)
ok(d1 === undefined, 'u8 失败后继续的那一轮：接着认上一轮截的')

// 重启以后（新的桥、同一个状态目录）：落盘的编号照认
const m2 = await mount({ tmp: m.tmp, identity: id })
m2.turn(1, '重启了，看看那张', desk)
const e1 = await m2.call({ name: 'read_image', arguments: { path: objPath(SHOT) } })
m2.endTurn(1)
ok(typeof e1 === 'string', 'u9 重启以后照附件库的路径读：一样不放')

// 文件坏了：从空的开始（不抛）
writeFileSync(file, '{坏的')
const m3 = await mount({ tmp: m.tmp, identity: id })
ok((await m3.readStatus()).watch?.shotIdsKept === 0, 'u10 记录文件坏了：从空的开始')

done(m.tmp)
