// 这套评测自己的测试：小号的跑一遍，质量要过底线；别人的题照它们的格式编几条假的，看读得对不对、分算得对不对。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { belowFloor, validate } from '../../speed/lib.mjs'
import { SETS, available, dropGone, sampled } from '../lib/datasets.mjs'
import { firstOfEach, scoreHits, tally } from '../lib/score.mjs'
import { scoreState, zhState } from '../lib/zh-state.mjs'

const RUN = fileURLToPath(new URL('../run.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'memory-bench-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const run = (...args) => spawnSync(process.execPath, ['--no-warnings', RUN, ...args], { encoding: 'utf8' })
const put = (file, data) => { const f = join(dir, file); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(data)) }

test('--smoke：跑得起来，样子对，质量过底线', () => {
  const out = join(dir, 'smoke.json')
  const r = run('--smoke', '--json', out)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const report = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(validate(report), [])
  const quality = report.results.filter((x) => x.kind === 'quality')
  assert.deepEqual([...new Set(quality.map((x) => x.id))].sort(), ['zh-state.bare', 'zh-state.current', 'zh-state.history', 'zh-state.negation', 'zh-state.stale', 'zh-state.unsaid'])
  // 底线要真的设了，不能全是零
  assert.ok(quality.every((x) => x.floor > 0))
  assert.deepEqual(quality.filter(belowFloor), [])
})

test('退出码：比以前差是 1，用错了是 2', () => {
  const file = join(dir, 'before.json')
  assert.equal(run('--smoke', '--json', file).status, 0)
  const before = JSON.parse(readFileSync(file, 'utf8'))
  before.results.find((x) => x.id === 'zh-state.history').value += 5
  writeFileSync(file, JSON.stringify(before))
  const r = run('--smoke', '--compare', file)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /不行：zh-state\.history 比以前差/)
  for (const bad of [['--sets', 'nope'], ['--sets', 'locomo'], ['--engines', 'memtle'], ['--half', 'x'], ['--every', '0'], ['--smoke', '--write-baseline']]) {
    assert.equal(run(...bad).status, 2, bad.join(' '))
  }
})

test('一套题读坏了：别的照跑、结果照存，退出码是 2', () => {
  const data = mkdtempSync(join(dir, 'broken-'))
  mkdirSync(join(data, 'locomo/data'), { recursive: true })
  writeFileSync(join(data, 'locomo/data/locomo10.json'), '[{')
  const out = join(data, 'out.json')
  const r = run('--data', data, '--sets', 'locomo,zh-state', '--half', 'dev', '--json', out)
  assert.equal(r.status, 2, r.stdout + r.stderr)
  assert.match(r.stderr, /locomo 的题读不了/)
  assert.ok(JSON.parse(readFileSync(out, 'utf8')).results.some((x) => x.id === 'zh-state.history'))
})

test('--every：挑出来的大约是这么多，挑谁和先后、和题的种类无关', () => {
  const ids = Array.from({ length: 8000 }, (_, i) => `conv-${i % 10}-${i}`)
  const kept = ids.filter((id) => sampled(id, 8))
  assert.ok(Math.abs(kept.length - 1000) < 100, String(kept.length))
  for (let k = 0; k < 4; k++) assert.ok(kept.filter((id) => Number(id.split('-')[2]) % 4 === k).length > 150)
  assert.ok(ids.every((id) => sampled(id, 1)))
})

test('中文题：每次一样，答案都在库里，两半不重样', () => {
  assert.deepEqual(zhState('dev'), zhState('dev'))
  const texts = {}
  for (const half of ['dev', 'held']) {
    const worlds = zhState(half)
    texts[half] = new Set(worlds.flatMap((w) => w.docs.map((d) => d.text)))
    for (const w of worlds) {
      const ids = new Map(w.docs.map((d) => [d.id, d]))
      assert.equal(ids.size, w.docs.length)
      assert.ok(w.docs.every((d, i) => i === 0 || d.ts >= w.docs[i - 1].ts), '按时间先后排')
      // 闲话不重样：一模一样的话会占掉别家引擎的前几名
      const said = w.docs.map((d) => d.text.replace(/^.+?：/, ''))
      assert.ok(new Set(said).size > said.length * 0.95, `${new Set(said).size} / ${said.length}`)
      for (const q of w.qs) {
        assert.ok((q.gold.length > 0) === (q.type !== 'unsaid') && q.gold.every((g) => ids.has(g)), q.q)
        if (q.type === 'bare') assert.doesNotMatch(q.q, /现在|目前|如今|最近/)
        // 「现在」那句比所有旧说法都晚
        for (const s of q.stale ?? []) assert.ok(ids.get(s).ts < ids.get(q.gold[0]).ts, q.q)
      }
    }
  }
  assert.deepEqual([...texts.dev].filter((t) => texts.held.has(t)), [])
})

test('中文题怎么算分', () => {
  const history = { type: 'history', gold: ['a', 'b'] }
  assert.deepEqual(scoreState(history, ['x', 'a', 'y', 'z', 'w', 'b']), { history: 0.5 }, '只看头五条')
  const now = { type: 'current', gold: ['new'], stale: ['old1', 'old2'] }
  assert.deepEqual(scoreState(now, ['new', 'old1']), { current: 1, stale: 1 })
  assert.deepEqual(scoreState(now, ['x', 'new', 'old1']), { current: 0, stale: 1 }, '前面是不相干的，不算旧说法')
  assert.deepEqual(scoreState(now, ['old2', 'new']), { current: 0, stale: 0 })
  assert.deepEqual(scoreState(now, []), { current: 0, stale: 0 }, '什么都没翻到不算压住了旧说法')
  assert.deepEqual(scoreState({ ...now, type: 'bare' }, ['new', 'old1']), { bare: 1 })
  assert.deepEqual(scoreState({ type: 'negation', gold: ['no'] }, ['yes', 'no']), { negation: 0 })
})

test('公开题怎么算分', () => {
  assert.deepEqual(scoreHits(['a', 'b'], ['x', 'a', 'b'], 2), { any: 1, frac: 0.5, all: 0 })
  assert.deepEqual(scoreHits(['a', 'b'], ['b', 'a'], 2), { any: 1, frac: 1, all: 1 })
  assert.deepEqual(scoreHits(['a'], [], 5), { any: 0, frac: 0, all: 0 })
  assert.deepEqual(firstOfEach(['s1#0', 's1#4', 's2#1'], (id) => id.split('#')[0]), ['s1', 's2'])
  const t = tally()
  t.add({ any: 1 })
  t.add({ any: 0, frac: 1 })
  assert.deepEqual(t.done(), [{ name: 'any', value: 50, n: 2 }, { name: 'frac', value: 100, n: 1 }])
})

test('读 LoCoMo：一句一条和一段一条', () => {
  const talk = (n) => ({
    sample_id: `c${n}`,
    conversation: { speaker_a: '甲', speaker_b: '乙', session_1: [{ speaker: '甲', dia_id: 'D1:1', text: 'hi' }, { speaker: '乙', dia_id: 'D1:2', text: 'yo' }], session_2: [{ speaker: '乙', dia_id: 'D2:1', text: 'bye', blip_caption: 'a cat' }] },
    // 有的题几处出处写在一格里，也有没写出处的；编号写法不一，也有指到没有的句子上的
    qa: [{ question: 'q1', evidence: ['D1:2; D2:1', 'D1:1'], category: 1 }, { question: 'q2', category: 5 }, { question: 'q3', evidence: ['D1:02', 'D:2:1', 'D9:9'], category: 2 }],
  })
  put('locomo/data/locomo10.json', [talk(0), talk(1)])
  assert.ok(available('locomo', dir))
  const lines = SETS.locomo.load(dir)
  assert.deepEqual(lines.map((w) => w.half), ['dev', 'held'])
  assert.deepEqual(lines[0].docs.map((d) => [d.id, d.text, d.role, d.sess]), [['D1:1', '甲 said, "hi"', 'user', 'session_1'], ['D1:2', '乙 said, "yo"', 'assistant', 'session_1'], ['D2:1', '乙 said, "bye" and shared a cat', 'assistant', 'session_2']])
  assert.deepEqual(lines[0].qs.map((q) => q.gold), [['D1:2', 'D2:1', 'D1:1'], [], ['D1:2', 'D2:1', 'D9:9']])
  assert.equal(dropGone(lines), 2, '两段聊天各有一处')
  assert.deepEqual(lines[0].qs[2].gold, ['D1:2', 'D2:1'])
  const whole = SETS['locomo-session'].load(dir)
  assert.deepEqual(whole[0].docs.map((d) => d.id), ['session_1', 'session_2'])
  assert.deepEqual(whole[0].qs[0].gold, ['session_1', 'session_2'])
})

test('读 BEAM：出处散在几层里也找得全', () => {
  for (const k of [2, 10]) {
    put(`BEAM/chats/100K/${k}/chat.json`, [{ batch_number: 1, turns: [[{ id: 0, role: 'user', content: 'a' }, { id: 1, role: 'assistant', content: 'b' }]] }])
    put(`BEAM/chats/100K/${k}/probing_questions/probing_questions.json`, { order: [{ question: 'q', source_chat_ids: { first: [0], then: [1, 0] } }], none: [{ question: 'p' }] })
  }
  const [a, b] = SETS['beam-100k'].load(dir)
  assert.deepEqual([a.id, b.id], ['2', '10'], '按数排，不按字排')
  assert.deepEqual(a.docs.map((d) => d.id), ['0', '1'])
  assert.deepEqual(a.qs.map((q) => q.gold), [['0', '1'], []])
})

test('读 PerLTQA：混成一个库，日期照数据里的，出处对得上，一个人物的题在同一半', () => {
  const person = (name) => ({
    profile: { Protagonist: name, Awards: '金牌' },
    social_relationship: { '1_0': { 'Supporting Characters': '丙', Relationship: '同事', Description: '一起上班' } },
    events: { '1_0': { content: '去了海边', 'Creation Time': name === '甲' ? '2022年5月3日' : '某次选举期间' } },
    dialogues: { '1_0_0#1': { contents: { '2022-01-01 08:30': ['你好', '好'] } } },
  })
  put('perltqa/Dataset/zh/perltmem.json', [person('甲'), person('乙')])
  const ask = (ref) => ({ Question: 'q', 'Reference Memory': ref })
  put('perltqa/Dataset/zh/perltqa.json', ['甲', '乙'].map((n) => ({ [n]: { profile: [ask('[Awards]')], social_relationship: { '1_0': [ask('[1_0]')] }, events: { '1_0': [ask('[1_0]')] }, dialogues: { '1_0_0#1': [ask('[1_0_0#1]'), ask('[9_9]')] } } })))
  const [dev, held] = SETS['perltqa-zh'].load(dir)
  assert.equal(dev.docs, held.docs)
  assert.deepEqual(dev.docs.map((d) => d.id).slice(-3), ['甲/d:1_0_0#1', '乙/d:1_0_0#1', '甲/e:1_0'], '按日期排，没日期的在前')
  assert.equal(dev.docs.at(-1).ts, Date.UTC(2022, 4, 3, 9))
  assert.equal(dev.docs.at(-2).ts, Date.UTC(2022, 0, 1, 8, 30))
  assert.equal(dev.docs.length, 10)
  assert.equal(dropGone([dev]), 1)
  assert.deepEqual(dev.qs.map((q) => q.gold), [['甲/p:Awards'], ['甲/s:1_0'], ['甲/e:1_0'], ['甲/d:1_0_0#1'], []])
  assert.ok(held.qs.every((q) => q.gold.every((g) => g.startsWith('乙/'))))
  // 生平里冒出不认识的一栏，说明数据换了样子，不能悄悄跳过
  put('perltqa/Dataset/zh/perltmem.json', [{ ...person('甲'), profile: { Protagonist: '甲', New: 'x' } }, person('乙')])
  assert.throws(() => SETS['perltqa-zh'].load(dir), /不认识的一栏：New/)
})

test('读 LongMemEval：没答案的题跳过，整段存只放主人的话', () => {
  const q = (id, by = 'user') => ({
    question_id: id, question_type: 't', question: 'q', answer_session_ids: ['s2'], haystack_session_ids: ['s1', 's2'], haystack_dates: ['2023/05/20 (Sat) 02:21', '2023/05/21 (Sun) 10:00'],
    haystack_sessions: [[{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], [{ role: 'user', content: 'c', has_answer: by === 'user' }, { role: 'assistant', content: 'd', has_answer: by !== 'user' }]],
  })
  put('longmemeval_s_cleaned.json', [q('1'), q('2_abs'), q('3'), q('4', 'assistant')])
  const whole = SETS.longmemeval.load(dir)
  assert.deepEqual(whole.map((w) => [w.id, w.half]), [['1', 'dev'], ['3', 'held']])
  assert.deepEqual(whole[0].docs, [{ id: 's1', text: 'a', role: 'user', ts: Date.UTC(2023, 4, 20, 2, 21), sess: 's1' }, { id: 's2', text: 'c', role: 'user', ts: Date.UTC(2023, 4, 21, 10), sess: 's2' }])
  assert.deepEqual(whole[0].qs[0].gold, ['s2'])
  const lines = SETS['longmemeval-turns'].load(dir)
  assert.deepEqual(lines[0].docs.map((d) => [d.id, d.role, d.sess]), [['s1#0', 'user', 's1'], ['s1#1', 'assistant', 's1'], ['s2#0', 'user', 's2'], ['s2#1', 'assistant', 's2']])
  // 答案只在助手话里的题：整段存时和官方一样跳过，按句存时两边的话都在，照样算
  assert.deepEqual(lines.map((w) => w.id), ['1', '3', '4'])
  // 从头到尾跑一遍：答案写的是段，存的是句，不能因为编号对不上就当成没有
  const out = join(dir, 'lme.json')
  const r = run('--data', dir, '--sets', 'longmemeval-turns', '--json', out)
  // 三道假题过不了真题的底线，退出码是 1；2 才是没跑成
  assert.notEqual(r.status, 2, r.stdout + r.stderr)
  assert.doesNotMatch(r.stdout, /库里没有的条目/)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).results.find((x) => x.id === 'longmemeval-turns.any' && x.params.half === 'both').n, 3)
})
