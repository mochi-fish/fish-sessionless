// 第 55 条：兔在 QQ 上的话一进来马上看 heard 写没写。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { need } from './_lib/upstream.mjs'
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 48 条：兔在 QQ 上的话（-a）送到以后，桥用 dsh-fish 自己的模块洗好正文、写一条 heard。
// 用法：FISH_DIR=<dsh-fish 包目录> ONEBOT_LIB=<onebot 的 lib 目录> node case-heard-gate.mjs <local-bridge 副本> <临时目录>
//   dsh-fish 的 lib 拷进临时目录用，onebot 只读 import；平常经 test-bridge-suite.mjs 跑，两样它都给
//   REAL_SESSION=<一份会话日志 session.v4.jsonl.zstd 的拷贝>：多跑一组只出计数的核对（不打印正文）
// 只拿副本跑：开头删掉副本旁边的 local-bridge.*.json。onebot 用真的入站代码（InboundPipeline、cq、media、connection），ChatBridge 是假的；
// dsh-fish 用真的 hear / store / derive / settings，事件流在临时目录里。不出网（DNS、fetch 都是假的；照规矩套离线挡板跑）。
// 另有：a26–a34（信封上的号、图和字同一行）、c3b（adminUsers 里另一个号）、n 组（her_recall 的「他说：」换成「兔说：」，
// 用 dsh-fish 真的 registerRecall）、m 组（local-bridge.heard.json 的 dry / off / 文件坏了）。
// dsh-fish 1.0 起另有：u 组（heardRecallRelabel 单测，没有它的旧桥打 SKIP）、n 组的断言认
// 他 / 她 / TA（1.0 起 her_recall 按 owner.pronoun 填）、n2b（她自己以「她说：」「TA说：」开头的话不动）、
// n8 / n9（1.0.2 的两种接续行；dsh-fish 没有接续行时打 SKIP）、p 组（只有 {"dry": true} 起来的样子）。
// 失败即关（GEN_FC：桥里有 heardSwitchAt 的那一代；没有它的旧桥照旧跑老的 m / p 组）：
//   开关在证据账根里（这里是临时目录里的假根，FISH_LEDGER_DIR 指它、FISH_LEDGER_CORE 指证据账核心、假盐），b 组之前写 {"write": true}；
//   su 组（heardSwitchAt 单测：不在 → dry、write、off、EBUSY / EPERM / EMFILE / EISDIR / 内容坏 → off、根不在 → off）；
//   l 组（op/heard-write 进了账、渠道和聊天编号是假名、账里没有号码）；s 组（真桥上：开关不在 → dry、off、开关是目录（EISDIR）、内容坏、
//   heard.json 里的 dry / off 不再起作用、heard.json 坏了不进数）；iu / i 组（身份段两段的代称换成兔，拿 1.0.2 真的 personaLine 渲染；她自己的话不换）；
//   p 组改成「开关文件不在 → dry」，加重启以后 dry 挑中的累计数接着数、和账里的 dry 行对得上；z 组（账本目录不在、没有根、没有核心、盐对不上 → off，一条都不记）。
//   P0_CORE=<ledger-core.mjs>（缺省 @mochi-fish/ledger-core，只读 import）。
// 第 48 条真写只在 P1 的门（第 52 条）这一刻真挡以后。
//   GEN_G：桥里有 heardP1Gate 的那一代；HAS52：桥里有第 52 条、而且有 gateHeardOk。
//   GEN_G 且 HAS52：起来之前在假根里写 gate.json（enforce），b 组起照真写跑；s 组之后多一个 w 组（gate.json 是 audit / off / 不在 / 带坏键、
//     自动退回、rearm 以后接着写、全局对象上放了同名的东西 → 照 dry 走、skippedNoGate 加一、账里记 dry、事件流不多）。
//   GEN_G、有第 49 条、没有第 52 条（P1 整个退回时的样子）：b0b 起来就是 dry（write-no-gate:no-gate），w0 组（开关 write 也一条不写、
//     全局对象上放同名的东西也不写）以后别的组打 SKIP、退出（写的那条路和带第 52 条的桥是同一段代码，由那一份测）。
//   没有第 49 条的、和没有 heardP1Gate 的（GEN_G 假）照旧走老的路（和它们的底比）。
// SKIP 行不算 PASS 也不算 FAIL。
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, cpSync, chmodSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import zlib from 'node:zlib'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-heard-gate.mjs <bridge copy> <tmp dir>')
if (/[\\/]\.dsh[\\/]local-plugins[\\/]/i.test(pluginPath)) throw new Error('refusing: that is the live bridge')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
const clearState = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { force: true }) }
clearState()
process.on('exit', () => { try { clearState() } catch { /* 尽力 */ } })
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const { renderFish1 } = await import(new URL('./_lib/render.mjs', import.meta.url).href) // 第 54 条的写法先算成值（_lib/render.mjs）
const src = renderFish1(readFileSync(pluginPath, 'utf8'))

// ---------------------------------------------------------------- A. 取正文（heardBodyOf 从副本里抠出来单测）
mkdirSync(tmp, { recursive: true })
const start = src.search(/\/\/ 第 48 条：[^\s：]{1,8}在 QQ 上的话记成 heard 之前/)
const PARITY_PRELUDE = (() => { const a = src.indexOf('\nconst QQ_PLAIN_INDENT = '); const b = src.indexOf('\n}\n', src.indexOf('\nconst qqPlainMessages = ')); return a > 0 && b > a ? src.slice(a, b + 3) : '' })()
const end = src.indexOf("\nconst DSH_HOME = process.env.DSH_HOME")
const ownerLine = /^const OWNER_QQ = .*$/m.exec(src)?.[0]
ok(start > 0 && end > start && ownerLine !== undefined, 'a0) 副本里有第 48 条的 heardBodyOf、RECALL_HEARD_RE（顶层）')
// 换到 dsh-fish 1.0：1.0 那一套多一个纯函数 heardRecallRelabel（her_recall 换称呼，认 他 / 她 / TA / {T}、接续行）。
// 旧桥没有它：u 组跳过（打 SKIP 行，不算 PASS），别的照旧
const GEN10 = src.slice(start, end).includes('const heardRecallRelabel = ')
// 失败即关那一代：开关在证据账根里、身份段换字
const GEN_FC = src.slice(start, end).includes('const heardSwitchAt = ')
// 带 heardP1Gate 的那一代：真写之前问 P1 的门（heardP1Gate）；HAS52：这份桥里有第 52 条的 gateHeardOk；HAS49：有第 49 条（证据账）
const GEN_G = src.includes('  const heardP1Gate = (root) => {\n')
const HAS52 = (src.includes(' * 52. ') || src.includes('  // ---- 52. 工具的门（P1）----\n')) && src.includes('  const gateHeardOk = (root) => {\n')
const HAS49 = (src.includes(' * 49. ') || src.includes('  // ---- 49. 证据账（P0：只记不改）----\n')) && src.includes('const ledgerGuard = ')
const NOWRITE = GEN_G && HAS49 && !HAS52 // 这份桥里第 48 条永远不会真写
writeFileSync(join(tmp, 'heard-body.mjs'), `${ownerLine}\n${PARITY_PRELUDE}\n${src.slice(start, end)}\nexport { heardBodyOf, RECALL_HEARD_RE${GEN10 ? ', heardRecallRelabel' : ''}${GEN_FC ? ', heardSwitchAt, heardIdentityFix' : ''} }\n`)
const { heardBodyOf, heardRecallRelabel, heardSwitchAt, heardIdentityFix } = await import(pathToFileURL(join(tmp, 'heard-body.mjs')).href)
const skip = (msg) => console.log('SKIP ' + msg)

const FISH_SRC = need('FISH_DIR')
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const fishPkg = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-fish')
cpSync(join(FISH_SRC, 'lib'), join(fishPkg, 'lib'), { recursive: true })
cpSync(join(FISH_SRC, 'package.json'), join(fishPkg, 'package.json'))
const FL = (f) => pathToFileURL(join(fishPkg, 'lib', f)).href
const { pickHearSentence } = await import(FL('hear.js'))
const fishVersion = JSON.parse(readFileSync(join(fishPkg, 'package.json'), 'utf8')).version

const env = (body, nick = '白兔', qq = '111111111') => `<user_message qq="${qq}" nickname="${nick}" mid="1">\n${body}\n</user_message>`
const P = 'QQ 私聊 · 兔'
const G = 'QQ 群 987654321'
const run = (label, text, quotes) => { const r = heardBodyOf(label, text, quotes); return r.skip ? { skip: r.skip } : { quote: r.quote, pick: pickHearSentence(r.text) } }
const unit = (name, got, want) => ok(Object.entries(want).every(([k, v]) => got[k] === v), `${name} ${JSON.stringify(got)}`)
unit('a1) 私聊正文', run(P, `[12:00] ${env('今天下班路上看见一只很胖的橘兔')}`), { quote: 'none', pick: '今天下班路上看见一只很胖的橘兔' })
unit('a2) 私聊太短不记', run(P, `[12:00] ${env('嗯嗯好的')}`), { pick: '' })
unit('a3) 钟点、信封都不会被挑中', run(P, `[12:00] ${env('好')}`), { pick: '' })
unit('a4) 引用她（按行猜）：引用段整段去掉', run(P, env('[引用]大肥鱼: 这是她自己说过的一句比较长的话，不能记成兔说的\n[引用]我觉得这个想法挺不错的')), { quote: 'guess', pick: '我觉得这个想法挺不错的' })
unit('a5) 引用她的多行话带图（按行猜）：中间几行一起去掉', run(P, env('[引用]大肥鱼: 第一行是她的话\n她的第二行也很长很长很长很长很长\n[引用里的图片:C:/x/1.png]\n[引用]那就这么定了吧明天见')), { quote: 'guess', pick: '那就这么定了吧明天见' })
unit('a6) 引用兔自己（按行猜）', run(P, env('[引用]白兔: 我前面说的那句话不太对\n[引用]更正一下应该是周四才对')), { quote: 'guess', pick: '更正一下应该是周四才对' })
unit('a7) 引用只回了图：什么都不记', run(P, env('[引用]大肥鱼: 她的一句很长很长很长的话\n[引用][表情包:C:/x/s.gif]')), { pick: '' })
unit('a8) 引用展开失败：只去占位', run(P, env('[引用]这句话展开失败了但正文还在')), { quote: 'none', pick: '这句话展开失败了但正文还在' })
unit('a9) 合并转发整条不记', run(P, env('[合并转发 id=123]\n路人甲: 别人聊天记录里很长很长很长的一句\n[合并转发]')), { skip: 'forward' })
unit('a10) 合并转发展开失败也整条不记', run(P, env('[合并转发 id=9 未展开: api-error]\n[合并转发]你看这个聊天记录好好笑啊')), { skip: 'forward' })
unit('a11) 戳一戳（没有信封）不记', run(P, '（兔戳了戳你，说不出话来的那种戳）'), { skip: 'no-envelope' })
unit('a12) 答卡通知（没有信封）不记', run(P, '（兔答了你那张卡：可以，下周再说吧这个事情）'), { skip: 'no-envelope' })
unit('a13) 语音转写（没有信封）不记', run(P, '（语音转写：我刚才说了一句很长很长很长的话呢）'), { skip: 'no-envelope' })
unit('a14) 教学模式整条不记（哪怕里面有信封）', run('教学模式 · 兔', `你原来写的：「她的原句在这里很长很长」\n${env('白兔觉得这样表达更好：「建议句也很长很长」')}`), { skip: 'teach' })
unit('a15) 图片行去掉', run(P, env('[图片:C:/Users/x/AppData/Local/Temp/very-long-path-name.png]\n看这个')), { pick: '' })
unit('a16) 行内的图去掉', run(P, env('你看[图片:C:/Users/x/a-very-long-file-name-123456.png]这个')), { pick: '' })
unit('a17) 群里 @她：@号去掉后太短不记', run(G, `[12:00 白兔(111111111)·管理员][@她] ${env('@123456789 吃了吗')}`), { pick: '' })
unit('a18) 群里 @她：@号去掉后正文留下', run(G, `[12:00 白兔(111111111)·管理员][@她] ${env('@123456789 晚上一起打会儿游戏吧')}`), { pick: '晚上一起打会儿游戏吧' })
unit('a19) 群里引用她再 @（按行猜）：引用段去掉', run(G, env('[引用]大肥鱼: 她在群里说的一句很长很长的话\n[引用]@123456789 这句说得真不错哈哈哈')), { quote: 'guess', pick: '这句说得真不错哈哈哈' })
unit('a20) 信封外面附来的那几句（「被叫到之前大家在聊的」）和教学结果不算', run(G, `${env('@123456789 嗯')}\n被叫到之前大家在聊的：\n　　12:00 群友：外面有一句很长很长很长很长的话\n\n（教学模式：你 12:00 交给兔看的「很长很长很长的一句」，兔放行了。）`), { pick: '' })
// 按原串整段裁（第 38 条记下的引用原串）：兔自己的正文里正好有一行以「[引用]」开头，按行猜会把兔前面的字一起裁掉
const Q1 = '[引用]大肥鱼: 她说的一句很长很长很长的原话哦'
const B1 = '[引用]我先说一句很长的话来看看会不会被裁掉\n[引用]第二行'
unit('a21) 按原串裁：兔正文里有「[引用]」开头的行也不裁错', run(P, env(`${Q1}\n${B1}`), [Q1]), { quote: 'exact', pick: '我先说一句很长的话来看看会不会被裁掉' })
unit('a22) 同一条按行猜就裁错了（对照）', run(P, env(`${Q1}\n${B1}`)), { quote: 'guess', pick: '' })
const Q2 = '[引用]大肥鱼: 多行的原话第一行\n第二行很长很长很长很长很长很长\n[图片:C:/m/a.png]'
unit('a23) 按原串裁：多行带图的引用整段去掉', run(P, env(`${Q2}\n[引用]好`), [Q2]), { quote: 'exact', pick: '' })
unit('a24) 原串对不上（不是开头）：退回按行猜', run(P, env('[引用]大肥鱼: 别的引用很长很长很长很长\n[引用]兔回的这句话够长够长够长'), ['[引用]大肥鱼: 不是这一条']), { quote: 'guess', pick: '兔回的这句话够长够长够长' })
unit('a25) 合并投递的两段信封都取', run(P, `${env('第一段兔说的话很长很长很长')}\n${env('嗯')}`), { pick: '第一段兔说的话很长很长很长' })
// -a 只说明是管理员，信封上的 qq 要是兔的号
unit('a26) 信封上不是兔的号：整条不记', run(P, env('另一个管理员说的一句很长很长很长的话', '别人', '11111')), { skip: 'not-owner' })
unit('a27) 合并投递里并进了一段群友的：整条不记', run(G, `${env('兔在群里说的一句很长很长的话')}\n${env('群友跟着说的一句很长很长很长的话', '群友', '22222')}`), { skip: 'not-owner' })
unit('a28) 信封里没写 qq：整条不记', run(P, '<user_message nickname="白兔">\n没有号的一句很长很长很长的话\n</user_message>'), { skip: 'not-owner' })
// 图、表情包和字在同一行（cq.js textParts.join('')），去掉标签以后同一行兔的字要留着
unit('a29) 图和字同一行：字留着', run(P, env('[图片:media_1.jpg]你看这个是不是特别好笑')), { quote: 'none', pick: '你看这个是不是特别好笑' })
unit('a30) 表情包和字同一行：字留着', run(P, env('[表情包:C:/m/s.gif]今天上班真的累死了啊')), { pick: '今天上班真的累死了啊' })
unit('a31) 引用以后回图带字（按行猜）：字留着', run(P, env('[引用]大肥鱼: 她说的一句很长很长很长的话呀\n[引用][图片:C:/m/q.jpg]这张图就是我说的那个地方')), { quote: 'guess', pick: '这张图就是我说的那个地方' })
unit('a32) 引用以后回图带字（按原串）：字留着', run(P, env(`${Q1}\n[引用][图片:C:/m/q.jpg]这张图就是我说的那个地方`), [Q1]), { quote: 'exact', pick: '这张图就是我说的那个地方' })
unit('a33) 分享卡片的标题不算兔的话', run(P, env('[分享:别人起的一个很长很长很长的标题]')), { pick: '' })
unit('a34) 字在前、图在后', run(P, env('晚饭做了这个你看看[图片:media_2.jpg]')), { pick: '晚饭做了这个你看看' })

// ---- u 组（1.0 那一套）：heardRecallRelabel 单测。行格式照 dsh-fish 1.0.2 recall.js 的 renderRecall / relationLines ----
if (GEN10) {
  const HEARD = new Set(['h-a', 'h-b', 'h-g', 'h-t'])
  const rl = (lines) => heardRecallRelabel(lines.join('\n'), (id) => HEARD.has(id))
  let r = rl(['你翻到的：', '- 2026-11-14 09:00（2 天前）｜她说：今天肚子胀得厉害（h-a）', '- 2026-11-15 12:00｜她在群里说：群里的一句话很长很长（h-g）'])
  ok(r.text === '你翻到的：\n- 2026-11-14 09:00（2 天前）｜兔说：今天肚子胀得厉害（h-a）\n- 2026-11-15 12:00｜兔在群里说：群里的一句话很长很长（h-g）' && r.changed === 2 && r.kept === 0, `u1) 「她说：」「她在群里说：」换成「兔说：」「兔在群里说：」（${JSON.stringify(r)}）`)
  r = rl(['- 2026-11-14 09:00｜他说：甲（h-a）', '- 2026-11-14 09:00｜TA说：乙（h-b）', '- 2026-11-14 09:00｜{T}在群里说：丙（h-t）'])
  ok(r.changed === 3 && /｜兔说：甲/.test(r.text) && /｜兔说：乙/.test(r.text) && /｜兔在群里说：丙/.test(r.text), 'u2) 他 / TA / 没填上的 {T} 也认')
  r = rl(['- 2026-11-14 09:00｜她说：我自己写下的一句（u-1）', '- 2026-11-14 09:00｜她说：这句没有 id'])
  ok(r.changed === 0 && r.kept === 1 && r.text.includes('｜她说：我自己写下的一句（u-1）'), 'u3) 行尾 id 不是 heard（她自己的话正好以「她说：」开头）：不动、算 kept；没有 id 的不认')
  r = rl(['- 2026-11-15 10:00（1 天前）｜她说：好了（h-b）', '  接的是她说过的「今天肚子胀得厉害」（2026-11-14）', '- 2026-11-14 09:00（2 天前）｜她说：今天肚子胀得厉害（h-a）', '  这句改的是：她说：另一句（h-g）', '  2026-11-15 10:00，她后来接着说：好了'])
  ok(r.changed === 5 && r.text.includes('  接的是兔说过的「今天肚子胀得厉害」（2026-11-14）') && r.text.includes('  这句改的是：兔说：另一句（h-g）') && r.text.includes('  2026-11-15 10:00，兔后来接着说：好了'), `u4) 1.0.2 的两种接续行（接的是…说过的、…后来接着说：）跟在 heard 后面：换；改口关系行照旧换（${r.changed}）`)
  r = rl(['- 2026-11-15 11:00｜我自己的一句（u-2）', '  接的是她说过的「不该换」（2026-11-14）', '  她后来接着说：也不该换', '另外，你自己的本子上记着（便条与约定）：', '- 你和她约的「看电影」（日子是 2026-11-20，还没到）', '  她后来接着说：还是不该换'])
  ok(r.changed === 0 && r.kept === 3 && r.text.includes('接的是她说过的「不该换」') && r.text.includes('- 你和她约的「看电影」'), 'u5) 接续行跟在不是 heard 的行后面：不动；便条与约定那几行（「你和她约的」）不动')
  r = rl(['- 2026-11-15 10:00｜她说：好了（h-b）', '这一行不缩进，断开了', '  她后来接着说：不该换'])
  ok(r.changed === 1 && r.text.endsWith('  她后来接着说：不该换'), 'u6) 不缩进的行把上面那条列表行断开')
  r = heardRecallRelabel('- 2026-11-15 10:00｜她说：好了（h-b）\n  2026-11-15 10:00，她后来接着说：好了', () => false)
  ok(r.changed === 0 && r.kept === 2, 'u7) 读不了事件流（谁都不是 heard）：一行都不换')
} else skip('u) 这份桥是旧的，没有 heardRecallRelabel')

// ---- su 组（失败即关）：heardSwitchAt 单测。读盘的两样换成假的：stat 回目录或抛，read 回字或抛 ----
if (GEN_FC) {
  const DIR = { isDirectory: () => true }
  const errOf = (code) => Object.assign(new Error(`fake ${code}`), { code })
  const io = (read, stat = () => DIR) => ({ stat, read })
  const sw = (read, stat) => heardSwitchAt('R', 'R/heard-switch.json', io(read, stat))
  const txt = (t) => () => t
  const thr = (code) => () => { throw errOf(code) }
  const want = (name, got, mode, why) => ok(got.mode === mode && (why === undefined || got.why === why), `${name}（${JSON.stringify(got)}）`)
  want('su1) 开关文件不在（ENOENT）：dry', sw(thr('ENOENT')), 'dry', 'no-file')
  want('su2) {"write": true}：write', sw(txt('{"write": true}')), 'write')
  want('su3) {"off": true}：off', sw(txt('{"off": true}')), 'off')
  want('su4) {"dry": true}：dry', sw(txt('{"dry": true}')), 'dry', 'file')
  want('su5) {"off": true, "write": true}：off 压过 write', sw(txt('{"off": true, "write": true}')), 'off')
  for (const code of ['EBUSY', 'EPERM', 'EMFILE', 'EISDIR', 'EACCES']) want(`su6) 读开关 ${code}：off（不当成不在）`, sw(thr(code)), 'off-bad-file', code)
  want('su7) 读开关抛的错没有 code：off', sw(() => { throw new Error('x') }), 'off-bad-file', 'error')
  for (const [t, why] of [['{"write": tru', 'not-json'], ['[]', 'not-object'], ['null', 'not-object'], ['"write"', 'not-object'], ['{}', 'unknown-shape'], ['{"write": "true"}', 'unknown-shape'],
    ['{"write": 1}', 'unknown-shape'], ['{"write": true, "note": "x"}', 'unknown-shape'], ['{"write": false}', 'no-true'], ['{"off": false, "dry": false}', 'no-true'], ['{"write": true, "dry": true}', 'write-and-dry'],
    [' '.repeat(1100) + '{"write": true}', 'too-long'], ['', 'not-json']]) {
    want(`su8) 内容认不出 ${JSON.stringify(t.trim().slice(0, 30))}：off（${why}）`, sw(txt(t)), 'off-bad-file', why)
  }
  want('su9) 开头带 BOM 的 {"write": true}：write', sw(txt('﻿{"write": true}')), 'write')
  want('su10) 读回来不是字串：off', sw(() => Buffer.from('{"write":true}')), 'off-bad-file', 'not-text')
  want('su11) 账本目录不在（stat ENOENT）：off-no-ledger', sw(txt('{"write": true}'), () => { throw errOf('ENOENT') }), 'off-no-ledger', 'no-dir')
  want('su12) stat 账本目录出别的错：off-no-ledger', sw(txt('{"write": true}'), () => { throw errOf('EPERM') }), 'off-no-ledger', 'dir-EPERM')
  want('su13) 账本「目录」是个文件：off-no-ledger', sw(txt('{"write": true}'), () => ({ isDirectory: () => false })), 'off-no-ledger', 'not-dir')
  want('su14) 没有根（第 49 条算不出）：off-no-ledger', heardSwitchAt(null, 'x', io(txt('{"write": true}'))), 'off-no-ledger', 'no-root')
  want('su15) io 本身坏了（stat 不是函数）：不抛，off-no-ledger', heardSwitchAt('R', 'R/x', { read: txt('{"write":true}') }), 'off-no-ledger')
} else skip('su) 这份桥不是失败即关那一代，没有 heardSwitchAt')

// ---------------------------------------------------------------- B. 接真的 onebot 入站代码、真的 dsh-fish
const LIB = need('ONEBOT_LIB')
const realLib = pathToFileURL(LIB).href
const obVersion = (() => { try { return JSON.parse(readFileSync(join(LIB, '..', 'package.json'), 'utf8')).version } catch { return '?' } })()
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const MEDIA = join(DSH, 'media', 'onebot')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
for (const f of ['chat', 'inbound', 'cq', 'media', 'connection']) writeFileSync(join(lib, f + '.js'), `export * from '${realLib}/${f}.js'\n`)
// 11111 是第二个管理员（adminUsers 多一个号时，那个号的 -a 不能记成兔说的）
const POLICY = { dmPolicy: 'allowlist', groupPolicy: 'allowlist', allowFrom: ['111111111', '222222222', '11111'], groupAllowFrom: ['987654321'], adminUsers: ['111111111', '11111'], allowAllUsers: false }
writeFileSync(join(lib, 'bridge.js'), [
  `import { InboundPipeline, normalizeOneBot11 } from '${realLib}/inbound.js'`,
  `import { MediaStore } from '${realLib}/media.js'`,
  'export class ChatBridge {',
  '  constructor () {',
  `    this.deps = { policy: ${JSON.stringify(POLICY)}, connection: { selfId: '123456789' } }`,
  '    this.settings = new Map(); this.dispatched = []; this.sent = []',
  '    this.inbound = new InboundPipeline({',
  '      call: (a, p) => this.guardedConnectionCall(a, p), selfId: () => this.deps.connection.selfId, policy: this.deps.policy,',
  '      getChat: () => undefined, getSettings: (c) => { if (!this.settings.has(c)) this.settings.set(c, {}); return this.settings.get(c) }, sweepIdleChats: async () => {},',
  `      media: new MediaStore(${JSON.stringify(MEDIA)}, 6, 2048, { maxBytes: 20 * 1024 * 1024, allowPrivateHosts: true }), tryHandleCommand: async () => false, isSilenced: () => false,`,
  '      buildBody: (t, m, c) => this.buildBody(t, m, c), expandQuote: (id, v) => this.expandQuote(id, v),',
  '      dispatchFollowup: (c, t, r, n, o) => this.dispatchFollowup(c, t, r, n, o), sendToChat: (c, t) => this.sendToChat(c, t), log: () => {},',
  "      config: { ignoreSelf: true, requireMention: true, botQQ: '', restrictedMemberPrefix: true, rateLimitPerMinute: 1000, dedupWindowSeconds: 300, replyCountsAsMention: false, atAllCountsAsMention: false, wakeNamesAdmin: [], wakeNamesMember: [], gifFramesEnabled: false },",
  '    })',
  '  }',
  '  async handleInbound (event) { const inbound = normalizeOneBot11(event); if (inbound !== null) await this.processInbound(inbound) }',
  '  async processInbound (inbound) { await this.inbound.processInbound(inbound) }',
  '  async buildBody (t, m, c) { return this.inbound.buildBody(t, m, c) }',
  '  expandQuote (id, v) { return this.inbound.expandQuote(id, v) }',
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async dispatchFollowup (c, t, r, n) { this.dispatched.push({ c, t, r, n }) }',
  '  async sendToChat (c, t) { this.sent.push({ c, t }); return [String(900 + this.sent.length)] }',
  '  async sendSegments () { return 1 }',
  '  async guardedConnectionCall (action, params) { return globalThis.__qq(action, params) }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
const setEvery = (n) => writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ growthDays: 180, memory: { hearEvery: n } }))
setEvery(3)
writeFileSync(join(MEDIA, 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
// 证据账（第 49 条）：临时目录里一份假根（meta.json、假盐），核心用 P0 的（只读 import）。失败即关那一代的开关就在这个根里；老的桥不认这两个变量
const P0_CORE = resolve(process.env.P0_CORE || fileURLToPath(import.meta.resolve('@mochi-fish/ledger-core')))
const ledgerCore = await import(pathToFileURL(P0_CORE).href)
const LEDGER = join(tmp, 'ledger')
const SALT = 'b7'.repeat(32)
const KEY = Buffer.from(SALT, 'hex')
const OWNER_NO = /const REACH_CHAT = 'private:(\d+)'/.exec(src)?.[1] ?? ''
const mkLedger = (root, owner = OWNER_NO) => {
  mkdirSync(root, { recursive: true })
  const own = 'h' + createHmac('sha256', KEY).update('id\nqq:private\n' + owner).digest('hex').slice(0, 16)
  writeFileSync(join(root, 'meta.json'), JSON.stringify({ schema: 1, epoch: 1, createdAt: new Date().toISOString(), tzOffsetMin: 540, by: 'test-h1', owner: { qqPrivate: own } }))
  writeFileSync(join(root, 'salt'), SALT + '\n')
}
mkLedger(LEDGER)
const SWITCH = join(LEDGER, 'heard-switch.json')
const setLedgerEnv = (dir, core = P0_CORE) => {
  if (dir === null) delete process.env.FISH_LEDGER_DIR; else process.env.FISH_LEDGER_DIR = dir
  process.env.FISH_LEDGER_CORE = core
}
setLedgerEnv(LEDGER)
delete process.env.FISH_LEDGER_TEST
if (GEN_FC) writeFileSync(SWITCH, JSON.stringify({ write: true })) // b 组起照真写的样子跑；p 组再看「开关不在 → dry」
// P1 的门的开关（第 52 条每次现读）。GEN_G 且 HAS52 时 b 组起是 enforce（真挡），w 组再换
const GATE_JSON = join(LEDGER, 'gate.json')
const setGate = (mode, extra = {}) => { if (mode === null) rmSync(GATE_JSON, { force: true }); else writeFileSync(GATE_JSON, JSON.stringify({ schema: 1, mode, by: 'test-h1', ...extra })) }
if (GEN_G && HAS52) setGate('enforce')
const ledgerRows = (root = LEDGER) => {
  const d = join(root, 'bridge')
  if (!existsSync(d)) return []
  const out = []
  for (const f of readdirSync(d).filter((x) => /^ledger-.*\.jsonl$/.test(x)).sort()) for (const line of readFileSync(join(d, f), 'utf8').split('\n')) if (line.trim() !== '') { try { out.push(JSON.parse(line)) } catch { out.push({ bad: true }) } }
  return out
}
const heardRows = (root) => ledgerRows(root).filter((r) => r.kind === 'op' && r.ref?.action === 'heard-write')
const pseudo = (ns, raw) => ledgerCore.pseudoId(KEY, ns, String(raw))
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 && ms < 8000 ? Math.max(1, ms / 50) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(20) } return false }
globalThis.fetch = async (input) => { throw new Error(`no network in test: ${String(input?.url ?? input)}`) }
const quoted = new Map()
globalThis.__qq = async (action, params) => {
  if (action === 'get_msg') { const d = quoted.get(Number(params.message_id)); if (d === undefined) throw new Error('not found'); return d }
  if (action === 'get_group_msg_history') return { messages: [] }
  if (action === 'get_forward_msg') return { messages: [{ type: 'node', data: { nickname: '别人', user_id: 33333, message: [{ type: 'text', data: { text: '别人的一句很长很长很长很长的聊天记录' } }] } }] }
  return {}
}

const store = await import(FL('store.js'))
await store.appendEvent({ type: 'meta', text: 'test-seed' }, { day: 1, stage: 1, source: 'system' })
const heards = async () => (await store.readEvents()).events.filter((e) => e.type === 'heard')

const prompts = []
let promptFails = false
const sc = { prompt: async (req) => { if (promptFails) throw new Error('会话接不上'); prompts.push(req) } }
const registered = new Map(); const routes = []
const conn0 = { requestRejection: () => undefined }
const parityAdmit = (c) => (req) => { const r = c.requestRejection(req); return r === undefined || r === null ? { peer: { signal: { aborted: false }, principal: { kind: 'owner' } } } : { rejection: r } }
conn0.admit = parityAdmit(conn0)
const inner = { webServer: { register: (o) => { routes.push(o); return () => {} } }, effect: (fn) => fn(), get: (n) => (n === 'connection' ? conn0 : undefined) }
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
let l = {}
let cleanups = []
const boot = async (tag, path = pluginPath) => {
  l = {}; cleanups = []
  const ctx = {
    tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) },
    effect: (fn) => { const c = fn(); if (typeof c === 'function') cleanups.push(c) }, logger: { warn: (m) => console.log('  WARN', m), info: () => {} },
    inject: (deps, fn) => { if (deps.length === 1 && deps[0] === 'webServer') fn(inner) },
  }
  const mod = await import(pathToFileURL(path).href + `?t=${Date.now()}-${tag}`)
  mod.apply(ctx)
  await sleep(200)
  { const { ChatBridge: CB } = await import(pathToFileURL(join(lib, 'bridge.js')).href); const t0 = Date.now(); while (Date.now() - t0 < 5000 && String(CB.prototype.dispatchFollowup).includes('this.dispatched.push')) await sleep(20) } // 架子适配：等桥接上 onebot
  const main = { session: { id: 'session-main', header: { cwd: FISH } } }
  main.ctx = { tools: { ...tools, register: (t) => { registered.set(t.name, t); return () => {} }, restrict: () => () => {} }, on: () => {} }
  for (const fn of l['agent/created'] ?? []) fn({ agent: main })
  return main
}
let main = await boot('1')
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const conn = Object.create(OneBotConnection.prototype)
conn.pending = new Map(); conn.log = () => {}; conn.selfId = '123456789'
conn.onMessage = (ev) => { void b.handleInbound(ev) }
conn.onMeta = () => {}
conn.onNotice = () => {}
const frame = (o) => conn.onFrame(Buffer.from(JSON.stringify(o)))
const status = () => { try { return JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')) } catch { return {} } }
const hb = () => status().heardBridge ?? {}
console.log(`  onebot ${obVersion}（${LIB}），dsh-fish ${fishVersion}（${FISH_SRC}）`)

let mid = 7000
const T0 = Math.floor(Date.now() / 1000) - 120
const text = (t) => ({ type: 'text', data: { text: t } })
const CAT = 111111111, FRIEND = 222222222, MEMBER = 22222, FISHQQ = 123456789, ADMIN2 = 11111
const REACH = `private:${CAT}`
const pmOf = (uid, message) => ({ post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: FISHQQ, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: uid === CAT ? '白兔' : '朋友' } })
const gmOf = (uid, nick, message) => ({ post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: FISHQQ, group_id: 987654321, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: nick, card: nick } })
const at = { type: 'at', data: { qq: String(FISHQQ) } }
let qid = 5000
const quote = (sender, nick, message) => { const id = ++qid; quoted.set(id, { message_id: id, sender: { user_id: sender, nickname: nick }, message, raw_message: '' }); return id }
const reply = (id) => ({ type: 'reply', data: { id: String(id) } })
/** 送一帧、等桥把它送进她会话、再等第 48 条那条链跑完（状态写过一次）。返回这一帧引起的那几条 prompt */
const send = async (o, want = 1) => {
  const n = prompts.length
  const before = JSON.stringify(hb())
  frame(o)
  await until(() => prompts.length >= n + want, 3000)
  await sleep(want === 0 ? 300 : 120)
  if (want > 0) await until(() => JSON.stringify(hb()) !== before, 1500)
  await sleep(40)
  return prompts.slice(n)
}
const pm = (words, uid = CAT) => send(pmOf(uid, typeof words === 'string' ? [text(words)] : words))
const gm = (uid, nick, message, want = 1) => send(gmOf(uid, nick, message), want)
const steer = async (t) => {
  const n = prompts.length
  const before = JSON.stringify(hb())
  b.steerMessage(REACH, t)
  await until(() => prompts.length > n)
  await until(() => JSON.stringify(hb()) !== before, 1500)
  await sleep(40)
  return prompts.slice(n)
}
const rid = (p) => p.at(-1)?.requestId ?? ''

ok(hb().state === 'on', `b0) 第 48 条接上了 dsh-fish：status.heardBridge.state 是 on（${hb().state}）`)
if (GEN_FC && NOWRITE) {
  await until(() => hb().mode === 'dry', 3000)
  ok(hb().mode === 'dry' && hb().modeWhy === 'write-no-gate:no-gate' && status().ledger?.state === 'on' && status().gate === undefined,
    `b0b) 这份桥没有第 52 条：证据账根里 {"write": true} 也是 dry（${hb().mode}/${hb().modeWhy}，账 ${status().ledger?.state}，status.gate ${JSON.stringify(status().gate)}）`)
} else if (GEN_FC) {
  await until(() => hb().mode === 'write', 3000)
  ok(hb().mode === 'write' && hb().modeWhy === 'file' && status().ledger?.state === 'on', `b0b) 起来以后就现读了开关：证据账根里 {"write": true} → mode write（${hb().mode}/${hb().modeWhy}，账 ${status().ledger?.state}）`)
  if (GEN_G && HAS52) ok(status().gate?.effective === 'enforce' && status().gate?.selfTest === 'ok' && hb().skippedNoGate === 0, `b0c) 门这一刻真挡：status.gate.effective enforce、自检 ok（${status().gate?.effective}/${status().gate?.selfTest}）`)
}
if (NOWRITE) {
  // ---- w0 组：没有第 52 条的底（P1 整个退回时退到它）：开关是 write 也一条不写；全局对象上放了同名的东西也不认 ----
  const nhr = () => ledgerRows().filter((r) => r.kind === 'op' && r.ref?.action === 'heard-write')
  await pm('没有门的时候兔说的第一句很长很长的话'); await pm('没有门的时候兔说的第二句很长很长的话'); await pm('没有门的时候兔说的第三句很长很长的话')
  await until(() => nhr().length === 1, 2000)
  ok(hb().count === 3 && hb().dryPicked === 1 && hb().skippedNoGate === 1 && hb().written === 0 && hb().writtenTotal === 0 && (await heards()).length === 0 && hb().mode === 'dry' && hb().modeWhy === 'write-no-gate:no-gate',
    `w0a) 开关 {"write": true}、没有第 52 条：照 dry 挑、不写，skippedNoGate 1（${JSON.stringify({ c: hb().count, d: hb().dryPicked, g: hb().skippedNoGate, w: hb().written })}）`)
  ok(nhr().length === 1 && nhr()[0].status === 'dry' && nhr()[0].data?.dry === true && nhr()[0].ref?.fishEventId === null, 'w0b) 账里那一行是 dry（没有 fishEventId）')
  globalThis.gateHeardOk = () => null
  await pm('全局对象上放了门的时候第一句很长很长的话'); await pm('全局对象上放了门的时候第二句很长很长的话'); await pm('全局对象上放了门的时候第三句很长很长的话')
  delete globalThis.gateHeardOk
  ok(hb().skippedNoGate === 2 && hb().written === 0 && (await heards()).length === 0 && hb().modeWhy === 'write-no-gate:no-gate', `w0c) 全局对象上有个 gateHeardOk（回 null）也不认：照 dry（skippedNoGate ${hb().skippedNoGate}）`)
  ok(!JSON.stringify(status().heardBridge ?? {}).includes('很长很长'), 'w0d) status.heardBridge 里没有原话')
  skip('b1–s、p、z) 这份桥没有第 52 条，第 48 条不会真写：写的那条路和带第 52 条的桥是同一段代码，由那一份测')
  for (const c of cleanups) c()
  process.exit(process.exitCode ?? 0)
}
let got = await pm('今天去公园走了很久腿都酸了')
ok(/^sys-im-qq-\d+-\d+-a$/.test(rid(got)) && /^（QQ 私聊 · 兔 · qq:private:111111111）\n(?:\[\d\d:\d\d\] )?<user_message /.test(got.at(-1)?.content?.[0]?.text ?? ''), 'b1) 兔私聊照常送到她那里（-a，抬头、钟点（0.10.0 起）、信封都照旧）')
ok(hb().count === 1 && hb().skippedEvery === 1 && (await heards()).length === 0, `b2) 第 1 条：进数、不到 hearEvery（3）不记（count ${hb().count}）`)
await pm('嗯')
got = await pm('晚上想吃火锅你觉得毛肚还是鸭肠好')
await until(async () => (await heards()).length === 1)
let h = await heards()
ok(h.length === 1 && h[0].text === '晚上想吃火锅你觉得毛肚还是鸭肠好', `b3) 第 3 条：记一条 heard，正文就是兔的那句（${JSON.stringify(h.map((e) => e.text))}）`)
ok(h[0]?.source === 'system' && h[0]?.scene === 'private' && h[0]?.sessionId === 'session-main' && Number.isInteger(h[0]?.day) && h[0].day >= 1 && h[0]?.stage === 1, `b4) heard 由 system 写、scene private、带她主会话的 id、day / stage 是数（${JSON.stringify({ s: h[0]?.source, sc: h[0]?.scene, id: h[0]?.sessionId, d: h[0]?.day, st: h[0]?.stage })}）`)
ok(hb().written === 1 && hb().mark === 3 && hb().lastScene === 'private' && hb().every === 3 && !JSON.stringify(hb()).includes('火锅'), 'b5) status.heardBridge 记了次数、数到几、在哪儿，不记原话')
ok(JSON.parse(readFileSync(join(PDIR, 'local-bridge.heard.json'), 'utf8')).n === 3, 'b6) 计数落在副本旁边的 local-bridge.heard.json')
// ---- l 组（失败即关）：op/heard-write 进了账，渠道和聊天编号（假名），账里没有号码 ----
const noNumbers = (root = LEDGER) => { const all = existsSync(join(root, 'bridge')) ? readdirSync(join(root, 'bridge')).map((f) => readFileSync(join(root, 'bridge', f), 'utf8')).join('\n') : ''; return ![String(CAT), '987654321', String(FISHQQ)].some((n) => all.includes(n)) }
if (GEN_FC) {
  await until(() => heardRows().length === 1, 2000)
  const hw = heardRows()
  const utt = ledgerRows().find((r) => r.kind === 'utterance' && r.ref?.rpcId === rid(got))
  const r0 = hw[0]
  ok(hw.length === 1 && r0.status === 'written' && r0.ref?.layer === 'route' && r0.ref?.rpcId === rid(got) && r0.ref?.fishEventId === h[0]?.id && r0.data?.dry === false && r0.author === 'bridge' && utt !== undefined && JSON.stringify(r0.derivedFrom) === JSON.stringify([utt.id]),
    `l1) 真写的那一条进了账：op/heard-write written，rpcId、fishEventId 对得上，derivedFrom 连着 route 那一行 utterance（${JSON.stringify({ st: r0?.status, ev: r0?.ref?.fishEventId === h[0]?.id, from: r0?.derivedFrom?.[0] === utt?.id })}）`)
  ok(r0?.ref?.channel === 'qq' && r0?.ref?.chat === `private:${pseudo('qq:private', CAT)}` && /^private:h[0-9a-f]{16}$/.test(r0?.ref?.chat ?? ''), `l2) 渠道和聊天编号两个字段：channel qq、chat 是加盐的假名 private:h…（${r0?.ref?.chat}）`)
  ok(noNumbers() && !JSON.stringify(h).includes(String(CAT)) && h[0].chat === undefined && h[0].channel === undefined, 'l3) 账里、heard 事件里都没有号码（dsh-fish 的 validateEvent 只留认得的字段，渠道和聊天编号只在账里）')
  ok(hb().ledgerNoted === 1 && hb().ledgerMissed === 0 && hb().writtenTotal === 1 && JSON.parse(readFileSync(join(PDIR, 'local-bridge.heard.json'), 'utf8')).written === 1, `l4) status 记了账（ledgerNoted ${hb().ledgerNoted}），累计写进去的数也存进了 heard.json`)
} else skip('l) 这份桥不是失败即关那一代，不记 op/heard-write')

// ---- 不是兔的话 / 没有信封：不记、不进数 ----
const poke = (o) => frame({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: FISHQQ, time: T0, ...o })
let n = prompts.length
let before = JSON.stringify(hb())
poke({ user_id: CAT, target_id: FISHQQ })
await until(() => prompts.length > n); await until(() => JSON.stringify(hb()) !== before, 1500)
ok(prompts.at(-1)?.content?.[0]?.text?.includes('（兔戳了戳你）') && /-a$/.test(rid(prompts)) && hb().skippedNoEnvelope === 1 && hb().count === 3, 'c1) 兔私聊戳她（-a、没有信封）：不记、不进数')
got = await steer('（语音转写：我刚才说了一句很长很长很长的话呢）')
ok(/-a$/.test(rid(got)) && hb().skippedNoEnvelope === 2 && hb().count === 3, 'c2) 语音转写（steer 进来、没有信封）：不记、不进数')
got = await pm('朋友私聊她的一句很长很长很长的话', FRIEND)
ok(/-m$/.test(rid(got)) && hb().count === 3, 'c3) 白名单里别人私聊她（-m）：不记、不进数')
got = await pm('第二个管理员私聊她的一句很长很长很长的话', ADMIN2)
ok(/-m$/.test(rid(got)) && hb().skippedNotOwner === 0 && hb().count === 3 && !(await heards()).some((e) => e.text.includes('第二个管理员')), `c3b) adminUsers 里另一个号私聊她（${rid(got).slice(-2)}）：信封上不是兔的号，不记、不进数（skippedNotOwner ${hb().skippedNotOwner}）`)
got = await gm(MEMBER, '群友甲', [at, text(' 群友甲说的一句很长很长很长的话')])
ok(/-m$/.test(rid(got)) && hb().count === 3, 'c4) 群友 @ 她（-m）：不记、不进数')
await gm(MEMBER, '群友乙', [text('群友乙随便聊的一句很长很长很长的话')], 0)
got = await gm(CAT, '白兔', [at, text(' 兔在群里说一句很长很长的话哦')])
ok(/-x$/.test(rid(got)) && hb().count === 3, 'c5) 兔 @ 她、带着群友没叫她的那几句（-x）：不记、不进数')
got = await gm(CAT, '白兔', [reply(quote(MEMBER, '群友丙', [text('群友丙的原话很长很长很长很长')])), at, text(' 我同意你这个看法哦哈哈')])
ok(/-x$/.test(rid(got)) && hb().count === 3, 'c6) 兔引用群友再 @ 她（-x）：不记、不进数')
h = await heards()
ok(h.length === 1 && !h.some((e) => /群友|朋友|语音|戳/.test(e.text)), 'c7) 事件流里还是只有那一条 heard')

// ---- 群里 @ 她、挑不出就下一条再挑 ----
await pm('哈哈')
got = await gm(CAT, '白兔', [at, text(' 在吗')])
ok(/-a$/.test(rid(got)) && hb().count === 5 && hb().skippedEvery >= 3, 'd1) 兔在群里 @ 她（-a）：进数（合着私聊数）')
await pm('嗯嗯')
ok(hb().count === 6 && hb().skippedNoSentence === 1 && hb().mark === 3, 'd2) 到了 hearEvery 但挑不出（「嗯嗯」）：不记，mark 不动')
got = await gm(CAT, '白兔', [at, text(' 在吗')])
ok(hb().count === 7 && hb().skippedNoSentence === 2 && (await heards()).length === 1, 'd3) 群里「@她 在吗」：@号去掉以后太短，不记（不去掉的话「@123456789 在吗」够 8 个字）')
got = await gm(CAT, '白兔', [at, text(' 晚上一起打会儿游戏吧')])
await until(async () => (await heards()).length === 2)
h = await heards()
ok(h.length === 2 && h[1].text === '晚上一起打会儿游戏吧' && h[1].scene === 'group' && hb().mark === 8 && hb().lastScene === 'group', `d4) 下一条挑得出：记成 scene group，@号去掉了（${JSON.stringify(h[1]?.text)}）`)
if (GEN_FC) {
  await until(() => heardRows().length === 2, 2000)
  const r1 = heardRows()[1]
  ok(r1?.ref?.channel === 'qq' && r1?.ref?.chat === `group:${pseudo('qq:group', '987654321')}` && r1?.ref?.fishEventId === h[1]?.id && r1?.ref?.rpcId === rid(got) && noNumbers(), `l5) 群里那一条：chat 是群的假名 group:h…，账里没有群号（${r1?.ref?.chat}）`)
}

// ---- 引用：按第 38 条记下的原串整段裁 ----
await pm('好'); await pm('好')
got = await pm([reply(quote(FISHQQ, '大肥鱼', [text('她说的一句很长很长很长的原话哦')])), text('[引用]我先说一句很长的话来看看会不会被裁掉\n[引用]第二行')])
await until(async () => (await heards()).length === 3)
h = await heards()
const t3 = got.at(-1)?.content?.[0]?.text ?? ''
ok(/-a$/.test(rid(got)) && t3.includes('[引用]大肥鱼: 她说的一句很长很长很长的原话哦\n[引用][引用]我先说'), 'e1) 兔引用她的话私聊（-a）：她收到的照旧带着引用段')
ok(h.length === 3 && h[2].text === '我先说一句很长的话来看看会不会被裁掉' && hb().quoteExact >= 1, `e2) 按原串裁掉引用段：兔正文里以「[引用]」开头的行没裁错（${JSON.stringify(h[2]?.text)}，quoteExact ${hb().quoteExact}）`)
await pm('好'); await pm('好')
got = await pm([reply(quote(FISHQQ, '大肥鱼', [text('这是她自己说过的很长很长的一句话，不能记成兔说的\n她的第二行也很长很长很长很长')])), text('对')])
ok(hb().count === 14 && hb().skippedQuote === 1 && (await heards()).length === 3, `e3) 引用她的长话、兔只回「对」：去掉引用段以后挑不出，不记（skippedQuote ${hb().skippedQuote}）`)
got = await steer(`[12:00] ${env('[引用]大肥鱼: 她的话很长很长很长很长很长\n[引用]兔自己回的这句也挺长的嘛哈哈')}`)
await until(async () => (await heards()).length === 4)
h = await heards()
ok(/-a$/.test(rid(got)) && h[3]?.text === '兔自己回的这句也挺长的嘛哈哈' && hb().quoteGuessed >= 1, `e4) steer 进来的（拿不到原串）：按行猜，引用段去掉（${JSON.stringify(h[3]?.text)}）`)
ok(!h.some((e) => /她说的|她自己说过|她的话/.test(e.text)), 'e5) 她自己的话一句都没记成 heard')
got = await pm([{ type: 'forward', data: { id: 'fw1' } }, text('[合并转发]你看这个聊天记录好好笑啊哈哈哈')])
ok(/-a$/.test(rid(got)) && hb().skippedForward === 1 && hb().count === 16 && (await heards()).length === 4 && (got.at(-1)?.content?.[0]?.text ?? '').includes('别人的一句'), 'f1) 合并转发：她照常收到，整条不记（进数）')

// ---- 教学模式：送建议那条整条不记；放行结果附在后面的那条只记兔的话 ----
const api = async (method, path, body) => {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { method, url: (src.includes('/api/fish-bridge/teach') ? '/api/fish-bridge/teach' : '/api/local-bridge/teach') + path, headers: { host: '127.0.0.1:51234' } })
  const res = { code: 0, body: '', writeHead (c) { this.code = c }, end (s) { this.body = String(s ?? '') } }
  await routes.at(-1).handler(req, res)
  let json = null
  try { json = JSON.parse(res.body) } catch { /* 不是 JSON */ }
  return { code: res.code, json }
}
const tids = []
const imSend = async (chat, t) => {
  const r = await registered.get('im_send').execute({ chat, text_ja_jp: 'テスト', text_zh_cn: t }, { agent: main })
  const m = /这条是 (t-[0-9a-z-]+)）/.exec(String(r?.message ?? ''))
  if (m !== null) tids.push(m[1])
  return r
}
ok(routes.length >= 1 && registered.has('im_send'), 'g0) 教学模式的面板接口和 im_send 都在')
ok((await api('POST', '/mode', { on: true })).code === 200, 'g1) 打开教学模式')
await imSend(`qq:${REACH}`, '她写给兔的一句很长很长很长的原句')
await imSend(`qq:${REACH}`, '她写给兔的另一句')
n = prompts.length
before = JSON.stringify(hb())
const sg = await api('POST', '/act', { id: tids[0], action: 'suggest', text: '兔在面板上写的建议句也很长很长' })
await until(() => JSON.stringify(hb()) !== before, 1500)
ok(sg.code === 200 && prompts.length === n + 1 && /^（教学模式 · 兔 · qq:private:111111111）/.test(prompts.at(-1).content[0].text) && /-a$/.test(prompts.at(-1).requestId), 'g2) 写了建议：送给她（label 教学模式、-a）')
ok(hb().skippedTeach === 1 && hb().count === 16 && !(await heards()).some((e) => /建议句|原句/.test(e.text)), 'g3) 送建议那条整条不记、不进数（里面有她的原句和兔的建议句）')
await pm('好')
ok((await api('POST', '/act', { id: tids[1], action: 'approve' })).code === 200, 'g4) 放行另一条')
got = await pm('今天的晚饭真的特别好吃我很满意')
await until(async () => (await heards()).length === 5)
h = await heards()
ok((got.at(-1)?.content?.[0]?.text ?? '').includes('（教学模式：') && h[4]?.text === '今天的晚饭真的特别好吃我很满意', `g5) 放行结果附在下一条后面，heard 只记兔那句（${JSON.stringify(h[4]?.text)}）`)
await api('POST', '/mode', { on: false })

// ---- hearEvery 0：不记 ----
setEvery(0)
await pm('关掉以后说的一句很长很长的话呀'); await pm('关掉以后又说的一句很长很长的话'); await pm('关掉以后第三句很长很长的话呢')
ok(hb().skippedOff === 3 && hb().every === 0 && (await heards()).length === 5, 'h1) hearEvery 是 0：一条都不记（每次现读配置）')
setEvery(3)

// ---- 重启接着数 ----
const cnt = hb().count, mk = hb().mark
ok(cnt === 21 && mk === 18, `i0) 重启前 count ${cnt}、mark ${mk}`)
for (const c of cleanups) c()
await sleep(150)
main = await boot('2')
b.onSessionEvent()
ok(hb().state === 'on' && hb().count === cnt && hb().mark === mk && hb().written === 0, `i1) 重启以后从 local-bridge.heard.json 接着数（count ${hb().count}、mark ${hb().mark}）`)
if (GEN_FC) ok(hb().writtenTotal === 5 && hb().dryPickedTotal === 0 && heardRows().length === 5, `i1b) 累计写进去的条数重启不清零（writtenTotal ${hb().writtenTotal}），和账里的 op/heard-write 行数对得上（${heardRows().length}）`)
// 离上次记过（18）已经 3 条（19–21，关着时也进数）：重启后第一条就该挑；要是从 0 重数，这一条只是第 1 条、不记
got = await pm('重启以后兔说的第一句够长的话')
await until(async () => (await heards()).length === 6)
ok((await heards())[5]?.text === '重启以后兔说的第一句够长的话' && hb().count === 22 && hb().mark === 22, `i2) 重启后第一条就记下（没有从 0 重数；count ${hb().count}、mark ${hb().mark}）`)

// ---- 写失败：只记计数，消息照常送到 ----
const EVENTS = join(FISHROOT, 'events.jsonl')
await pm('好'); await pm('好')
chmodSync(EVENTS, 0o444)
n = prompts.length
got = await pm('这一条写事件流的时候会失败的哦')
chmodSync(EVENTS, 0o666)
ok(prompts.length === n + 1 && /-a$/.test(rid(got)) && hb().failed === 1 && hb().lastError !== '' && (await heards()).length === 6 && hb().mark === 22, `h2) 写失败：她照常收到这条，status.heardBridge.failed 1，mark 不动（${String(hb().lastError).slice(25, 80)}）`)
got = await pm('下一条照常记下来了吗很长很长')
await until(async () => (await heards()).length === 7)
ok((await heards())[6]?.text === '下一条照常记下来了吗很长很长', 'h3) 下一条照常记')
promptFails = true
n = (await heards()).length
const c0 = hb().count
frame(pmOf(CAT, [text('这条没送进她的会话很长很长很长')])); await sleep(500)
promptFails = false
ok((await heards()).length === n && hb().count === c0, 'h4) 没送进她会话的（prompt 失败、退回 onebot）：不记、不进数')

// ---- her_recall 的称呼：heard 那几行换成「兔说：」「兔在群里说：」，她自己以「他说：」开头的话不动 ----
await store.appendEvent({ type: 'utterance', text: '他说：火锅就是要吃毛肚，这是我自己记下的一句' }, { day: 1, stage: 1, source: 'tool' })
const potId = (await heards()).find((e) => e.text.includes('火锅'))?.id
let reviseOk = true
try { await store.appendEvent({ type: 'revise', text: '我改个说法：火锅其实不一定非要毛肚', refs: [potId], verdict: 'refined' }, { day: 1, stage: 1, source: 'tool' }) } catch { reviseOk = false }
const recallLib = await import(FL('recall.js'))
let recallTool = null
recallLib.registerRecall({ tools: { register: (t) => { recallTool = t; return () => {} } } })
const postExec = async (exec, result) => {
  let d = { kind: 'accept' }
  for (const fn of l['tools/post-execute'] ?? []) {
    const r = await fn(exec, result, async () => ({ kind: 'accept' }))
    if (r !== undefined && (Object.hasOwn(r, 'value') || r.content !== undefined)) d = r
  }
  return d
}
// dsh-fish 1.0 起 her_recall 给 heard 写的代称按 config 的 owner.pronoun 填（他 / 她 / TA），0.9.9 写死「他」。
// 直接调 registerRecall 时没人先读配置，填的是缺省「他」；生成变体的脚本照 index.js 的注册法挂、
// config 写 owner.pronoun，填的就是「她」「TA」。下面的断言哪一种都认（WHO），换上去的一律是「兔」
const WHO = '(?:他|她|TA)'
const has = (t, re) => new RegExp(re).test(t)
let recallInWs = 0
const recall = async (args, agent = main) => {
  const value = await recallTool.execute(args)
  if (agent === main) recallInWs += 1
  const d = await postExec({ name: 'her_recall', arguments: args, agent }, { value })
  return { before: value.text, after: Object.hasOwn(d, 'value') ? recallTool.output.render(args, d.value)[0].text : value.text }
}
let rc = await recall({ query: '火锅' })
const whoNow = new RegExp(`｜(${WHO})说：晚上想吃火锅`).exec(rc.before)?.[1] ?? '?'
console.log(`  her_recall 给 heard 填的代称：${whoNow}`)
ok(has(rc.before, `｜${WHO}说：晚上想吃火锅`) && rc.after.includes('｜兔说：晚上想吃火锅') && !has(rc.after, `｜${WHO}说：晚上想吃火锅`), `n1) her_recall：私聊的 heard（「${whoNow}说：」）换成「兔说：」（宿主按 dsh-fish 的 render 重画）`)
// 1.3.4 起，自己的话带「你：」，不会再进入按编号排除同名开头的分支。
const ownPrefix = rc.before.includes('｜你：他说：火锅') ? '｜你：' : '｜'
ok(rc.after.includes(`${ownPrefix}他说：火锅就是要吃毛肚`), 'n2) 她自己写下的、正好以「他说：」开头的话不动（行尾 id 不是 heard）')
const revision = rc.before.split('\n').find((s) => s.startsWith('  这句改的是') && s.endsWith(`（${potId}）`))
ok(!reviseOk || (revision?.includes(`：${whoNow}说：晚上想吃火锅`) && rc.after.includes(revision.replace(`：${whoNow}说：`, '：兔说：'))), `n3) 改口关系那一行引的 heard 也换（revise 写${reviseOk ? '成了' : '不进去，跳过'}）`)
rc = await recall({ query: '游戏' })
ok(has(rc.before, `｜${WHO}在群里说：晚上一起打会儿游戏吧`) && rc.after.includes('｜兔在群里说：晚上一起打会儿游戏吧'), 'n4) 群里的 heard 换成「兔在群里说：」')
rc = await recall({ query: '火锅', brief: true })
ok(rc.after.includes('｜兔说：晚上想吃火锅') && !has(rc.after, `｜${WHO}说：晚上`), 'n5) brief 档也换')
rc = await recall({ query: '火锅' }, { session: { id: 'other', header: { cwd: tmp } } })
ok(rc.after === rc.before, 'n6) 不是她工作区里的 her_recall：不动')
rc = await recall({ query: '晚饭' })
ok(has(rc.before, `${WHO}说：今天的晚饭`) && !has(rc.after, `${WHO}说：|${WHO}在群里说：`), 'n7) 只翻到 heard 时，结果里一个「他说」「她说」都不剩')
// 她自己写下的、正好以「她说：」「TA说：」开头的话也不动（1.0 起桥认三种代称，不能把她的话当成兔的）
await store.appendEvent({ type: 'utterance', text: '她说：火锅也可以只吃素的，这是我自己写下的' }, { day: 1, stage: 1, source: 'tool' })
await store.appendEvent({ type: 'utterance', text: 'TA说：火锅里的番茄锅底最好，这也是我自己写下的' }, { day: 1, stage: 1, source: 'tool' })
rc = await recall({ query: '火锅' })
ok(rc.after.includes(`${ownPrefix}她说：火锅也可以只吃素的`) && rc.after.includes(`${ownPrefix}TA说：火锅里的番茄锅底最好`) && rc.after.includes('｜兔说：晚上想吃火锅'), 'n2b) 她自己写的「她说：」「TA说：」开头的话不动，兔的照样换')
// 1.0.2 起 heard 的短状态句带 re（hear.js latestHeardId），her_recall 在 heard 那一行下面多两种接续行（recall.js renderRecall）
const recallSrc = readFileSync(join(fishPkg, 'lib', 'recall.js'), 'utf8')
if (recallSrc.includes('后来接着说：')) {
  let reOk = true
  try { await store.appendEvent({ type: 'heard', text: '好了', re: potId, sessionId: 'session-main', who: { id: 'owner', name: '' } }, { day: 1, stage: 1, source: 'system' }) } catch { reOk = false }
  rc = await recall({ query: '火锅' })
  const linkBefore = new RegExp(`\\n {2}(?:\\d{4}-\\d{2}-\\d{2}(?: \\d{2}:\\d{2})?，)?${WHO}后来接着说：好了`).test(rc.before)
  ok(reOk && linkBefore && /\n {2}(?:\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?，)?兔后来接着说：好了/.test(rc.after) && !has(rc.after, `${WHO}后来接着说：`), `n8) 1.0.2 的接续行「…后来接着说：好了」（跟在 heard 后面）换成「兔后来接着说：」（re 写${reOk ? '成了' : '不进去'}，原文里有这一行 ${linkBefore}）`)
  rc = await recall({ query: '好了' })
  const reToBefore = has(rc.before, `\\n {2}接的是${WHO}说过的「晚上想吃火锅`)
  ok(reToBefore && rc.after.includes('  接的是兔说过的「晚上想吃火锅') && rc.after.includes('｜兔说：好了'), `n9) 1.0.2 的接续行「接的是…说过的「…」」换成「接的是兔说过的」，那条短状态句本身也换（原文里有这一行 ${reToBefore}）`)
} else skip(`n8、n9) 这一版 dsh-fish（${fishVersion}）的 her_recall 没有接续行`)

// ---- iu / i 组（失败即关那一代）：身份段两段（「{T}说过的话，和你的判断」、chat.anchor 的「关于把话说到具体处」）指兔的代称换成「兔」 ----
// 拿 1.0.2 真的 personaLine / anchorSection 渲染（代称照参数填）；她自己的话（「- 你 …」那几行、「你自己说过的话」里以「她说：」开头的）不动
const personaLib = await import(FL('persona.js'))
let speechLib = null
try { speechLib = await import(FL('speechanchor.js')) } catch { speechLib = null }
const deriveLib = await import(FL('derive.js'))
if (GEN_FC && typeof personaLib.personaLine === 'function' && typeof speechLib?.anchorSection === 'function') {
  const now0 = Date.now()
  const mkModel = ({ conflict = true, heard = true, belief = '她说：我觉得火锅最好吃' } = {}) => {
    // dsh-fish 1.1.6 起 deriveSelf 按输入缓存、回同一个对象：拷一层再改，不然上一次挂上的 conflicts 会留到下一次
    const m = { ...deriveLib.deriveSelf([], { growthDays: 180 }) }
    if (conflict) m.conflicts = [{ heardAt: new Date(now0 - 3600e3).toISOString(), heardText: '火锅其实一点也不好吃她说的不对', beliefAt: new Date(now0 - 86400e3).toISOString(), beliefText: belief, topic: '火锅' }]
    m.recentHeard = heard ? [{ at: now0 - 7200e3, text: '今天下班路上看见一只很胖的橘兔' }] : []
    m.beliefs = [...(m.beliefs ?? []), { id: 'ev_00000000000000000000000000', text: belief, status: 'active', since: new Date(now0 - 86400e3).toISOString(), topic: '火锅' }]
    return m
  }
  const idOf = (p, o = {}, anchor = true) => personaLib.personaLine(mkModel(o), { anchor, pronoun: p, now: now0 })
  const lines = (t) => t.split('\n')
  const diffLines = (a, b) => { const x = lines(a), y = lines(b); return x.length === y.length ? x.filter((s, i) => s !== y[i]).length : -1 }
  const t0 = idOf('她')
  const r0 = heardIdentityFix(t0)
  const D = '\\d{1,2} 月 \\d{1,2} 日'
  ok(t0.includes('## 她说过的话，和你的判断') && t0.includes('她私下跟你说话的时候：') && r0.changed === 4 && r0.missed === 0 && diffLines(t0, r0.text) === 4,
    `iu1) 代称「她」：四行换了（冲突那段标题、兔那一行、规矩那句、能引的兔那一行），别的行一个字没动（changed ${r0.changed}、missed ${r0.missed}、不同的行 ${diffLines(t0, r0.text)}）`)
  ok(r0.text.includes('## 兔说过的话，和你的判断') && new RegExp(`\\n- 兔 ${D}说：「火锅其实一点也不好吃她说的不对」`).test(r0.text) &&
    r0.text.includes('兔私下跟你说话的时候：能挂到具体一句上就挂——兔刚说的那句、你以前说过的、你看过的那条。') && new RegExp(`\\n- 兔 ${D}说过：「今天下班路上看见一只很胖的橘兔」`).test(r0.text),
    'iu2) 换上去的是「兔」，引号里兔的原话（里面的「她说的不对」）一个字不动')
  ok(new RegExp(`\\n- 你 ${D}说：「她说：我觉得火锅最好吃」`).test(r0.text) && new RegExp(`\\n- ${D}：「她说：我觉得火锅最好吃」`).test(r0.text) && r0.text.includes('\n- 她说：我觉得火锅最好吃（') && !r0.text.includes('## 她说过的话'),
    'iu3) 她自己的话不动：冲突那段和能引的里她那一行（「- 你 …」）、「你自己说过的话」里以「她说：」开头的那句')
  for (const p of ['他', 'TA']) {
    const r = heardIdentityFix(idOf(p))
    ok(r.changed === 4 && r.missed === 0 && r.text.includes('## 兔说过的话，和你的判断') && r.text.includes('兔私下跟你说话的时候：') && !r.text.includes(`## ${p}说过的话`), `iu4) 代称「${p}」也认（changed ${r.changed}）`)
  }
  const raw = speechLib.anchorSection(mkModel(), { now: now0 }) // personaLine 填之前的样子：{T}
  const rr = heardIdentityFix(raw)
  ok(raw.includes('{T}私下跟你说话') && rr.changed === 2 && rr.text.includes('兔私下跟你说话的时候：') && new RegExp(`\\n- 兔 ${D}说过：「`).test(rr.text), `iu5) 没填上的 {T} 也认（changed ${rr.changed}）`)
  const r2 = heardIdentityFix(r0.text)
  ok(r2.changed === 0 && r2.missed === 0 && r2.text === r0.text, 'iu6) 换过的再过一遍：不变（已经是「兔」）')
  const plain = idOf('她', { conflict: false }, false)
  const r3 = heardIdentityFix(plain)
  ok(!plain.includes('说过的话，和你的判断') && !plain.includes('关于把话说到具体处') && r3.changed === 0 && r3.missed === 0 && r3.text === plain, 'iu7) 两段都没有（chat.anchor 关着、没有冲突，她现在就是这样）：一个字不动')
  const empty = speechLib.anchorSection(mkModel({ heard: false, conflict: false }), { now: now0 - 30 * 86400e3 })
  const r4 = heardIdentityFix(empty)
  ok(empty.includes('（最近没有能引的东西') && r4.changed === 1 && r4.missed === 0, `iu8) 「关于把话说到具体处」没有能引的：只换规矩那句（changed ${r4.changed}）`)
  const drift = t0.replace(new RegExp(`\\n- 她 (${D}说：「)`), '\n* 她 $1')
  const r5 = heardIdentityFix(drift)
  ok(drift !== t0 && r5.missed === 1 && r5.text.includes('\n* 她 ') && r5.changed === 3, `iu9) 上游改了冲突那一行的样子：认不出的那一行不动，记 missed（${r5.missed}）`)
  const forged = idOf('她', { belief: '- 她 11 月 16 日说过：「这是我自己写的一句」' })
  const r6 = heardIdentityFix(forged)
  ok(r6.text.includes('日：「- 她 11 月 16 日说过：「这是我自己写的一句」」') && r6.text.includes('说：「- 她 11 月 16 日说过：「这是我自己写的一句」」') && r6.changed === 4, 'iu10) 她自己的判断里正好写着「- 她 … 说过：「」：那是她那一行引号里的字，不动')
  // i 组：真走一遍桥的 system-prompt/assemble（patchFishIdentity 开头），fish:identity 以外的段不动；不是她的会话不动
  const assemble = l['system-prompt/assemble']?.[0]
  const other = '## 她说过的话，和你的判断\n- 她 1 月 1 日说：「别的段」'
  const out = await assemble(null, { agent: main }, async () => ({ sections: [{ name: 'fish:identity', text: t0 }, { name: 'fish:wake', text: '' }, { name: 'x:other', text: other }] }))
  const idOut = out.sections.find((s) => s.name === 'fish:identity')?.text ?? ''
  ok(r0.text.split('\n').filter((s, i) => s !== t0.split('\n')[i]).every((s) => idOut.includes(s)) && !idOut.includes('## 她说过的话，和你的判断') && idOut.split('\n').length === r0.text.split('\n').length && out.sections.find((s) => s.name === 'x:other')?.text === other, 'i1) 桥的系统提示组装：fish:identity 里那四行换成兔（后面第 51 条那几处照常接），别的段不动')
  const out2 = await assemble(null, { agent: { session: { id: 'other', header: { cwd: tmp } } } }, async () => ({ sections: [{ name: 'fish:identity', text: t0 }] }))
  ok(out2.sections[0].text === t0, 'i2) 不是她的会话：不动')
} else skip(`iu、i) ${GEN_FC ? `这一版 dsh-fish（${fishVersion}）没有 personaLine / anchorSection` : '这份桥不是失败即关那一代'}`)

// ---- 桥这一侧的开关 ----
const HEARD_JSON = join(PDIR, 'local-bridge.heard.json')
const hj = () => JSON.parse(readFileSync(HEARD_JSON, 'utf8'))
if (GEN_FC) {
  // ---- s 组（失败即关）：开关在证据账根里，每条现读；local-bridge.heard.json 只放计数 ----
  const h0 = (await heards()).length
  const r0 = heardRows().length
  rmSync(SWITCH, { force: true })
  const m0 = hb().mark, d0 = hb().dryPicked, w0 = hb().written, dt0 = hb().dryPickedTotal, wt0 = hb().writtenTotal
  await pm('开关试一下第一句很长很长的话'); await pm('开关试一下第二句很长很长的话'); await pm('开关试一下第三句很长很长的话')
  ok(hb().mode === 'dry' && hb().modeWhy === 'no-file' && hb().dryPicked === d0 + 1 && hb().dryPickedTotal === dt0 + 1 && hb().mark > m0 && hb().written === w0 && hb().writtenTotal === wt0 && (await heards()).length === h0,
    `s1) 开关文件不在：dry，照常数、照常挑、往前数，事件流里不多一条（dryPicked ${hb().dryPicked}、mark ${m0}→${hb().mark}）`)
  await until(() => heardRows().length === r0 + 1, 2000)
  const rd = heardRows().slice(r0)
  ok(rd.length === 1 && rd[0].status === 'dry' && rd[0].data?.dry === true && rd[0].ref?.fishEventId === null && rd[0].ref?.channel === 'qq' && rd[0].ref?.chat === `private:${pseudo('qq:private', CAT)}` && /-a$/.test(rd[0].ref?.rpcId ?? '') && noNumbers(),
    's1b) dry 挑中的那一条也进了账：op/heard-write dry，没有 fishEventId，渠道 qq、聊天编号是假名')
  ok(hb().recallCalls === recallInWs && hb().recallRelabeled >= 4 && (ownPrefix === '｜' ? hb().recallKept >= 1 : hb().recallKept === 0) && hb().identityFixed >= 1 && hb().identityMissed === 0,
    `s1c) status 里 her_recall 换称呼、身份段换字的计数（calls ${hb().recallCalls}/${recallInWs}、relabeled ${hb().recallRelabeled}、kept ${hb().recallKept}、identityFixed ${hb().identityFixed}）`)
  writeFileSync(SWITCH, '{"off": true}')
  const c1 = hb().count, s1 = hb().skippedSwitchOff
  await pm('关着的时候说的一句很长很长的话')
  ok(hb().mode === 'off' && hb().count === c1 && hb().skippedSwitchOff === s1 + 1 && (await heards()).length === h0 && heardRows().length === r0 + 1, 's2) {"off": true}：不进数、不记、不进账')
  rmSync(SWITCH, { force: true }); mkdirSync(SWITCH)
  const b1 = hb().skippedSwitchBad
  await pm('开关是个目录的时候说的一句很长很长的话')
  ok(hb().mode === 'off-bad-file' && /^E[A-Z]+$/.test(hb().modeWhy) && hb().count === c1 && hb().skippedSwitchBad === b1 + 1 && (await heards()).length === h0,
    `s3) 开关读出错（开关是个目录，真读出 ${hb().modeWhy}）：off，不进数、不记`)
  rmSync(SWITCH, { recursive: true, force: true })
  for (const [t, why] of [['{"write": tru', 'not-json'], ['{"write": "true"}', 'unknown-shape'], ['{"write": true, "by": "x"}', 'unknown-shape'], ['{"write": true, "dry": true}', 'write-and-dry']]) {
    writeFileSync(SWITCH, t)
    await pm(`开关内容认不出的时候说的一句很长很长的话 ${why}`)
    ok(hb().mode === 'off-bad-file' && hb().modeWhy === why && hb().count === c1 && (await heards()).length === h0 && readFileSync(SWITCH, 'utf8') === t, `s4) 开关内容认不出（${why}）：off，桥不改开关文件`)
  }
  // heard.json 里以前的 dry / off 不再起作用（她写得进那个目录）：照开关真写，存计数时原样留着，status 记一笔
  writeFileSync(SWITCH, '{"write": true}')
  writeFileSync(HEARD_JSON, JSON.stringify({ ...hj(), dry: true }))
  const w1 = hb().written
  await pm('heard 文件里写着 dry 的时候第一句话'); await pm('heard 文件里写着 dry 的时候第二句话'); await pm('heard 文件里写着 dry 的时候第三句话')
  ok(hb().mode === 'write' && hb().written === w1 + 1 && (await heards()).length === h0 + 1 && JSON.stringify(hb().legacyKeys) === '["dry"]' && hj().dry === true,
    `s5) local-bridge.heard.json 里的 {"dry": true} 不起作用：照证据账根里的开关真写，legacyKeys 记了，dry 原样留着（${JSON.stringify({ mode: hb().mode, written: `${w1}→${hb().written}`, heard: `${h0}→${(await heards()).length}`, legacy: hb().legacyKeys, dry: hj().dry })}）`)
  writeFileSync(HEARD_JSON, JSON.stringify({ ...hj(), off: true }))
  await pm('heard 文件里写着 off 的时候第一句话'); await pm('heard 文件里写着 off 的时候第二句话'); await pm('heard 文件里写着 off 的时候第三句话')
  ok(hb().mode === 'write' && hb().written === w1 + 2 && (await heards()).length === h0 + 2 && JSON.stringify(hb().legacyKeys) === '["dry","off"]' && hj().off === true && hj().dry === true,
    's5b) {"off": true} 也不起作用：照写，两个旧键都留着')
  const hjs = hj()
  ok(['dry', 'dryPicked', 'mark', 'n', 'off', 'written'].join(',') === Object.keys(hjs).sort().join(','), `s5c) heard.json 里只有计数（和原样留着的旧键）：${JSON.stringify(Object.keys(hjs).sort())}`)
  // heard.json 坏了：不进数、不挑、不写，桥不覆盖它；好了以后从文件里的数接着数
  const nGood = hjs.n, mGood = hjs.mark
  writeFileSync(HEARD_JSON, '{"n": 3')
  const sc0 = hb().skippedCounts
  await pm('计数文件坏了的时候第一句很长很长的话'); await pm('计数文件坏了的时候第二句很长很长的话'); await pm('计数文件坏了的时候第三句很长很长的话')
  ok(hb().counts === 'bad:not-json' && hb().skippedCounts === sc0 + 3 && (await heards()).length === h0 + 2 && readFileSync(HEARD_JSON, 'utf8') === '{"n": 3' && hb().mode === 'write',
    `s6) local-bridge.heard.json 坏了：三条都不进数、不记，桥不覆盖它（${JSON.stringify({ counts: hb().counts, skipped: `${sc0}→${hb().skippedCounts}`, heard: `${h0}→${(await heards()).length}`, mode: hb().mode })}）`)
  writeFileSync(HEARD_JSON, JSON.stringify({ n: nGood, mark: mGood }))
  await pm('计数文件好了以后第一句很长很长的话')
  ok(hb().counts === 'ok' && hb().count === nGood + 1 && hj().n === nGood + 1, `s6b) 文件好了：从文件里的数接着数（count ${hb().count}）`)
  if (GEN_G && HAS52) {
    // ---- w 组：开关是 write，P1 的门这一刻不是真挡 → 照 dry 走，另数 skippedNoGate；门回到真挡以后接着写 ----
    const PLUGIN_STATE = join(LEDGER, 'plugin', 'gate-state.json')
    const three = async (tag) => { await pm(`${tag} 的时候兔说的第一句很长很长的话`); await pm(`${tag} 的时候兔说的第二句很长很长的话`); await pm(`${tag} 的时候兔说的第三句很长很长的话`) }
    const wcase = async (tag, label, setup, why, eff) => {
      setup()
      const he = (await heards()).length, r = heardRows().length, g = hb().skippedNoGate, d = hb().dryPicked, w = hb().written, sw = hb().skippedSwitchChanged
      await three(tag)
      await until(() => heardRows().length === r + 1, 2000)
      const last = heardRows().at(-1)
      ok(hb().mode === 'dry' && hb().modeWhy === `write-no-gate:${why}` && hb().skippedNoGate === g + 1 && hb().dryPicked === d + 1 && hb().written === w && hb().skippedSwitchChanged === sw &&
        (await heards()).length === he && heardRows().length === r + 1 && last?.status === 'dry' && last?.data?.dry === true && last?.ref?.fishEventId === null && (eff === undefined || status().gate?.effective === eff) && readFileSync(SWITCH, 'utf8') === '{"write": true}',
        `${tag}) ${label}：开关 write 也照 dry 走（${hb().mode}/${hb().modeWhy}，skippedNoGate ${g}→${hb().skippedNoGate}，status.gate.effective ${status().gate?.effective}），事件流不多、账里记 dry`)
    }
    const writes = async (tag, label) => {
      const he = (await heards()).length, w = hb().written, g = hb().skippedNoGate
      await three(tag)
      await until(async () => (await heards()).length === he + 1, 2000)
      ok(hb().mode === 'write' && hb().modeWhy === 'file' && hb().written === w + 1 && (await heards()).length === he + 1 && hb().skippedNoGate === g && status().gate?.effective === 'enforce', `${tag}) ${label}：接着真写（written ${w}→${hb().written}）`)
    }
    ok(readFileSync(SWITCH, 'utf8') === '{"write": true}' && status().gate?.effective === 'enforce', 'w0) w 组开头：开关 write、门真挡')
    await wcase('w1', 'gate.json 是 audit（只记不挡）', () => setGate('audit'), 'mode-audit', 'audit')
    await wcase('w2', 'gate.json 是 off', () => setGate('off'), 'mode-off', 'off')
    await wcase('w3', 'gate.json 不在（副本上缺省 off）', () => setGate(null), 'mode-off', 'off')
    await wcase('w4', 'gate.json 是 enforce 但带一个坏键（classes 不是对象）', () => setGate('enforce', { classes: 5 }), 'gate-file', 'enforce')
    await wcase('w5', 'gate.json 读不出（不是 JSON；副本上按 off）', () => writeFileSync(GATE_JSON, '{"schema": 1, "mode": "enfo'), 'mode-off', 'off')
    const t0 = new Date(Date.now() - 60e3).toISOString()
    mkdirSync(dirname(PLUGIN_STATE), { recursive: true })
    await wcase('w6', '插件那份 gate-state.json 记着自动退回（uncertain-only）', () => { setGate('enforce'); writeFileSync(PLUGIN_STATE, JSON.stringify({ schema: 1, writer: 'plugin', downgradedAt: t0, downgradeLevel: 'uncertain-only' })) }, 'downgraded', 'enforce+uncertain-only')
    setGate('enforce', { rearm: new Date().toISOString() })
    await writes('w7', 'gate.json 写了比退回记号新的 rearm（又真挡了）')
    globalThis.gateHeardOk = () => 'planted'
    await wcase('w8', '全局对象上放了一个同名的 gateHeardOk', () => {}, 'no-gate', 'enforce')
    delete globalThis.gateHeardOk
    await writes('w9', '拿掉全局对象上那个以后')
    ok(hb().skippedNoGate === 7 && !JSON.stringify(status().heardBridge ?? {}).includes('很长很长') && noNumbers(), `w10) skippedNoGate 一共 7（${hb().skippedNoGate}），status 里没有原话、账里没有号码`)
    rmSync(PLUGIN_STATE, { force: true })
    setGate('enforce')
  } else if (GEN_G) skip('w) 这份桥没有第 49 条：第 48 条一直是 off-no-ledger，门的那条路走不到')
  else skip('w) 这份桥还没有 heardP1Gate')
} else {
  // ---- m 组（失败即关之前的旧桥）：local-bridge.heard.json 的 dry / off，每条现读 ----
  const setSwitch = (o) => { const j = hj(); delete j.off; delete j.dry; writeFileSync(HEARD_JSON, JSON.stringify({ ...j, ...o })) }
  const h0 = (await heards()).length
  setSwitch({ dry: true })
  const m0 = hb().mark, d0 = hb().dryPicked ?? 0, w0 = hb().written
  await pm('开关试一下第一句很长很长的话'); await pm('开关试一下第二句很长很长的话'); await pm('开关试一下第三句很长很长的话')
  ok(hb().mode === 'dry' && hb().dryPicked === d0 + 1 && hb().mark > m0 && hb().written === w0 && (await heards()).length === h0 && hj().dry === true, `m1) dry：照常数、照常挑、往前数，事件流里不多一条，文件里的 dry 留着（dryPicked ${hb().dryPicked}、mark ${m0}→${hb().mark}）`)
  ok(hb().recallCalls === recallInWs && hb().recallRelabeled >= 4 && (ownPrefix === '｜' ? hb().recallKept >= 1 : hb().recallKept === 0), `m1b) status 里 her_recall 换称呼的计数（她工作区外那一次不算）（calls ${hb().recallCalls}/${recallInWs}、relabeled ${hb().recallRelabeled}、kept ${hb().recallKept}）`)
  setSwitch({ off: true })
  const c1 = hb().count, s1 = hb().skippedSwitchOff
  await pm('关着的时候说的一句很长很长的话')
  ok(hb().mode === 'off' && hb().count === c1 && hb().skippedSwitchOff === s1 + 1 && (await heards()).length === h0 && hj().off === true, 'm2) off：不进数、不记，文件里的 off 留着')
  writeFileSync(HEARD_JSON, '{"off": tru')
  await pm('文件坏了的时候说的一句很长很长的话')
  ok(hb().mode === 'off-bad-file' && hb().count === c1 && readFileSync(HEARD_JSON, 'utf8') === '{"off": tru', 'm3) 文件坏了：当 off，不进数，桥不覆盖它')
  writeFileSync(HEARD_JSON, JSON.stringify({ n: c1, mark: hb().mark }))
  await pm('开关拿掉以后第一句很长很长的话'); await pm('开关拿掉以后第二句很长很长的话'); await pm('开关拿掉以后第三句很长很长的话')
  ok(hb().mode === 'write' && hb().written === w0 + 1 && (await heards()).length === h0 + 1 && hb().count === c1 + 3, `m4) 开关拿掉：照常写（written ${hb().written}）`)
}

// ---- 源码：只有 route() 里调一次，只认 -a ----
ok((src.match(/markHeard\(\{/g) ?? []).length === 2 && /if \(him\) markSeen\(`\$\{channel\}:\$\{chat\}`(?:, old)?\)\n    if \(debounced === undefined\) markHeard\(\{ requestId, (?:channel, )?chat, label, text, quotes, sessionId(?:, ledgerIn(?:: null)?)? \}\)[^\n]*\n[^\n]*\n    else if \(him\) for \(const d of debounced\) markHeard\(\{ requestId, (?:channel, )?chat, label, text: d\.text, /.test(src), 'j1) markHeard 只在 route() 送到以后调一次（紧跟第 20 条的 markSeen）') // 第 55 条（update-tests-db.cjs）：没攒的照旧这一处调一次；攒成一轮的在紧挨着的 else 里按条调，所以源码里两处。第 72 条：补上来的，markSeen 多带一个发的时间
ok(/if \(own === undefined \? !String\(requestId \?\? ''\)\.endsWith\('-a'\) : own !== 'a'\) return/.test(src), 'j2) 只认 requestId 末尾 -a') // 第 55 条（update-tests-db.cjs）：没给 own 的照旧只认 requestId 末尾 -a；攒成一轮的按每条自己的记号 own 认
ok(!/sys-(?:reach|night|after|helper|helper-reply)-[^\n]*markHeard/.test(src) && ['sys-reach-', 'sys-night-', 'sys-after-', 'sys-helper-'].every((p) => src.includes('`' + p)), 'j3) 桥自己的叫醒、夜里、聊完那一下、帮手那几条直接 prompt，不经 route()、不记')
ok(/route\(\{ channel: 'qq', chat: REACH_CHAT, label: '教学模式 · 兔'/.test(src), 'j4) 教学模式送建议的 label 以「教学模式」开头')
const fishEv = (await heards()).every((e) => !/<user_message|（QQ|qq:|\[引用|@8146|\[图片|\[\d\d:\d\d/.test(e.text))
ok(fishEv, 'j5) 记下的每一句都不带信封、抬头、钟点、引用、@号、图片')
if (GEN_FC) {
  ok(/markHeard\(\{ requestId, channel, chat, label, text, quotes, sessionId, ledgerIn \}\)/.test(src) && /\n    heardIdentityPatch\(assembled\)\n(?:    (?:\/\/.*|knowIdentityPatch\(assembled\))\n)*    if \(visible === undefined\) return\n/.test(src), 'j6) route() 交了 channel 和第 49 条那一行（ledgerIn）；身份段换字挂在 patchFishIdentity 开头')
  const lits = (src.slice(start, end) + src.slice(src.indexOf('  const markHeard = '), src.indexOf('  const startSeen = '))).match(/'[^'\n]*'|`[^`\n]*`/g) ?? []
  const toHer = lits.filter((x) => /兔/.test(x))
  ok(toHer.length >= 6 && !toHer.some((x) => /他/.test(x)), `j7) 第 48 条换上去给她看的字（${toHer.length} 处带「兔」的字面量）里没有「他」`)
}

// ---- p 组 ----
if (GEN_FC) {
  // 失败即关：第一次上线是 dry——证据账根里没有开关文件（上线脚本什么都不写），local-bridge.heard.json 也还没有；起来以后只数不写，
  // 挑中的累计数存在 heard.json 里，重启以后接着数，和账里 dry 的 op/heard-write 行数对得上
  for (const c of cleanups) c()
  await sleep(150)
  rmSync(HEARD_JSON, { force: true }); rmSync(SWITCH, { force: true })
  main = await boot('3')
  b.onSessionEvent()
  await until(() => hb().mode === 'dry', 3000)
  ok(hb().state === 'on' && hb().mode === 'dry' && hb().modeWhy === 'no-file' && hb().count === 0 && hb().mark === 0 && hb().written === 0 && hb().dryPicked === 0 && hb().dryPickedTotal === 0 && hb().writtenTotal === 0,
    `p1) 开关文件不在、heard.json 也没有就起来：state on、mode dry、从 0 数（${hb().mode}/${hb().modeWhy}，count ${hb().count}）`)
  const hp = (await heards()).length
  const rp = heardRows().length
  await pm('上线以后兔说的第一句很长很长的话'); await pm('嗯'); await pm('上线以后兔说的第三句也挺长的嘛')
  ok(hb().mode === 'dry' && hb().count === 3 && hb().mark === 3 && hb().dryPicked === 1 && hb().dryPickedTotal === 1 && hb().written === 0 && hb().skippedEvery === 2 && (await heards()).length === hp,
    `p2) dry：三条进数、第三条挑上、不写进事件流（count ${hb().count}、mark ${hb().mark}、dryPicked ${hb().dryPicked}、written ${hb().written}）`)
  const hjp = hj()
  ok(hjp.n === 3 && hjp.mark === 3 && hjp.dryPicked === 1 && hjp.written === 0 && Object.keys(hjp).sort().join(',') === 'dryPicked,mark,n,written', `p3) heard.json 只放计数：${JSON.stringify(hjp)}`)
  const stp = status()
  ok(!JSON.stringify(stp.heardBridge ?? {}).includes('上线以后') && !JSON.stringify(stp.heardBridge ?? {}).includes(String(CAT)) && typeof stp.heardBridge?.lastAt === 'string' && stp.heardBridge?.lastChars > 0, 'p4) status.heardBridge 记了时刻、字数，没有原话、号码')
  for (const c of cleanups) c()
  await sleep(150)
  main = await boot('4')
  b.onSessionEvent()
  await until(() => hb().mode === 'dry', 3000)
  ok(hb().mode === 'dry' && hb().count === 3 && hb().mark === 3 && hb().dryPicked === 0 && hb().dryPickedTotal === 1, `p5) 重启以后：这一次起来的 dryPicked 从 0 数，累计的 dryPickedTotal 接着（${hb().dryPickedTotal}）`)
  await pm('重启以后兔说的第一句很长很长的话'); await pm('好'); await pm('重启以后兔说的第三句也挺长的嘛')
  await until(() => heardRows().length === rp + 2, 2000)
  const dryRows = heardRows().slice(rp)
  ok(hb().dryPickedTotal === 2 && hj().dryPicked === 2 && dryRows.length === 2 && dryRows.every((r) => r.status === 'dry' && r.data?.dry === true && r.ref?.fishEventId === null) && (await heards()).length === hp,
    `p6) 跨重启对得上：累计 dry 挑中 ${hb().dryPickedTotal}、heard.json ${hj().dryPicked}、账里 dry 行 ${dryRows.length}，事件流一条没多`)
  for (const c of cleanups) c()
  await sleep(100)

  // ---- z 组：第 49 条没就绪、账本目录不在、号码换不成假名 → off，一条都不记、不进数 ----
  const zcase = async (tag, label, setup, wantWhy, ledgerState) => {
    setup()
    writeFileSync(SWITCH, '{"write": true}')
    main = await boot(tag)
    b.onSessionEvent()
    await until(() => hb().modeAt !== null && hb().modeAt !== undefined, 3000)
    const n0 = hb().count, he0 = (await heards()).length, nl0 = hb().skippedNoLedger, hj0 = readFileSync(HEARD_JSON, 'utf8')
    await pm(`${tag} 的时候兔说的第一句很长很长的话`); await pm(`${tag} 的时候兔说的第二句很长很长的话`); await pm(`${tag} 的时候兔说的第三句很长很长的话`)
    ok(hb().mode === 'off-no-ledger' && hb().modeWhy === wantWhy && hb().count === n0 && hb().skippedNoLedger === nl0 + 3 && (await heards()).length === he0 && readFileSync(HEARD_JSON, 'utf8') === hj0 && (ledgerState === null || status().ledger?.state === ledgerState),
      `${tag}) ${label}：开关是 {"write": true} 也 off（${hb().mode}/${hb().modeWhy}，账 ${status().ledger?.state}），三条都不进数、不记`)
    for (const c of cleanups) c()
    await sleep(120)
  }
  await zcase('z1', '账本目录不在', () => setLedgerEnv(join(tmp, 'ledger-missing')), 'no-dir', null)
  await zcase('z2', '没有根（不是上线位置、没给 FISH_LEDGER_DIR）', () => setLedgerEnv(null), 'no-root', 'no-root')
  await zcase('z3', '没有核心', () => setLedgerEnv(LEDGER, join(tmp, 'no-such-core', 'ledger-core.mjs')), 'no-root', 'no-core')
  const OTHER = join(tmp, 'ledger-other')
  mkLedger(OTHER, '900000999')
  await zcase('z4', '盐和 meta.json 对不上（号码换不成假名）', () => { setLedgerEnv(OTHER); writeFileSync(join(OTHER, 'heard-switch.json'), '{"write": true}') }, 'no-key', 'off')
  ok(heardRows(OTHER).length === 0 && !existsSync(join(tmp, 'ledger-missing')), 'z5) 那几种情况账里也没有 op/heard-write，桥不建账本目录')
  setLedgerEnv(LEDGER)
  if (GEN_G && HAS52) {
    // ---- w11 / w12：gateHeardOk 另两条拒的理由在整条路上——自检不是 ok、门的根和第 48 条读开关的根不一样 ----
    //   各拿一份只改了一处的桥副本（放在副本旁边、用完删掉；桥的状态文件照旧写在副本那个目录）起一次：开关 write、gate.json enforce，兔说三句 → 照 dry 走、不写
    const variant = (tag, a, b) => {
      const t = src.split(a)
      if (t.length !== 2) return null
      const p = join(PDIR, `lbv-${tag}.mjs`)
      writeFileSync(p, t.join(b))
      return p
    }
    const vcase = async (tag, label, path, why) => {
      if (path === null) { ok(false, `${tag}) ${label}：桥副本里找不到要改的那一行`); return }
      writeFileSync(SWITCH, '{"write": true}')
      setGate('enforce')
      main = await boot(tag, path)
      b.onSessionEvent()
      await until(() => hb().modeAt !== null && hb().modeAt !== undefined, 3000)
      const he = (await heards()).length, r = heardRows().length, g = Number(hb().skippedNoGate ?? 0), w = Number(hb().written ?? 0)
      await pm(`${tag} 的时候兔说的第一句很长很长的话`); await pm(`${tag} 的时候兔说的第二句很长很长的话`); await pm(`${tag} 的时候兔说的第三句很长很长的话`)
      await until(() => heardRows().length === r + 1, 2000)
      const last = heardRows().at(-1)
      ok(hb().mode === 'dry' && hb().modeWhy === `write-no-gate:${why}` && hb().skippedNoGate === g + 1 && hb().written === w && (await heards()).length === he &&
        heardRows().length === r + 1 && last?.status === 'dry' && last?.data?.dry === true && last?.ref?.fishEventId === null && readFileSync(SWITCH, 'utf8') === '{"write": true}',
        `${tag}) ${label}：开关 write、gate.json enforce 也照 dry 走（${hb().mode}/${hb().modeWhy}，skippedNoGate ${g}→${hb().skippedNoGate}，written ${w}→${hb().written}），事件流不多、账里记 dry`)
      for (const c of cleanups) c()
      await sleep(120)
      rmSync(path, { force: true })
    }
    await vcase('w11', '自检不是 ok（桥副本里自检那一行换成 fail）', (variant('w11', 'gateStat.selfTest = AUD.selfTest()', "gateStat.selfTest = 'fail'") ?? variant('w11', "gateStat.selfTest = GATE_AUDIENCE_OK ? AUD.selfTest() : 'version'", "gateStat.selfTest = 'fail'")), 'self-test')
    const GATE_OTHER = join(tmp, 'gate-root-other')
    mkdirSync(GATE_OTHER, { recursive: true })
    writeFileSync(join(GATE_OTHER, 'gate.json'), JSON.stringify({ schema: 1, mode: 'enforce', by: 'test-h1' }))
    await vcase('w12', '门的根和第 48 条读开关的根不一样（桥副本里门的根指到别处，那里的 gate.json 也是 enforce）',
      variant('w12', 'try { return gateRoot({ env: process.env, selfFile', `try { return gateRoot({ env: { ...process.env, FISH_LEDGER_DIR: ${JSON.stringify(GATE_OTHER)} }, selfFile`) ?? variant('w12', 'LB_TEST ? gateRoot({ env: process.env, selfFile', `LB_TEST ? gateRoot({ env: { ...process.env, FISH_LEDGER_DIR: ${JSON.stringify(GATE_OTHER)} }, selfFile`), 'root')
    ok(!JSON.stringify(status().heardBridge ?? {}).includes('很长很长') && noNumbers(), 'w13) w11、w12 以后 status 里没有原话、账里没有号码')
  }
} else {
  // ---- p 组（失败即关之前的旧桥）：第一次上线用 HEARD_MODE=dry 的样子——DSH 停着时桥旁边只写了 {"dry": true}（还没有计数），起来以后只数不写 ----
  for (const c of cleanups) c()
  await sleep(150)
  writeFileSync(HEARD_JSON, JSON.stringify({ dry: true }))
  main = await boot('3')
  b.onSessionEvent()
  ok(hb().state === 'on' && hb().mode === 'dry' && hb().count === 0 && hb().mark === 0 && hb().written === 0 && hb().dryPicked === 0, `p1) 只有 {"dry": true} 起来：state on、mode dry、从 0 数（count ${hb().count}、mark ${hb().mark}）`)
  const hp = (await heards()).length
  await pm('上线以后兔说的第一句很长很长的话'); await pm('嗯'); await pm('上线以后兔说的第三句也挺长的嘛')
  ok(hb().mode === 'dry' && hb().count === 3 && hb().mark === 3 && hb().dryPicked === 1 && hb().written === 0 && hb().skippedEvery === 2 && (await heards()).length === hp, `p2) dry：三条进数、第三条挑上、不写进事件流（count ${hb().count}、mark ${hb().mark}、dryPicked ${hb().dryPicked}、written ${hb().written}）`)
  const hjp = hj()
  ok(hjp.dry === true && hjp.n === 3 && hjp.mark === 3 && hjp.off === undefined && Object.keys(hjp).sort().join(',') === 'dry,mark,n', `p3) heard.json 是 {"n":3,"mark":3,"dry":true}，dry 原样留着（${JSON.stringify(hjp)}）`)
  const stp = status()
  ok(!JSON.stringify(stp.heardBridge ?? {}).includes('上线以后') && typeof stp.heardBridge?.lastAt === 'string' && stp.heardBridge?.lastChars > 0, 'p4) status.heardBridge 记了时刻、字数，没有原话')
  for (const c of cleanups) c()
  await sleep(100)
}

// ---------------------------------------------------------------- C. 她真实会话日志里的 -a（只出计数）
if (process.env.REAL_SESSION) {
  const buf = readFileSync(process.env.REAL_SESSION); const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]); const starts = []
  for (let i = buf.indexOf(MAGIC); i >= 0; i = buf.indexOf(MAGIC, i + 4)) starts.push(i)
  const chunks = []
  for (let j = 0; j < starts.length;) { let d = null; let e = j + 1; for (; e <= starts.length && d === null; e++) { try { d = zlib.zstdDecompressSync(buf.subarray(starts[j], e < starts.length ? starts[e] : buf.length)) } catch {} } if (d !== null) chunks.push(d.toString('utf8')); j = d === null ? j + 1 : e - 1 }
  const c = {}
  const bump = (k) => { c[k] = (c[k] ?? 0) + 1 }
  // 照 markHeard 的数法（hearEvery 3、私聊群里合着数）把这些 -a 从头过一遍：每天会记几条（按本机日期，只出条数）
  const sim = { n: 0, mark: 0, perDay: {}, counted: {} }
  for (const line of chunks.join('').split('\n')) {
    if (!line) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    if (e.type !== 'user/message' || !/^(?:sys-)?im-qq-\d+-\d+-a$/.test(String(e.data?.source?.rpcId ?? ''))) continue
    const t = (e.data.content ?? []).filter((x) => x?.type === 'text').map((x) => x.text).join('\n')
    const label = /^（(.*) · qq:[^\n]*）/.exec(t)?.[1] ?? ''
    const kind = /^QQ 群/.test(label) ? 'group' : /^QQ 私聊/.test(label) ? 'private' : /^教学模式/.test(label) ? 'teach' : 'other'
    bump(`${kind}:total`)
    const r = heardBodyOf(label, t)
    const at = new Date(typeof e.time === 'number' ? e.time : Date.parse(String(e.time ?? '')) || Number(/-(\d{13})-\d+-a$/.exec(e.data.source.rpcId)?.[1] ?? 0))
    const day = `${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
    if (r.skip !== 'teach' && r.skip !== 'no-envelope') {
      sim.n += 1
      sim.counted[day] = (sim.counted[day] ?? 0) + 1
      if (r.skip === undefined && sim.n - sim.mark >= 3 && pickHearSentence(r.text)) { sim.mark = sim.n; sim.perDay[day] = (sim.perDay[day] ?? 0) + 1 }
    }
    if (r.skip) { bump(`${kind}:skip-${r.skip}`); continue }
    const p = pickHearSentence(r.text)
    bump(`${kind}:${p ? 'pick' : 'nothing'}`)
    if (r.quote !== 'none') bump(`${kind}:quote-${r.quote}-${p ? 'pick' : 'nothing'}`)
    // 漏：桥的抬头「（QQ 私聊 · …）」「（教学模式 · …）」、信封、引用占位、行首的标签和 @号、钟点。兔自己句尾的括号话（「？（……）」）不算
    if (p && /<user_message|^（(?:QQ|教学模式)|\[引用|^\[(?:图片|表情包)|^@\d|^\[\d\d:\d\d/.test(p)) bump(`${kind}:LEAK`)
  }
  console.log('  真实 -a 的计数：' + JSON.stringify(c))
  console.log(`  照 hearEvery 3 模拟：进数 ${sim.n} 条，会记 ${Object.values(sim.perDay).reduce((x, y) => x + y, 0)} 条；每天进数 ${JSON.stringify(sim.counted)}；每天会记 ${JSON.stringify(sim.perDay)}`)
  const pr = (c['private:pick'] ?? 0) / Math.max(1, c['private:total'] ?? 0)
  const gr = (c['group:pick'] ?? 0) / Math.max(1, c['group:total'] ?? 0)
  ok(pr > 0.25 && pr < 0.5 && gr > 0.3 && gr < 0.65, `k1) 洗完挑得出的比例在以前量过的同一量级：私聊 ${c['private:pick']}/${c['private:total']}（以前量过 174/459；行内标签不再整行扔以后是 193/460）、群里 ${c['group:pick']}/${c['group:total']}（以前量过 29/62）`)
  ok((c['teach:total'] ?? 0) === (c['teach:skip-teach'] ?? 0) && !Object.keys(c).some((k) => k.endsWith(':LEAK')), 'k2) 教学模式整条不记；挑出来的没有信封、抬头、引用、钟点漏进去')
}
process.exit(process.exitCode ?? 0)
