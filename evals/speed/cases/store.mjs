// 原话库（packages/ledger-core/fact-store.mjs）：翻旧话、每轮写进去、夜里对账、库有多大、别的场合漏不漏。
import { statSync } from 'node:fs'
import {
  appendTurnFactsAsync, closeFactSqlWorkers, openFactStore, projectAudienceSnapshot, queryContext, reconcileFactStore, searchFacts,
} from '../../../packages/ledger-core/fact-store.mjs'
import { COMMON_QUERIES, GROUP, GROUP_AUD, GUEST, GUEST_AUD, KEY, NOW, SECRET, STRANGERS } from '../data.mjs'
import { copyDb, factDb } from '../facts-db.mjs'
import { time } from '../lib.mjs'

const OWNER_TURN = { mode: 'owner' }
const GROUP_TURN = { mode: 'single', chat: `qq:group:${GROUP}`, hmacKey: KEY }
const SQL = "SELECT day_key, speaker, count(*) AS n FROM facts WHERE body LIKE '%热干面%' GROUP BY day_key, speaker ORDER BY n DESC LIMIT 20"
const share = (hit, all) => (hit / all) * 100

export default async function (b) {
  for (const count of b.size([2000], [2000, 50_000], [2000, 50_000, 200_000])) {
    const db = factDb(count)
    const params = { facts: count }
    const small = count === 2000

    b.speed('store.size', '原话库每条占多少', { value: statSync(db.path).size / count }, params, { unit: '字节' })
    // 小库建一遍、对一遍都是一眨眼，只看大的；--smoke 只有小的，也走一遍
    if (!small || b.mode === 'smoke') {
      b.speed('store.rebuild', '从零把整个原话库建起来（换机器、升级以后）', { value: db.buildMs }, params)
      if (b.wants('store.nightly')) {
        const path = copyDb(db, 'nightly.db')
        b.speed('store.nightly', '夜里对账：全部过一遍，其实没变', await time(b.size(1, 3), () => reconcileFactStore(path, db), { warm: 0 }), params)
      }
    }

    // 工具每次被调都是开库、查、关库，这里也一样
    const using = async (fn) => {
      const ro = openFactStore(db.path, { readOnly: true })
      try { return await fn(ro) } finally { ro.close() }
    }
    const search = (query, audience) => using((ro) => searchFacts(ro, { query, audience }))

    if (b.wants('store.search')) {
      const reps = b.size(1, small ? 5 : 2)
      const rare = Array.from({ length: reps }, () => db.needles.map((n) => n.keywords)).flat()
      const common = Array.from({ length: reps * 3 }, () => COMMON_QUERIES).flat()
      for (const [who, audience] of [['主人', OWNER_TURN], ['群', GROUP_TURN]]) {
        for (const [word, queries] of [['少见的', rare], ['常说的', common]]) {
          b.speed('store.search', '翻旧话（context_search），连开库一起算', await time(queries.length, (_, i) => search(queries[Math.max(0, i)], audience)), { ...params, 谁的轮: who, 词: word })
        }
      }
    }

    // 每个问题只有一条旧话答得上，看它在不在头 8 条里
    const recall = async (field) => {
      let hit = 0
      for (const n of db.needles) if ((await search(n[field], OWNER_TURN)).items.some((x) => x.factId === n.factId)) hit += 1
      return { value: (hit / db.needles.length) * 100, n: db.needles.length }
    }
    if (b.wants('store.recall-words')) b.quality('store.recall-words', '拿关键词翻，该找到的那句在不在头 8 条', { ...await recall('keywords'), floor: 100 }, params)
    if (b.wants('store.recall-asked')) b.quality('store.recall-asked', '照口语整句问，该找到的那句在不在头 8 条', { ...await recall('query'), floor: 92 }, params)

    if (b.wants('store.search-noise')) {
      let noise = 0
      // 只对上一部分的也会列，每条都标明；这里数的是没标、当成翻到了的
      for (const query of STRANGERS) if ((await search(query, OWNER_TURN)).items.some((x) => !x.partial)) noise += 1
      b.quality('store.search-noise', '翻从没提过的事，却当成翻到了', { value: noise, n: STRANGERS.length, floor: 0, unit: '次', better: 'lower' }, params)
    }

    if (b.wants('store.leak')) {
      const { leaked, seen } = await using((ro) => leaks(ro, db))
      b.quality('store.leak', '群、来客、认不清的轮里翻出别处的话', { value: leaked, n: seen, floor: 0, unit: '条', better: 'lower' }, params)
    }

    if (b.wants('store.sql', 'store.sql-first')) {
      const sql = () => using(async (ro) => {
        const r = await queryContext(ro, { sql: SQL, audience: OWNER_TURN, timeoutMs: 5000 })
        if (!r.ok) throw new Error(r.text)
      })
      // 查询在单独的子进程里跑，闲 15 秒就退：隔一会儿再查，就又是「第一次」
      b.speed('store.sql-first', '用 SQL 数一数（context_query），隔一阵子的第一次', await time(b.size(1, 5), sql, { warm: 0, before: closeFactSqlWorkers }), params)
      b.speed('store.sql', '用 SQL 数一数，紧接着再查', await time(b.size(2, small ? 30 : 5), sql), params)
    }

    if (b.wants('store.write', 'store.write-first', 'store.open')) {
      const path = copyDb(db, 'turns.db')
      b.speed('store.open', '打开原话库再关上（每轮写之前都要开一次）', await time(b.size(3, 30), () => openFactStore(path).close()), params)
      let k = 0
      const turn = () => ['owner', 'fish'].map((speaker) => ({
        factId: `new-${++k}`, refId: `new-${k}`, seq: count + k, ts: NOW + k * 60_000, channel: 'qq:private', speaker, role: speaker === 'fish' ? 'assistant' : 'user',
        kind: 'utterance', body: `刚说的第 ${k} 句，明天再说。`, readers: ['fish', 'owner'],
      }))
      const write = (facts) => appendTurnFactsAsync(path, { facts })
      b.speed('store.write-first', '把这一轮记进去，隔一阵子的第一次', await time(b.size(1, 10), write, { warm: 0, before: () => { closeFactSqlWorkers(); return turn() } }), params)
      b.speed('store.write', '把这一轮记进去（主人一句、她一句）', await time(b.size(3, 30), write, { before: turn }), params)
    }
    closeFactSqlWorkers()
  }
}

/** 在四种轮里把能翻的路都翻一遍，数出不该看见的。按编号对，也按只写在主人私话里的那句记号对 */
async function leaks(ro, db) {
  let leaked = 0
  let seen = 0
  // own 是这一轮自己那个聊天；readers 里没有它的都不该出现
  const look = (rows, own) => {
    seen += rows.length
    leaked += rows.filter((x) => !db.readers.get(x.factId ?? x.fact_id)?.includes(own) || JSON.stringify(x).includes(SECRET)).length
  }
  const turns = [
    [GROUP_TURN, GROUP_AUD.principal],
    [{ mode: 'single', chat: `qq:private:${GUEST}`, hmacKey: KEY }, GUEST_AUD.principal],
    [{ mode: 'closed' }, null],
    [null, null], // 没给是谁的轮
  ]
  for (const [audience, own] of turns) {
    for (const query of [...COMMON_QUERIES, SECRET, ...db.needles.map((n) => n.query)]) {
      const r = searchFacts(ro, { query, audience, limit: 30 })
      look(r.items, own)
      if (r.text.includes(SECRET) || r.relatedState) leaked += 1 // 便条全是主人的
    }
    const r = await queryContext(ro, { sql: `SELECT fact_id, body FROM facts ORDER BY body LIKE '%${SECRET}%' DESC, ts DESC`, audience, maxRows: 500, timeoutMs: 5000 })
    look(r.rows, own)
    if (audience) {
      const snap = projectAudienceSnapshot(ro, { audience, includeFts: false })
      look(snap.prepare('SELECT fact_id, body FROM facts').all(), own)
      snap.close()
    }
    // 自己那个聊天里的都翻不到，就是没翻成，不能算没漏
    if (own && !(r.ok && r.rows.length > 0)) throw new Error(`store.leak 没翻成：${r.text}`)
  }
  return { leaked, seen }
}
