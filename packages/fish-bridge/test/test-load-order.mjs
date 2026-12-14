// 桥排在所有插件前面加载（DSH 的加载顺序不能声明）：桥 apply 的时候 dsh-onebot-qq 还没被宿主载入、
// 它的 ChatBridge 一个实例都没有、webServer 这类服务还没人提供；之后宿主才载入它们。桥对它们都是晚绑定，照样要接上。
// onebot 装成 pnpm 那种链接（node_modules 里是指向 store 的 junction），宿主从 store 的真路径载入：模块还是同一份。
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { OWNER, done, identity, mount, ok, scratch, until, writeFakeOnebot } from './_harness.mjs'

const tmp = scratch('order')
// 假 onebot 先放进 store，profile 的 node_modules 里只放一个 junction
const store = join(tmp, 'store', 'dsh-onebot-qq@0.0.0')
const storeLib = writeFakeOnebot(join(tmp, 'store-home'))
const { cpSync } = await import('node:fs')
mkdirSync(store, { recursive: true })
cpSync(join(storeLib, '..'), store, { recursive: true })
// 宿主载入插件的入口：import ./bridge.js、建一个 ChatBridge，消息来了调 dispatchFollowup
writeFileSync(join(store, 'lib', 'index.js'), [
  "import { ChatBridge } from './bridge.js'",
  'export function apply () { const b = new ChatBridge({ admins: [] }); b.onSessionEvent(); return b }',
].join('\n'))
const nm = join(tmp, 'dsh', 'profiles', 'desktop', 'node_modules')
mkdirSync(nm, { recursive: true })
symlinkSync(store, join(nm, 'dsh-onebot-qq'), 'junction')

const m = await mount({ tmp, identity: await identity({ features: { teach: true } }), onebot: false })
writeFileSync(join(m.stateDir, 'local-bridge.debounce.json'), '{"ms":0}')
const st0 = await m.readStatus()
ok(st0.router?.qq !== 'failed', 'o1 桥先 apply：接 onebot 没报错')

// 现在宿主才载入 onebot（从 store 的真路径）
const onebot = await import(pathToFileURL(join(store, 'lib', 'index.js')).href)
const inst = onebot.apply()
await until(() => Object.getPrototypeOf(inst).dispatchFollowup.toString().includes('lbAdminRole'))
ok(Object.getPrototypeOf(inst).dispatchFollowup.toString().includes('lbAdminRole'), 'o2 后载入的 onebot（经 junction 的同一份模块）的 ChatBridge 已经接上')
await inst.dispatchFollowup(`private:${OWNER}`, `10:00 某人（QQ ${OWNER}）私聊你，这条编号 1：\n　　在吗`, 'admin', '某人')
await until(() => m.prompts.length >= 1)
ok(/^sys-im-qq-\d+-\d+-a$/.test(String(m.prompts.at(-1)?.requestId ?? '')), 'o3 后建的实例来的消息照样经桥送进她的会话')
ok((globalThis.__fakeOnebot?.fellBack ?? []).length === 0, 'o4 没有退回 onebot 自己的旧会话')

// 她的会话后建（agent/created 在桥之后）：桥的工具照样注册到她身上
ok(m.registered.has('im_send') && m.registered.has('im_review'), 'o5 她的会话后建：im_send、im_review 注册上了')

// 别的插件后注册的工具：桥的 guard 照样管（guard 按工具名判，不看注册先后）
const r = m.runGuards({ name: 'read', arguments: { file_path: join(m.stateDir, 'local-bridge.status.json') } })
ok(r !== undefined, 'o6 后注册的文件工具读状态目录：照样挡')

// webServer 后到：面板接口照样挂
const routes = []
m.provide('webServer', { webServer: { register: (x) => { routes.push(x); return () => {} } }, effect: (fn) => fn() })
ok(routes.length === 1 && routes[0].path === '/api/fish-bridge/teach', 'o7 webServer 后到：面板接口挂上')

// dsh-fish、dsh-meme 都没装：桥照样起，状态里不报错
const st1 = await m.readStatus()
ok(st1.identity?.file === 'ok' && st1.router?.qq !== 'failed', 'o8 dsh-fish、dsh-meme 没装：照样起')

// 新建或接管主会话时 agent/created 先到，dsh-fish 稍后才把新 id 写进 home.json。
const installed = []
const fresh = {
  session: { id: 'session-fresh', header: { cwd: m.fishHome } },
  ctx: {
    tools: { ...m.mainAgent.ctx.tools, register: t => installed.push(t.name) },
    systemPrompt: { context: c => installed.push(c.name) },
  },
}
for (const fn of m.listeners['agent/created']) await fn({ agent: fresh })
m.emit('turn/start', { turn: 1 }, fresh)
ok(!installed.includes('im_send') && !installed.includes('local-bridge:fact-map'), 'o9 同屋另一条会话不能凭目录取得主会话的工具和目录')
writeFileSync(join(m.fishRoot, 'home.json'), JSON.stringify({ sessionId: fresh.session.id }))
m.emit('turn/start', { turn: 2 }, fresh)
m.emit('turn/start', { turn: 3 }, fresh)
ok(['im_send', 'im_review', 'local-bridge:fact-map'].every(name => installed.filter(t => t === name).length === 1), 'o10 首次唤醒就补齐工具与事实目录，后续轮不重复注册')

done(tmp)
