import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LIBS, loadModel } from '../live2d.mjs'
import { splitter } from '../text.mjs'

function setup(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fish-live-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [libs, model] = [join(dir, 'libs'), join(dir, '模型 a')]
  for (const d of [libs, model]) mkdirSync(d)
  for (const f of LIBS) writeFileSync(join(libs, f), '')
  const files = {
    'a.model3.json': JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['t.png'] } }),
    'a.moc3': 'MOC3\0ParamMouthForm\0ParamAngleY\0ParamAngleXExtra\0', 't.png': 'png', 'a_idle.motion3.json': '{}', '../secret.json': '{}', '说明.txt': '', ...extra,
  }
  for (const [name, body] of Object.entries(files)) writeFileSync(join(model, name), body)
  return { libs, model }
}

test('模型：预设只留得下模型有的参数，待机动作不给她用', t => {
  const { libs, model } = setup(t)
  const m = loadModel({ model }, libs)
  assert.ok(m.cues.includes('开心') && m.cues.includes('点头'))
  assert.ok(!m.cues.includes('摇头') && !m.cues.includes('a_idle'))
  assert.deepEqual(m.info.cues['开心'], { face: { ParamMouthForm: 1, ParamAngleY: 5 } })
  assert.equal(m.info.cues['惊讶'].hold, 1500)
  const main = JSON.parse(m.file('a.model3.json').body)
  assert.deepEqual(main.FileReferences.Motions, { Idle: [{ File: 'a_idle.motion3.json' }], Act: [] })
  assert.deepEqual(m.info.mouth, ['ParamMouthOpenY'])
})

test('模型：没登记的表情和动作也找得到，能改名、能只挑几个', t => {
  const { libs, model } = setup(t, { 'cry.exp3.json': '{}', 'wave.motion3.json': '{}' })
  const all = loadModel({ model }, libs)
  assert.deepEqual([all.info.cues.cry, all.info.cues.wave], [{ expression: 'cry' }, { motion: 0 }])
  const some = loadModel({ model, cues: { 哭: 'cry.exp3.json', 笑: '开心', 低头: { face: { ParamAngleY: -20 } } } }, libs)
  assert.deepEqual(some.info.cues, { 哭: { expression: 'cry' }, 笑: { face: { ParamMouthForm: 1, ParamAngleY: 5 } }, 低头: { face: { ParamAngleY: -20 } } })
  assert.throws(() => loadModel({ model, cues: { 飞: '飞' } }, libs), /做不了/)
  assert.throws(() => loadModel({ model, cues: { '[a]': 'cry' } }, libs), /标记名/)
})

test('模型：只给模型文件夹里的那几类文件；缺组件说清楚', t => {
  const { libs, model } = setup(t)
  const m = loadModel({ model: join(model, 'a.model3.json') }, libs)
  assert.equal(String(m.file('t.png').body), 'png')
  for (const bad of ['../secret.json', '说明.txt', 'nope.png', join(model, '../secret.json'), 'a.moc3\0.png']) assert.equal(m.file(bad), undefined, bad)
  rmSync(join(libs, LIBS[0]))
  assert.throws(() => loadModel({ model }, libs), /live2dcubismcore/)
})

test('标记：摘出来不念，跟着它后面那句走', () => {
  const run = parts => {
    const out = []
    const s = splitter({ min: 4, max: 50 }, (text, marks) => out.push([text, marks]))
    parts.forEach(p => s.push(p))
    s.end()
    return out
  }
  assert.deepEqual(run(['[开', '心]晚上好呀！', '【点头】今天也要', '加油哦。好的好的。']), [['晚上好呀！', ['开心']], ['今天也要加油哦。', ['点头']], ['好的好的。', []]])
  assert.deepEqual(run(['晚上好呀！[害羞]']), [['晚上好呀！', []]])
})
