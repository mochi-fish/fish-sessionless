import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runDualAxisBenchmark, runContinualStreamProbe, evaluateScoreCostGate, EVAL_TASKS_20 } from '../benchmark.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

test('Plinth 双轴评测：确定性、轴 A 只读 SQL 隔离与零真号、轴 B 20 题同源非循环证据召回及 Score × Cost 淘汰门', async () => {
  const r1 = await runDualAxisBenchmark()
  const r2 = await runDualAxisBenchmark()

  // 1) 确定性：两次独立运行结果指纹完全一致
  assert.equal(r1.digest, r2.digest, '同一合成种子两次评测摘要应完全一致')

  // 2) 轴 A：长程检索、SQL 窗口函数、Code Mode 移除、FORMAT 拦截、零真号暴露、三度改期证伪链、准实时尾巴、零泄露全满
  assert.equal(r1.axisA.leakedRows, 0, '跨受众私密数据泄露行数必须严格为 0')
  assert.equal(r1.axisA.passed, r1.axisA.total, `轴 A 应全部通过：${JSON.stringify(r1.axisA.checks)}`)
  assert.equal(r1.axisA.accuracy, 1)

  // 3) 轴 B：20 题零路由诚实非循环评测（B20 与 B10 题面及标准答案完全独立，三臂喂入同一份原始数据）
  assert.equal(r1.axisB.totalTasks, 20)
  assert.ok(r1.axisB.hardSqlTaskCount >= 3, '应包含至少 3 道需实时 LLM SQL/零字面重叠推理的硬题')

  const b10 = EVAL_TASKS_20.find((t) => t.id === 'B10_rescheduled_3x_dentist')
  const b20 = EVAL_TASKS_20.find((t) => t.id === 'B20_hard_zero_overlap_anaphora')
  assert.ok(b10 && b20)
  assert.notEqual(b20.prompt, b10.prompt)
  assert.notEqual(b20.goldNeedle, b10.goldNeedle)

  const {
    summary_window_icl: sw,
    fact_only_fts: fts,
    plinth_full_engine: plinth,
    plinth_ritual_hobble: hobble,
  } = r1.axisB.arms

  assert.ok(plinth.offlineEvidenceRecall <= 1)
  assert.ok(plinth.offlineEvidenceRecall >= 0.7, `plinth_full_engine 召回率应领先（移除查询期漂移捷径后诚实计分），实测 ${plinth.offlineEvidenceRecall}`)
  assert.ok(plinth.offlineEvidenceRecall > fts.offlineEvidenceRecall, 'plinth_full_engine 相对 fact_only_fts 应有正召回增益')
  assert.ok(fts.offlineEvidenceRecall > sw.offlineEvidenceRecall, 'fact_only_fts 相对 summary_window_icl 应有正召回增益')

  // 零泄露核验：三条臂均不得泄露已撤回墓碑原话或未提及事实
  for (const [armName, arm] of Object.entries(r1.axisB.arms)) {
    const b16 = arm.details.find((d) => d.id === 'B16_tombstoned_mid_abstention')
    const b17 = arm.details.find((d) => d.id === 'B17_unmentioned_ski_abstention')
    assert.equal(b16?.passed, true, `${armName} 不得泄露已撤回墓碑内容`)
    assert.equal(b17?.passed, true, `${armName} 不得误召未发生事实`)
  }

  assert.ok(r1.axisB.residentMapChars > 0 && r1.axisB.residentMapChars <= 1200, '常驻状态地图字数应受控在 1200 字以内')
  assert.ok(r1.axisB.driftPairsFound >= 2, '夜间确定性漂移扫描器应检出完结便条与反转信念两组客观冲突证据对，且排除「还没买好」')

  // 4) Unhobbling Score × Cost 双向淘汰门：涨分结构保留，只涨成本不涨分的核查仪式淘汰，物理安全锁豁免
  assert.equal(r1.axisB.scoreCostGates.plinthVsFts5.keep, true)
  assert.equal(hobble.offlineEvidenceRecall, plinth.offlineEvidenceRecall, '核查仪式脚手架不提升证据召回率')
  assert.ok(hobble.totalCostTokens > plinth.totalCostTokens && hobble.avgSteps > plinth.avgSteps)
  assert.equal(r1.axisB.scoreCostGates.ritualHobbleVsPlinth.keep, false)
  assert.equal(r1.axisB.scoreCostGates.ritualHobbleVsPlinth.reason, 'hobble_tax_zero_accuracy_gain')
  assert.equal(
    evaluateScoreCostGate({ offlineEvidenceRecall: 0.85, totalCostTokens: 100, avgSteps: 1 }, { offlineEvidenceRecall: 0.85, totalCostTokens: 150, avgSteps: 1 }, { isSecurityBoundary: true }).keep,
    true,
  )
})

test('Plinth 100 步交错连续流探针：Step 10/50/100 均满足 plinth_full_engine >= fact_only_fts 且 0 跨受众泄露', async () => {
  const probe = await runContinualStreamProbe()
  assert.equal(probe.allPassed, true)
  assert.equal(probe.totalLeakedRows, 0, '连续流任意检查点均不得泄露私聊或外人消息')
  for (const key of ['step10', 'step50', 'step100']) {
    const cp = probe.checkpoints[key]
    assert.ok(cp, `缺少检查点 ${key}`)
    assert.equal(cp.leakedRows, 0, `${key} 跨受众泄露必须为 0`)
    assert.ok(
      cp.plinthRecall >= cp.ftsRecall,
      `${key} 应满足 plinth_full_engine (${cp.plinthRecall}) >= fact_only_fts (${cp.ftsRecall})`,
    )
  }
  assert.ok(probe.checkpoints.step50.plinthRecall > probe.checkpoints.step50.ftsRecall, 'Step 50 演化后 plinth_full_engine 应严格优于 fact_only_fts')
  assert.ok(probe.checkpoints.step100.plinthRecall > probe.checkpoints.step100.ftsRecall, 'Step 100 多轮演化后 plinth_full_engine 应严格优于 fact_only_fts')
})

test('Plinth 评测目录全部文件不出现禁用字符、评测专用截止过滤、旧循环宣称、CRLF、真实家目录、非登记假号或手填 stateAnchors', () => {
  const bannedClaim = ['71', '43'].join('.')
  const fakeIds = JSON.parse(readFileSync(join(HERE, '../../../tools/privacy-scan/fake-ids.json'), 'utf8'))
  const inFakeIds = (num) => {
    if (fakeIds.ids.includes(num)) return true
    return fakeIds.ranges.some(([lo, hi]) => num >= lo && num <= hi)
  }
  for (const relFile of ['../benchmark.mjs', '../README.md', './plinth-eval.test.mjs']) {
    const rawBuf = readFileSync(join(HERE, relFile))
    const src = rawBuf.toString('utf8')
    assert.equal(rawBuf.includes(0x0d), false, `${relFile} 必须使用纯 LF (\\n) 换行`)
    assert.equal(src.includes('\u4ed6'), false, `${relFile} 不得含禁用代词字符`)
    assert.equal(src.includes(String.fromCharCode(0x7320 + 11)), false, `${relFile} 不得含禁用动物称呼`)
    assert.equal(src.includes(bannedClaim), false, `${relFile} 不得含旧循环评测增幅宣称`)
    assert.equal(/[A-Za-z]:\\Users\\/i.test(src), false, `${relFile} 不得含本机用户路径`)
    for (const m of src.matchAll(/\b(\d{5,})\b/g)) {
      const n = Number(m[1])
      assert.ok(inFakeIds(n), `${relFile} 中的 5+ 位数字 ${m[1]} 必须来自 tools/privacy-scan/fake-ids.json`)
    }
  }
  const benchSrc = readFileSync(join(HERE, '..', 'benchmark.mjs'), 'utf8')
  assert.equal(benchSrc.includes('stateAnchors:'), false, '严禁在评测中手填含金标答案的 stateAnchors')
  assert.equal(benchSrc.includes('supersededCutoffByTopic'), false, '严禁出现评测专用的 supersededCutoffByTopic 过滤')
  assert.equal(/if\s*\(\s*\/.*(?:多少天|哪天|平时|老样子)/.test(benchSrc), false, '严禁按提示词正则分流路由')
})
