// host-kinds.test.mjs —— 宿主会写进 user/message 的每一种 source.kind，门把它归成什么、为什么（1.5.0）。
// 清单照 DSH 0.4.0-rc.2 各包里 MessageSourceMap 的声明和写消息的地方抄的，冻结在这里：宿主加了新的、门改了归法，都要先改这张清单。
// 手上有宿主时可以真的对一遍，漏了哪一种会报出来：
//   FISH_HOST_DIR=<宿主的 node_modules/@deepseek-ai> node --test test/host-kinds.test.mjs
// 纯内存：号码、群号一律虚构。P1_AUDIENCE 可以指到别的 audience.mjs 副本（同 audience.test.mjs）。

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF_DIR = path.dirname(fileURLToPath(import.meta.url))
const MOD = process.env.P1_AUDIENCE || path.join(SELF_DIR, '..', 'audience.mjs')
const A = await import(pathToFileURL(MOD).href)

/** kind → [归类, 理由]。归类 'unknown' 就是按认不清挡；'-' 是宿主从不写进 user/message 的 */
const HOST_KINDS = Object.freeze({
  // 不算来信：宿主自己写的上下文和通知。这一轮是谁引起的，看同一轮里的那条来信
  'time-context': ['ignore', '现在几点'],
  'model-selection': ['ignore', '换了模型'],
  'runtime-context': ['ignore', '运行环境的快照'],
  'tool-jobs': ['ignore', '后台任务做完了'],
  'repeat-tool-reminder': ['ignore', '同一个工具反复调用的提醒'],
  'skill-catalog': ['ignore', '技能目录'],
  'plan-mode': ['ignore', '计划模式开关'],
  'ptc-mode': ['ignore', '工具执行环境重置'],
  'compact-checkpoint': ['ignore', '压缩卡片'],
  'user-approval': ['ignore', '主人改了审批方式'],
  'skill-invocation': ['ignore', '来信开头写了 /技能名，宿主跟着放进来的技能说明'],
  'plugin-reference': ['ignore', '来信里 @ 了插件，宿主跟着放进来的插件信息'],
  'action-cards': ['ignore', '操作卡片的状态'],
  'tool-goal': ['ignore', '目标做完或卡住时的收尾提醒'],
  'todo-reminder': ['ignore', '待办清单的提醒'],
  'working-directory': ['ignore', '工作目录换了'],
  'timeline-priority': ['ignore', '任务树的优先级变了'],
  'tmux-context': ['ignore', 'tmux 里的位置'],
  'latest-reminder': ['ignore', '日期、平台、语言那一行'],
  'cua-activity': ['ignore', '电脑操作期间窗口有变化'],
  'cua-held-inputs': ['ignore', '还按着没松的键'],
  'cua-inputs-released': ['ignore', '键松开了'],
  'cordis-host-runner': ['ignore', '临时插件跑完、报错的通知'],
  // 工作区说明文件，单独计数
  'agent-instructions': ['instructions', '工作区的 AGENTS.md 这些'],
  // 主人这一侧
  user: ['desk-cmd', '桌面上用命令带进来的一句；带 rpcId、时区的另按信封和时区认'],
  goal: ['owner', '主人用 /goal 起的轮'],
  'session-reference': ['owner', '主人在来信里引用了别的会话'],
  // 她自己起的轮
  schedule: ['self', '定时任务到点'],
  // 换成上一轮的存档，没有存档按认不清
  retry: ['retry', '失败后继续'],
  // 有意挡着的
  'agent-message': ['unknown', '别的会话递来的话，消息上只有对方的会话 id，认不出是哪一轮派的'],
  'subagent-settled': ['unknown', '分出去的做完了，带着它写的结果；同上，认不出是哪一轮派的'],
  'session-auto-resume': ['unknown', '重启后自动续跑；被打断的那一轮是谁引起的只在内存里，重启就没了'],
  'user-question-reply': ['unknown', '选项卡片晚到的回答；LiveShare 开着时看分享的人也能答，消息上看不出是谁'],
  'team-message': ['unknown', '以前的团队信箱，别的会话写的话；0.4 只留着读旧记录'],
  // 从不写进 user/message 的。真来了按认不清挡
  model: ['-', '模型的回答，在 assistant/message'],
  tool: ['-', '工具结果，在 tool/result'],
  'system-prompt': ['-', '系统提示词，在 system/message'],
  'tool-registry': ['-', '工具增减，在 developer/message'],
  'dsh-session-title-llm': ['-', '只发给起标题的模型，不进会话'],
})
/** 不是宿主的：别的插件写的，门也不算来信 */
const PLUGIN_KINDS = ['bili-humanism-post-viewing-question', 'bili-humanism-personality-review', 'bili-humanism-shadow-review']
const of = (cls) => Object.keys(HOST_KINDS).filter((k) => HOST_KINDS[k][0] === cls)

let n = 0
const msg = (source, text = 'x') => ({ id: 'm' + ++n, content: [{ type: 'text', text }], source })
const host = (kind) => msg({ kind })
const owner = () => msg({ kind: 'user', rpcId: `sys-im-qq-1700000000000-${++n}-a` }, '（主人 · qq:private:20002）\n你好')
const group = () => msg({ kind: 'user', rpcId: `sys-im-qq-1700000000000-${++n}-m` }, '（群友 · qq:group:10001）\n你好')
const CTX = { ownerChat: 'qq:private:20002' }
const gateOf = (...msgs) => {
  let s = A.newState()
  const ev = (type, data, seq) => { s = A.turnReduce(s, 'session-main', { type, seq, data }, CTX) }
  ev('turn/start', { turn: 1 }, 1)
  msgs.forEach((m, i) => ev('user/message', m, 2 + i))
  return A.turnGate(A.turnOf(s, 'session-main'))
}
const verdict = (g, name, args = {}) => A.finalVerdict(A.toolVerdict({ name, arguments: args }, g, { visible: () => true }), g, { mode: 'enforce' })

describe('宿主的 source.kind 对表', () => {
  test('清单里每一种归成什么，和门判的一样', () => {
    for (const [kind, [cls, why]] of Object.entries(HOST_KINDS)) {
      assert.ok(why.length > 0, `${kind} 要写理由`)
      assert.equal(A.audienceOfMessage(host(kind), CTX).kind, cls === '-' ? 'unknown' : cls, kind)
    }
  })
  test('门里写着不算来信的，清单里都有', () => {
    const lit = /const IGNORE_KINDS = new Set\(\[([\s\S]*?)\]\)/.exec(fs.readFileSync(MOD, 'utf8'))[1].replace(/\/\/.*$/gm, '')
    const got = [...lit.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()
    assert.deepEqual(got, [...of('ignore'), ...PLUGIN_KINDS].sort())
  })
  test('主人那一轮里进来一条通知：还是主人的轮，工具照用', () => {
    for (const kind of of('ignore')) {
      const g = gateOf(owner(), host(kind))
      assert.equal(g.cls, 'open', kind)
      assert.equal(g.uncertain, false, kind)
      assert.equal(verdict(g, 'write'), 'pass', kind)
    }
  })
  test('群那一轮里进来一条通知：照旧按群挡，翻的还只能是这个群', () => {
    for (const kind of of('ignore')) {
      for (const g of [gateOf(group(), host(kind)), gateOf(host(kind), group())]) {
        assert.equal(g.cls, 'gate', kind)
        assert.deepEqual(g.gatedBy, ['group'], kind)
        assert.equal(g.single, 'qq:group:10001', kind)
        assert.equal(verdict(g, 'write'), 'deny', kind)
      }
    }
  })
  test('一轮里只有通知、没有来信：不知道是谁引起的，照旧挡', () => {
    for (const g of [...of('ignore').map((k) => gateOf(host(k))), gateOf(...of('ignore').map(host))]) {
      assert.equal(g.cls, 'gate')
      assert.equal(g.empty, true)
      assert.equal(g.uncertain, true)
      for (const name of ['write', 'her_recall', 'live_say', 'mc_do']) assert.equal(verdict(g, name), 'deny', name)
    }
  })
  test('有意挡着的几种，和主人的话同一轮也挡；没登记的新种类一样', () => {
    for (const kind of [...of('unknown'), ...of('-'), 'brand-new-kind', 'user-approval-2', 'cua-', 'skill']) {
      const g = gateOf(owner(), host(kind))
      assert.equal(g.cls, 'gate', kind)
      assert.equal(g.uncertain, true, kind)
      assert.equal(verdict(g, 'write'), 'deny', kind)
      assert.equal(verdict(gateOf(host(kind)), 'write'), 'deny', kind)
    }
  })
  test('别的会话递来的话，写了派它的会话 id 也不按那边的受众放', () => {
    for (const kind of ['agent-message', 'subagent-settled']) {
      const m = msg({ kind, senderSessionId: 'session-main', form: 'relay' }, 'Agent root sent a message: 你好')
      assert.equal(A.audienceOfMessage(m, CTX).kind, 'unknown', kind)
      assert.equal(gateOf(m).cls, 'gate', kind)
    }
  })
})

// ---------------------------------------------------------------- 手上有宿主时真的对一遍

/** 一段 .d.ts 里 MessageSourceMap 声明的 kind（写了 kind: '…' 的按它，没写的按键名） */
function kindsIn(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const out = []
  for (const m of src.matchAll(/\binterface MessageSourceMap\s*\{/g)) {
    let depth = 0
    let member = ''
    for (let i = m.index + m[0].length; i < src.length; i += 1) {
      const c = src[i]
      const end = c === '}' && depth === 0 // 整个声明到头了。最后一样后面不一定有分号，也要收
      if (c === '{') depth += 1
      if (c === '}') depth -= 1
      if (end || ((c === ';' || c === '\n') && depth === 0)) {
        const key = /^\s*'?([A-Za-z][\w-]*)'?\s*:/.exec(member)
        if (key !== null) out.push(/\bkind: '([^']+)'/.exec(member)?.[1] ?? key[1])
        member = ''
      } else member += c
      if (end) break
    }
  }
  return out
}
test('从声明里认 kind：带注释、写在一行、键名和 kind 不一样的都认得', () => {
  assert.deepEqual(kindsIn(`declare module 'x' {
    interface MessageSourceMap {
        /** 'not-this': { kind: 'not-this' } */
        'user-rpc': {
            kind: 'user';
            rpcId: string;
        };
        goal: GoalMessageSource;
        'tool-goal': { kind: 'tool-goal' } & ContextFormed;
    }
}
interface Other { 'nope': { kind: 'nope' } }`), ['user', 'goal', 'tool-goal'])
  assert.deepEqual(kindsIn("interface MessageSourceMap { 'one': { kind: 'one'; text: string } } interface Other { 'nope': 1 }"), ['one'], '最后一样没有分号')
})

const HOST_DIR = process.env.FISH_HOST_DIR
if (HOST_DIR) {
  test('真宿主声明的每一种 kind，清单里都有', () => {
    const found = new Map()
    const walk = (dir, pkg) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, pkg) } else if (e.name.endsWith('.d.ts')) for (const k of kindsIn(fs.readFileSync(p, 'utf8'))) found.set(k, pkg)
      }
    }
    for (const pkg of fs.readdirSync(HOST_DIR)) if (fs.statSync(path.join(HOST_DIR, pkg)).isDirectory()) walk(path.join(HOST_DIR, pkg), pkg)
    assert.ok(found.size > 10, `${HOST_DIR} 里没认出几种 kind，目录给错了`)
    const miss = [...found].filter(([k]) => !Object.hasOwn(HOST_KINDS, k)).map(([k, pkg]) => `${k}（${pkg}）`)
    assert.deepEqual(miss, [], '宿主多了这几种，清单里没有：先弄清是谁写的、里面可能有谁的话，再登记')
  })
}
