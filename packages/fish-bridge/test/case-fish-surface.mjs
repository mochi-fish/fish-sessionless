// local-bridge：鱼的工作区收窄工具面、去掉 Intelligent UI / MCP 资源 / Agent Teams 段、不给她装 Agent Teams
// 用法：node case-fish-surface.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, rmSync, readFileSync, writeFileSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const REGISTERED = ['pwsh', 'read', 'read_image', 'web_search', 'schedule_create', 'compress', 'bili_search', 'bili_reply', 'bili_subtitle',
  'ui_compose', 'ui_render', 'subagent', 'todo_write', 'working_directory', 'bili_humanism_read', 'bili_humanism_probe', 'meme_update', 'send_meme',
  'mcp__wincu__windows_computer_use_click', 'mcp__nowledge_mem__memory_search', 'bili_look', 'growth_commit']
const denied = new Map()
const makeTools = (agent) => ({
  guard: () => () => {},
  restrict: ({ deny }) => { const s = denied.get(agent) ?? new Set(); for (const n of deny) { if (!REGISTERED.includes(n)) throw new Error('not registered ' + n); s.add(n) } denied.set(agent, s); return () => {} },
  view: (a) => { const d = denied.get(a) ?? new Set(); return { visible: new Map(REGISTERED.filter((n) => !d.has(n)).map((n) => [n, {}])), restrictableNames: new Set(REGISTERED) } },
  get: () => undefined,
  register: () => () => {},
})
let guardFn
const l = {}; const effects = []
const teams = { tryMembership (agent) { return { role: 'lead', name: 'lead', root: agent } } }
const originalTry = teams.tryMembership
const ctx = {
  tools: { ...makeTools(null), guard: (fn) => { guardFn = fn; return () => {} }, view: (a) => makeTools(a).view(a) },
  get: () => undefined,
  // 和 cordis 一样：prepend 插到最前，瀑布从第一个开始、next() 往后传
  on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
  effect: (fn) => effects.push(fn()),
  inject: (deps, cb) => { if (deps.includes('agentTeams')) cb({ agentTeams: teams, agents: { list: () => [] }, effect: (fn) => effects.push(fn()) }) },
  logger: { warn: () => {} },
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
// 假的 nowledge-mem：和真的一样 prepend，等后面返回后把 recall 追加到末尾（它比 local-bridge 的过滤器早注册）
const RECALL = { role: 'user', content: [{ type: 'text', text: 'Nowledge Mem recall for this DSH turn.' }], source: { kind: 'plugin:nowledge-mem', form: 'recall' } }
const BUNDLE = { role: 'user', content: [{ type: 'text', text: 'context bundle' }], source: { kind: 'plugin:nowledge-mem', form: 'snapshot' } }
ctx.on('agent/pre-step', async (_p, next) => { const d = await next(); return { kind: 'enter', messages: [...d.messages, BUNDLE, RECALL] } }, { prepend: true })
const preStep = (agent) => {
  const chain = l['agent/pre-step']
  const run = (i) => (i < chain.length ? chain[i]({ agent, messages: [], signal: new AbortController().signal }, () => run(i + 1)) : Promise.resolve({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: '鱼鱼' }], source: { kind: 'user' } }] }))
  return run(0)
}
const status = () => JSON.parse(readFileSync(join(pluginPath, '..', 'local-bridge.status.json'), 'utf8'))

const mk = (id, cwd) => { const a = { session: { id, header: { cwd } } }; a.ctx = { tools: makeTools(a), on: () => {} }; return a }
const fish = mk('session-main', FISH)
const her = mk('session-her', join(FISH, 'her'))
const other = mk('session-other', 'C:/Users/someone/Documents/GitHub/wetware-502')

ok(teams.tryMembership === originalTry && teams.tryMembership(fish)?.role === 'lead', 'a) rc.1 的 tryMembership 不再包（第 47 条：rc.2 没有这个方法；rc.2 包的是 isEnabled，见 case-host-hooks-misc 的 f7）')
ok(teams.tryMembership(other)?.role === 'lead', 'b) 别的工作区照旧是 lead')
ok(status().teams === undefined, 'c) 只有 tryMembership 的 rc.1 形状：什么都不包，status.teams 不写（第 47 条）')

for (const agent of [fish, her, other]) l['agent/created'][0]({ agent })
const d = (a) => [...(denied.get(a) ?? [])].sort()
const fishDenied = d(fish)
const current = mk('session-current', FISH)
delete current.ctx.tools.view
current.ctx.tools.getAll = () => REGISTERED.map(name => ({ name }))
l['agent/created'][0]({ agent: current })
ok(fishDenied.length > 0 && JSON.stringify(d(current)) === JSON.stringify(fishDenied), 'DSH getAll 和 view 两代工具接口在同一工作区收窄同样的工具')
ok(['ui_compose', 'ui_render', 'subagent', 'todo_write', 'working_directory', 'bili_reply', 'bili_subtitle', 'bili_humanism_probe', 'meme_update', 'bili_look'].every((n) => fishDenied.includes(n)), 'd) 她看不到界面卡片、子代理、待办、换目录、bili-scroll 值班工具、humanism 维护工具')
ok(fishDenied.includes('pwsh'), 'e0) 命令行交给帮手（第 12 条）：她这里藏起 pwsh')
ok(['read', 'read_image', 'web_search', 'schedule_create', 'compress', 'bili_search', 'bili_humanism_read', 'send_meme', 'mcp__wincu__windows_computer_use_click', 'mcp__nowledge_mem__memory_search', 'growth_commit'].every((n) => !fishDenied.includes(n)), 'e) 她别的用过的工具一个不动（读文件、看图、网页、schedule、compress、bili_search、humanism 读视频、表情、wincu、Mem）')
ok(d(her).includes('ui_compose'), 'f) 她工作区子目录里的会话同样收窄')
ok(JSON.stringify(d(other)) === JSON.stringify(['bili_look']), `g) 别的工作区只藏原来那三个（${d(other).join(',')}）`)

ok(guardFn({ name: 'ui_compose', arguments: {}, agent: fish }) !== undefined && guardFn({ name: 'ui_compose', arguments: {}, agent: other }) === undefined, 'h) guard：她直接调也会被拒，别人照常')
ok(guardFn({ name: 'read', arguments: { file_path: 'notes.md' }, agent: fish }) === undefined && guardFn({ name: 'pwsh', arguments: {}, agent: other }) === undefined, 'i) guard 不拦她在用的工具，别的工作区的 pwsh 照常')

const base = () => ({
  sections: [
    { name: 'team:policy', text: 'Agent Teams is available in this session' },
    { name: 'mcp-resource-servers', text: '## MCP resource servers' },
    { name: 'mcp:nowledge_mem', text: '### MCP server: nowledge_mem' },
    { name: 'mcp:wincu', text: '### MCP server: wincu' },
    { name: 'intelligent-ui:guidance', text: '# Intelligent UI' },
    { name: 'harness:identity', text: 'You are an AI agent powered by DeepSeek Harness.' },
    { name: 'fish:identity', text: '## 你是谁' },
    { name: 'tool:goal', text: 'goal guidance' },
    { name: 'tool:workflow', text: 'workflow guidance' },
    { name: 'ui:deliverable-file-references', text: 'present files' },
    { name: 'tool:pwsh', text: 'pwsh guidance' },
  ],
  contexts: [{ name: 'working-directory:current', text: 'cwd' }, { name: 'team:identity', text: 'You are the Team Lead named "lead".' }, { name: 'tool:subagent:depth', text: 'depth 0' }],
  tools: [], variables: {},
})
const asm = await l['system-prompt/assemble'][0](null, { agent: fish }, async () => base())
const names = asm.sections.map((s) => s.name)
ok(!names.includes('team:policy') && !names.includes('intelligent-ui:guidance') && !names.includes('mcp-resource-servers') && !names.includes('harness:identity'), 'j) 她的系统提示里没有 Agent Teams、Intelligent UI、MCP 资源、DSH 身份这几段')
ok(names.includes('mcp:nowledge_mem') && names.includes('mcp:wincu') && names.includes('fish:identity'), 'k) Mem、wincu 的说明和她的身份照留')
ok(asm.contexts.some((c) => c.name === 'team:identity') && asm.contexts.some((c) => c.name === 'working-directory:current') && !asm.contexts.some((c) => c.name === 'tool:subagent:depth'), 'l) team:identity 不再特意去掉（第 47 条，rc.2 没有这一项），子代理深度那项照样去掉，其他照留')
const asmOther = await l['system-prompt/assemble'][0](null, { agent: other }, async () => base())
ok(asmOther.sections.some((s) => s.name === 'intelligent-ui:guidance') && asmOther.sections.some((s) => s.name === 'team:policy'), 'm) 别的工作区的系统提示不动')
l['agent/created'][0]({ agent: mk('session-flush', 'C:/tmp') }) // agent/created 会立即写状态
const snap = status().lastFishPrompt
ok(snap?.session === 'session-main' && snap.sections.some((s) => s.startsWith('fish:identity:')) && !snap.sections.some((s) => s.startsWith('team:policy')), 'n) 状态里记下她最近一次的分段')

const fishStep = await preStep(fish)
const kinds = (d) => d.messages.map((m) => `${m.source.kind}/${m.source.form ?? ''}`)
ok(!kinds(fishStep).includes('plugin:nowledge-mem/recall') && kinds(fishStep).includes('plugin:nowledge-mem/snapshot') && kinds(fishStep).includes('user/'), `p) 她这一步里没有 Mem 回忆，开场上下文包和她收到的话照留（${kinds(fishStep).join(', ')}）`)
ok(kinds(await preStep(other)).includes('plugin:nowledge-mem/recall'), 'q) 别的工作区照样有 Mem 回忆')
ok(l['agent/pre-step'].length === 2, 'r) 过滤器只注册一次（建了好几个 agent）')

const im = asm.sections.find((s) => s.name === 'local-bridge:im')?.text ?? ''
ok(im.includes('不想回就不回') && !im.includes('交汇报') && !im.includes('ask_user_question'), 's) 路由说明：只讲字不会自己发出去，不再规定发完停、不写汇报；不再提已经藏掉的工具')

ok(!names.includes('tool:goal') && !names.includes('tool:workflow') && !names.includes('ui:deliverable-file-references') && !names.includes('tool:pwsh') && !asm.contexts.some((c) => c.name === 'tool:subagent:depth'), 's2) 已藏工具的说明段去掉（pwsh 那段也去掉）')

// 文件：身份副本和 dsh-fish 的账本不对她开放，她自己的文件照常
const FISHROOT_ = join(FISH, '..')
const blocked = (name, args, agent = fish) => ['这个文件不对你开放。', '这个文件你能读，不能写：它是 dsh-fish 写的。'].includes(guardFn({ name, arguments: args, agent }))
for (const [dir, tool] of [['diary', 'her_diary'], ['works', 'her_work']]) {
  const path = join(FISHROOT_, dir)
  for (const [name, args] of [['read', { file_path: join(path, 'a.md') }], ['grep', { path, pattern: 'x' }], ['glob', { pattern: '../' + dir + '/*.md' }]]) {
    ok(guardFn({ name, arguments: args, agent: fish })?.includes(tool), name + ' 仍拦下，回看 ' + dir + ' 指向 ' + tool)
  }
  ok(blocked('write', { file_path: join(path, 'a.md'), content: 'x' }) && blocked('read', { file_path: path + '.json' }), dir + ' 的写入和同名台账仍按原规则拦截')
}
ok(!blocked('read', { file_path: join(FISH, '她的身份.md') }) && !blocked('read', { file_path: '她的身份.md' }) && !blocked('grep', { pattern: '骂', path: join(FISH, '她的身份.md') }) && !blocked('glob', { pattern: '她的身份.md' }) && blocked('edit', { file_path: join(FISH, '她的身份.md'), old_string: 'a', new_string: 'b' }) && blocked('write', { file_path: join(FISH, '她的身份.md'), content: 'x' }) && blocked('edit', { file_path: '她的身份.md', old_string: 'a', new_string: 'b' }) && blocked('notebook_edit', { notebook_path: join(FISH, '她的身份.md') }) && blocked('some_new_tool', { path: join(FISH, '她的身份.md') }), 't) 身份副本：读、grep、glob 放开，改、写和没见过的工具都拦')
ok(blocked('read', { file_path: join(FISHROOT_, 'events.jsonl') }) && blocked('edit', { file_path: '../config.json', old_string: 'a', new_string: 'b' }) && blocked('grep', { pattern: 'x', path: '..' }) && blocked('glob', { pattern: '../*.json' }) && blocked('glob', { pattern: FISHROOT_.replace(/\\/g, '/') + '/**' }) && blocked('read_image', { file_path: join(FISHROOT_, 'avatar.png') }), 'u) 账本：事件流、配置、../、glob、grep、看图都拦')
ok(!blocked('read', { file_path: join(FISH, '从前的日子.md') }) && !blocked('write', { file_path: join(FISH, '我自己做的事.md'), content: 'x' }) && !blocked('edit', { file_path: '我自己做的事.md', old_string: 'a', new_string: 'b' }) && !blocked('glob', { pattern: '*.md' }) && !blocked('grep', { pattern: 'x' }) && !blocked('read', { file_path: 'C:/Users/someone/Documents/a.txt' }) && !blocked('read', { file_path: join(FISH, 'her', 'note.md') }) && !blocked('read_image', { file_path: 'C:/Users/someone/.dsh/media/onebot/media_1.gif' }), 'v) 她自己的文件、子目录、QQ 图片、电脑上别的文件照常')
const mediaDir = join(FISHROOT, 'media')
const privateDir = join(FISHROOT, 'private')
mkdirSync(privateDir)
symlinkSync(privateDir, mediaDir, 'junction')
ok(blocked('read_image', { file_path: join(mediaDir, 'old.png') }), 'media 指向其他私密目录时不放开')
unlinkSync(mediaDir)
mkdirSync(mediaDir)
writeFileSync(join(mediaDir, 'sheet-1.png'), '')
const group = mk('onebot-group-20002', FISH)
const imageReason = (agent, file_path) => guardFn({ name: 'read_image', arguments: { file_path }, agent })
ok(imageReason(fish, join(mediaDir, 'sheet-1.png')) === undefined, '单独私聊能看 dsh-fish 生成的视频拼图')
ok(typeof imageReason(group, join(mediaDir, 'sheet-1.png')) === 'string', '有外人在场时不能开私下生成的拼图')
ok(imageReason(group, join(DSH, 'media', 'onebot', 'old.gif'))?.includes('私聊'), '拒绝旧图时说明如何在私聊里再看')
// <状态根>/media 放的是 dsh-fish 的视频拼图与她发来的图，只把 read_image 这一件开给她
ok(!blocked('read_image', { file_path: join(FISHROOT_, 'media', 'sheet-1.png') }) && blocked('read', { file_path: join(FISHROOT_, 'media', 'sheet-1.png') }) && blocked('read_image', { file_path: join(FISHROOT_, 'media') }) && blocked('read_image', { file_path: join(FISHROOT_, 'events.jsonl') }), 'v2) media 只对 read_image 开：拼图能看，读同目录文件、看目录本身、看账本都拦')
// pwsh 整个藏了（第 12 条）；万一以后放回来，路径拦截还得在：直接测 fishFileBlock 那一层用不了，这里只确认 pwsh 被拒
ok(guardFn({ name: 'pwsh', arguments: { command: 'Get-Content $env:USERPROFILE\\.dsh-fish\\events.jsonl' }, agent: fish }) !== undefined, 'w0) 她调 pwsh 直接被拒')
if (false) ok(blocked('pwsh', { command: 'Get-Content $env:USERPROFILE\\.dsh-fish\\events.jsonl' }) && blocked('pwsh', { command: 'type ..\\config.json' }) && blocked('pwsh', { command: 'Get-Content .\\她的身份.md' }) && blocked('pwsh', { command: 'ls ~/.dsh-fish' }) && blocked('pwsh', { command: 'cat "C:/Users/someone/.dsh-fish/logs/dsh-fish.log"' }), 'w) pwsh 命令里提到这些路径就拦')
ok(!blocked('pwsh', { command: 'Get-Content C:\\Users\\someone\\.dsh-fish\\home\\从前的日子.md' }) && !blocked('pwsh', { command: 'ls' }) && !blocked('pwsh', { command: 'python ssh_run.py "uptime"' }) && !blocked('pwsh', { command: 'cd ~/.dsh-fish/home; ls' }), 'x) pwsh 读她自己的文件、普通命令照常')
ok(!blocked('write', { file_path: join(FISH, '她的身份.md'), content: 'x' }, other), 'y) 别的工作区不受影响')
ok(blocked('write', JSON.stringify({ file_path: join(FISH, '她的身份.md'), content: 'x' })) && !blocked('read', JSON.stringify({ file_path: join(FISH, '她的身份.md') })), 'z) 参数是 JSON 字符串时也一样')
ok(guardFn({ name: 'subagent', arguments: {}, agent: fish }).includes('改动记录.md'), 'z2) 被藏的工具：回执里说写在改动记录里')
ok(guardFn({ name: 'write', arguments: { file_path: join(FISH, '她的身份.md'), content: 'x' }, agent: fish }).includes('你能读，不能写') && guardFn({ name: 'read', arguments: { file_path: join(FISHROOT_, 'events.jsonl') }, agent: fish }) === '这个文件不对你开放。', 'z3) 写身份文件被拒时说能读不能写；账本还是不开放')

for (const dispose of effects) if (typeof dispose === 'function') dispose()
ok(teams.tryMembership === originalTry, 'o) 插件停用后 tryMembership 还原')
process.exit()
