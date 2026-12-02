// 第 37 条端到端：真加载补丁过的 dsh-memewiki，拿它真的查词结果过一遍桥的 post-execute
// 用法：MEMEWIKI_DIR=<dsh-memewiki 包目录> node case-memewiki-bridge.mjs <local-bridge 副本> <临时目录>   （只拿副本跑）
import { mkdirSync, writeFileSync, rmSync, readFileSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { need } from './_lib/upstream.mjs'
const [pluginPath, tmp] = process.argv.slice(2)
const HERE = dirname(fileURLToPath(import.meta.url))
const MEME = need('MEMEWIKI_DIR') // 补丁过的 dsh-memewiki 包目录（0.1.20-local.1：自动预查默认关、设置页接口先过宿主的连接检查）
// 配置照线上：两个开关都关
const MEME_CONFIG = JSON.stringify({ 自动思考梗: false, 串子开关: false, 串子程度: 50, 提交昵称: '大肥鱼', 联系方式: '' })
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.cards.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home'), HOME = join(tmp, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(HOME, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'memewiki.json'), MEME_CONFIG)
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.HOME = HOME; process.env.USERPROFILE = HOME
globalThis.fetch = async () => { throw new Error('test: no network') }
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

// 1. memewiki 本身（补丁过的那份）
const memeTools = new Map(); const contexts = []
const memeMod = await import(pathToFileURL(join(MEME, 'lib', 'index.js')).href)
memeMod.apply({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  tools: { register: (t) => { memeTools.set(t.name, t); return () => {} } },
  systemPrompt: { context: (c) => { contexts.push(c); return () => {} } },
  webServer: { register: () => () => {} },
  effect: (fn) => fn(), on: () => () => {}, get: () => undefined,
})
const search = memeTools.get('search_meme_wiki')
const hit = await search.execute({ query: 'kskbl' })
const miss = await search.execute({ query: 'qzxv' })
ok(typeof hit === 'string' && hit.startsWith('[梗百科·内置用法]') && hit.includes('康神开播了'), 'm0) 插件原样：查到的结果开头是「接梗规则」')

// 2. 桥（副本）
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => fn(), logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const post = async (exec, result) => {
  const hs = l['tools/post-execute'] ?? []
  const call = (i) => (i >= hs.length ? Promise.resolve({ kind: 'accept' }) : hs[i](exec, result, () => call(i + 1)))
  return call(0)
}
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const cat = { session: { id: 'session-cat', header: { cwd: join(tmp, 'elsewhere') } } }
const asResult = (v) => ({ isError: false, value: v, content: [{ type: 'text', text: v }] })

const d1 = await post({ name: 'search_meme_wiki', arguments: { query: 'kskbl' }, agent: main }, asResult(hit))
const t1 = d1.content?.[0]?.text ?? ''
ok(!t1.includes('梗百科·内置用法') && !t1.includes('先接梗') && t1.includes('康神开播了'), 'a) 她这儿：接梗规则去掉，词条留着')
ok(t1 === hit.slice(hit.indexOf('[梗百科]')), 'a2) 去掉的正好是规则那段（和串子那行的空行），词条一字不动')
const d2 = await post({ name: 'search_meme_wiki', arguments: { query: 'qzxv' }, agent: main }, asResult(miss))
ok(d2.content?.[0]?.text === '词库里没收录「qzxv」。', 'b) 没收录：只留「词库里没收录「…」。」')
const d3 = await post({ name: 'search_meme_wiki', arguments: { query: 'kskbl' }, agent: cat }, asResult(hit))
ok(d3.content === undefined, 'c) 不是她的工作区：不动')
const d4 = await post({ name: 'search_meme_wiki', arguments: { query: 'x' }, agent: main }, asResult('[梗百科·新版用法]\n别的规则\n\n[梗百科]「x」'))
ok(d4.content === undefined, 'd) 规则原文对不上（插件改了字）：原样留着')
const st = JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).memewiki ?? {}
console.log(`INFO status.memewiki（写盘要等下一次 writeStatus）：${JSON.stringify(st)}`)
const empty = await search.execute({ query: '' })
const d5 = await post({ name: 'search_meme_wiki', arguments: { query: '' }, agent: main }, asResult(empty))
ok(d5.content === undefined && empty === '要查什么？给我一个词。', 'e) 空查询那句不动')
const pf = contexts.find((c) => c?.name === 'memewiki:prefetch')
ok(typeof pf?.text === 'function', 'f) 插件的预查上下文注册了（配置里关着，下面看它不注入）')
// 照插件读会话的样子造一段：最后一句是她收到的问梗的话
const sessionWith = (text) => ({ agent: { session: { snapshotEvents: () => [{ type: 'user/message', payload: { source: { kind: 'user' }, parts: [{ type: 'text', text }] } }] } } })
const ASK = '去码头整点薯条是什么梗'
ok(pf.text(sessionWith(ASK)) === '', 'f2) 自动预查关着（模板配置）：她问梗时不往上下文里塞东西')
// 对照：开着时确实会塞（说明上面不是测空了）。配置有 3 秒缓存，把钟拨快
const realNow = Date.now
Date.now = () => realNow() + 10_000
writeFileSync(join(DSH, 'memewiki.json'), '{"自动思考梗": true, "串子开关": false}')
const on = pf.text(sessionWith(ASK))
Date.now = () => realNow() + 20_000
writeFileSync(join(DSH, 'memewiki.json'), MEME_CONFIG)
ok(on.includes('[梗百科]「去码头整点薯条」') && pf.text(sessionWith(ASK)) === '', 'f3) 对照：打开时会塞词条，换回模板配置又不塞了')
Date.now = realNow
process.exit(process.exitCode ?? 0)
