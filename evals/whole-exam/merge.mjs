#!/usr/bin/env node
// 把评卷人的判合回来，画最后的表：node merge.mjs <那次的目录> [判好的盲卷.jsonl] [--base bare]
// 判好的盲卷就是 blind.jsonl，每行的 right 填了 true 或 false。不给就只按机器判的画。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { grid } from '../speed/lib.mjs'
import { jsonl, readJson } from './lib/host.mjs'
import { merge, tables } from './lib/score.mjs'
import { TYPES } from './lib/world.mjs'

const { values: o, positionals: [dir, verdicts] } = parseArgs({ allowPositionals: true, options: { base: { type: 'string' } } })
const file = (name) => join(resolve(dir ?? '.'), name)
if (!dir || !existsSync(file('answers.jsonl'))) { console.error('用法：node merge.mjs <那次的目录> [判好的盲卷.jsonl] [--base 装法]'); process.exit(2) }
const answers = jsonl(file('answers.jsonl'))
let rows = answers
if (verdicts) {
  const lines = readFileSync(verdicts, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => { try { return JSON.parse(l) } catch { console.error(`${verdicts} 第 ${i + 1} 行不是 JSON`); process.exit(2) } })
  const m = merge(answers, readJson(file('blind-key.json')) ?? {}, lines)
  rows = m.rows
  writeFileSync(file('judged.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
  if (m.unknown.length) console.log(`有 ${m.unknown.length} 个编号认不出，没算：${m.unknown.slice(0, 5).join('、')}`)
  if (m.missing) console.log(`有 ${m.missing} 份没判，先用机器判的`)
  const differ = rows.filter((x) => x.judged !== undefined && x.judged !== x.auto)
  console.log(`评卷人改判了 ${differ.length} 份：机器说错、其实对的 ${differ.filter((x) => x.judged).length}，机器说对、其实错的 ${differ.filter((x) => !x.judged).length}\n`)
} else console.log('没给判好的盲卷，下面只是机器判的\n')
const t = tables(rows, TYPES, o.base)
for (const [head, ...body] of [t.main, t.kinds]) console.log(grid(head, body.map((r) => r.map(String))) + '\n')
