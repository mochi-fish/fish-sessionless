// 没配置时（包 README「没配置时」那张表逐项）：不给身份配置、不给插件配置、不是测试副本（正式装的样子），宿主环境全在临时目录里。
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { GROUP, GUEST, OWNER, done, mount, ok, sleep, until } from './_harness.mjs'

const m = await mount({ name: 'smoke', identity: null, test: false })
const st = await m.readStatus()
const id = st.identity ?? {}

// 状态目录：<DSH_HOME>/fish-bridge；桥旁边一个状态文件都不写
ok(m.statusFile === join(m.dsh, 'fish-bridge', 'local-bridge.status.json') && m.exists(m.statusFile), 's1 状态目录缺省是 <DSH_HOME>/fish-bridge')
ok(readdirSync(dirname(m.bridgeFile)).every((f) => !f.startsWith('local-bridge.')), 's2 桥旁边不写状态文件')
ok(id.config?.test === false && id.config?.stateOk === true && (id.config?.keys ?? []).length === 0, 's3 不是测试副本、插件配置没给')

// 主人：没有
ok(id.owner === false && id.file !== 'ok', `s4 没有主人（身份：${id.file}）`)
// 叫法：主人
const C = await import('@mochi-fish/config')
ok(C.DEFAULT_OWNER_NAME === '主人' && id.labelMode === 'fixed', 's5 叫法是写死的缺省（主人）')

// 功能开关：config 列的那些（0.2.0 起 24 个）全关，对应的工具一个都不注册
ok(Array.isArray(id.features) && id.features.length === 0 && C.BRIDGE_FEATURES.length >= 22, `s6 ${C.BRIDGE_FEATURES.length} 个功能开关全关`)
const names = [...m.registered.keys()]
const gated = ['helper', 'sts', 'mc', 'im_review', 'qzone_read', 'qzone_write', 'vrc']
ok(!names.some((n) => gated.includes(n)), `s7 关着的功能不注册工具（注册了：${names.join('、')}）`)

// 门：enforce
ok(String(st.gate?.effective ?? '').startsWith('enforce') && st.gate?.mode === 'enforce', `s8 门是 enforce（${st.gate?.mode} / ${st.gate?.effective} / ${st.gate?.source}）`)

// 防抖：开（10 秒 / 60 秒，开关文件不在）
ok(st.debounce?.ms === 10000 && st.debounce?.maxMs === 60000 && st.debounce?.config === 'default', 's9 防抖缺省开着（10 秒 / 60 秒）')

// QQ 来话一律是别人的：onebot 说是 admin 也不算（没有主人）
const ChatBridge = await m.ChatBridge()
await until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
const ob = new ChatBridge({ admins: [OWNER] })
ob.onSessionEvent()
// 防抖关掉（开关文件，每条现读），一条一轮
const { writeFileSync } = await import('node:fs')
writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
await ob.dispatchFollowup(`private:${OWNER}`, `10:00 某人（QQ ${OWNER}）私聊你，这条编号 1：\n　　在吗`, 'admin', '某人')
await until(() => m.prompts.length >= 1)
const rid = String(m.prompts.at(-1)?.requestId ?? '')
ok(/-m$/.test(rid), `s10 没有主人时 onebot 的 admin 也按别人的话送（${rid.replace(/\d{6,}/g, '#')}）`)
const st2 = await m.readStatus()
ok((st2.groups?.adminNotOwner ?? 0) >= 1, 's11 记了一笔 adminNotOwner')

// 桌面打字（clientTimeZone）算主人：这一轮翻别的群的聊天记录不挡；群里别人引起的一轮挡
m.turn(1, '桌面上打的一句', { kind: 'user', clientTimeZone: 'UTC' })
const deskQh = m.runGuards({ name: 'qq_history', arguments: { chat: `qq:group:${GROUP}` } })
m.endTurn(1)
m.turn(2, `（QQ 群 · qq:group:${GROUP}）\n10:01 阿明（QQ ${GUEST}，成员）在群里@了你，这条编号 2：\n　　在吗`, { kind: 'user', rpcId: `sys-im-qq-${Date.now()}-9-m` })
const grpQh = m.runGuards({ name: 'qq_history', arguments: { chat: 'qq:group:20000002' } })
m.endTurn(2)
ok(deskQh === undefined && grpQh !== undefined, 's12 桌面打字算主人（翻别的群不挡），群友引起的一轮挡')

// 没主人：主动找人、heard、卡片转 QQ 都不触发
await sleep(50)
const st3 = await m.readStatus()
ok((st3.heardBridge?.written ?? 0) === 0 && (globalThis.__fakeOnebot?.sent ?? []).length === 0, 's13 没主人：不记 heard，不往 QQ 发东西')

// 群信箱、时间目录、递旧话、日期注记：开关文件不在 = 关
ok(st3.groupInbox?.on !== true && st3.reldate?.tools !== true && st3.directory?.on !== true, 's14 群信箱、日期注记、时间目录缺省关')

done(m.tmp)
