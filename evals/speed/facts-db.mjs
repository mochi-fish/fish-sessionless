// 编一个事实库放在这次跑分的临时目录里，几个区共用一份：五万条要建十来秒，不值得每个区建一遍。
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { reconcileFactStore } from '../../packages/ledger-core/fact-store.mjs'
import { makeFacts, makeNotes } from './data.mjs'

const TMP = process.env.FISH_SPEED_TMP

/** 回 { path, buildMs, facts, needles, readers, notes }；库已经建过就只重新编一遍数据（同一个种子，一样的） */
export function factDb(count) {
  const path = join(TMP, `facts-${count}.db`)
  const data = { ...makeFacts(count), notes: makeNotes() }
  if (!existsSync(path + '.ms')) {
    const t0 = performance.now()
    reconcileFactStore(path, data)
    writeFileSync(path + '.ms', String(performance.now() - t0))
  }
  return { ...data, path, buildMs: Number(readFileSync(path + '.ms', 'utf8')) }
}

/** 要往里写的，写在拷贝上 */
export function copyDb(db, name) {
  const to = join(TMP, name)
  copyFileSync(db.path, to)
  return to
}
