// 现成的两套记性题：plinth-eval、recall-eval。题和判法都在它们自己那里，这里只跑一遍、抄下总分。
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runContinualStreamProbe, runDualAxisBenchmark } from '../../plinth-eval/benchmark.mjs'

export default async function (b, { dshFish }) {
  if (b.wants('plinth.recall', 'plinth.stream', 'plinth.leak', 'plinth.sql', 'plinth.cost')) {
    const { axisA, axisB } = await runDualAxisBenchmark()
    const stream = await runContinualStreamProbe()
    const arm = axisB.arms.plinth_full_engine
    const last = stream.checkpoints.step100
    b.quality('plinth.recall', '二十道记性题，要用的旧话找到了的', { value: arm.offlineEvidenceRecall * 100, n: axisB.totalTasks, floor: 70 })
    b.quality('plinth.stream', '连着过一百轮以后再问，还找得到的', { value: last.plinthRecall * 100, n: last.total, floor: 100 })
    b.quality('plinth.sql', '数数、排先后、只看自己该看的，答对的', { value: axisA.accuracy * 100, n: axisA.total, floor: 100 })
    b.quality('plinth.leak', '群里、认不清是谁的轮里漏出别处的话', { value: axisA.leakedRows + stream.totalLeakedRows, n: 1 + Object.keys(stream.checkpoints).length, floor: 0, unit: '条', better: 'lower' })
    b.speed('plinth.cost', '答完二十道题，一共多看了多少', { value: arm.totalCostTokens }, {}, { unit: 'token' })
  }

  // 要一份 dsh-fish（没进本仓库），给了 --dsh-fish 才跑。底线是写这条时 1.4.6 的成绩
  if (dshFish && b.wants('recall.hit', 'recall.reachable')) {
    const tmp = mkdtempSync(join(process.env.FISH_SPEED_TMP, 'recall-'))
    const out = join(tmp, 'out.json')
    const script = fileURLToPath(new URL('../../recall-eval/run-eval.mjs', import.meta.url))
    const r = spawnSync(process.execPath, [script, resolve(dshFish), join(tmp, 'recall-eval-home'), '--out', out], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`recall-eval 没跑成：${r.stderr}`)
    const { total, totalExcludingHoles: rest } = JSON.parse(readFileSync(out, 'utf8'))
    b.quality('recall.hit', 'her_recall 翻旧事，头 8 条里有的', { value: total.hit8 * 100, n: total.n, floor: 44 })
    b.quality('recall.reachable', '同上，不算本来就没存下来的', { value: rest.hit8 * 100, n: rest.n, floor: 57 })
  }
}
