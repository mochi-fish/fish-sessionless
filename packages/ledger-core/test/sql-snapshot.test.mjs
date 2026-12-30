// context_query 的快照留给下一句用（0.2.7）：大库也留；库变了、换了读者、撤回了就重做；别人的快照够不着；盘上不留东西。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { closeFactSqlWorkers, markTombstoned, openFactStore, queryContext } from '../fact-store.mjs'

const TMP = mkdtempSync(join(tmpdir(), 'fact-snap-'))
after(() => { closeFactSqlWorkers(); rmSync(TMP, { recursive: true, force: true }) })

const OWNER = { mode: 'owner' }
const GROUP = { mode: 'single', chat: 'qq:group:h0123456789abcdef' }
const GUEST = { mode: 'single', chat: 'qq:private:habcdefabcdefabcd' }
const T0 = Date.UTC(2026, 10, 1)

/** 主人私聊 owner 条、群里 30 条、来客私聊 20 条。直接写表：两万条走正经入库要好几秒 */
function build(name, owner, pad = '') {
  const file = join(TMP, name)
  const db = openFactStore(file)
  const ins = db.prepare(`INSERT INTO facts (fact_id, seq, ref_id, ts, day_key, channel, speaker, role, kind, topic, body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json)
    VALUES (?, ?, ?, ?, '2026-11-01', ?, ?, 'user', 'utterance', '', ?, ?, ?, ?, 0, 0, '{}')`)
  const add = (id, channel, speaker, body, readers) => ins.run(id, ++seq, `m-${id}`, T0 + seq * 1000, channel, speaker, body + pad, id, id, JSON.stringify(readers))
  let seq = 0
  db.exec('BEGIN')
  for (let i = 0; i < owner; i++) add(`o${i}`, 'qq:private', 'owner', `私聊第 ${i} 句`, ['fish', 'owner'])
  for (let i = 0; i < 30; i++) add(`g${i}`, GROUP.chat, 'member:路人', `群里第 ${i} 句`, ['fish', 'owner', GROUP.chat])
  for (let i = 0; i < 20; i++) add(`p${i}`, GUEST.chat, 'member:来客', `来客第 ${i} 句`, ['fish', GUEST.chat])
  db.exec('COMMIT')
  db.close()
  settle(file)
  return file
}
/** 当成十秒前写的：刚写完的库，认出来的「没变」不作数 */
const settle = (file) => { const t = new Date(Date.now() - 10_000); utimesSync(file, t, t) }
/** 和 fish-ledger 一样，每次都是开库、查、关库 */
async function ask(file, sql, audience = OWNER, tombstones) {
  const ro = openFactStore(file, { readOnly: true })
  try {
    const r = await queryContext(ro, { sql, audience, tombstones, timeoutMs: 5000, maxRows: 500 })
    assert.equal(r.ok, true, r.text)
    return r.rows
  } finally {
    ro.close()
  }
}
/** 改一行，长度不变，文件时间也拨回去：看得出查询读的是留着的快照，还是又读了一遍库 */
function rewriteQuietly(file, body) {
  const { atime, mtime } = statSync(file)
  const db = new DatabaseSync(file)
  db.prepare("UPDATE facts SET body = ? WHERE fact_id = 'o7'").run(body)
  db.close()
  utimesSync(file, atime, mtime)
}
const BODY = "SELECT body FROM facts WHERE fact_id = 'o7'"
const body = async (file, audience, tombstones) => (await ask(file, BODY, audience, tombstones))[0]?.body

test('两万条以上的库，接着再查不重做快照；库一变就重做', async () => {
  const file = build('big.db', 20_500)
  assert.equal(await body(file), '私聊第 7 句')
  rewriteQuietly(file, '改过第 7 句')
  assert.equal(await body(file), '私聊第 7 句', '库看上去没变，用的是留着的那份')
  settle(file)
  assert.equal(await body(file), '改过第 7 句', '文件时间变了，重做')
})

test('做过全文索引的快照，不用索引的查询接着用；反过来要重做', async () => {
  const file = build('fts.db', 300)
  const FTS = "SELECT facts.body FROM facts JOIN facts_fts ON facts_fts.rowid = facts.rowid WHERE facts_fts MATCH cjk_query('第 7 句') AND fact_id = 'o7'"
  assert.equal((await ask(file, FTS))[0].body, '私聊第 7 句')
  rewriteQuietly(file, '改过第 7 句')
  assert.equal(await body(file), '私聊第 7 句')
  settle(file)
  assert.equal(await body(file), '改过第 7 句')
  assert.equal((await ask(file, FTS))[0].body, '改过第 7 句')
})

test('刚写完的库不留快照：撤回和上一次写落在同一格文件时间里，也看得出来', async () => {
  const file = build('racy.db', 300)
  const now = new Date()
  utimesSync(file, now, now)
  assert.equal(await body(file), '私聊第 7 句')
  rewriteQuietly(file, '改过第 7 句')
  assert.equal(await body(file), '改过第 7 句')
})

test('主人刚查过大库，群里、来客、认不清的接着查，只有自己那几条；回到主人也不缺', async () => {
  const file = build('turns.db', 20_500)
  const WHO = 'SELECT channel, count(*) AS n FROM facts GROUP BY channel ORDER BY channel'
  const LOOK = [
    "SELECT * FROM facts WHERE body LIKE '%私聊第%'",
    "SELECT * FROM facts ORDER BY channel = 'qq:private' DESC, ts",
    "SELECT facts.* FROM facts JOIN facts_fts ON facts_fts.rowid = facts.rowid WHERE facts_fts MATCH cjk_query('私聊')",
    'SELECT * FROM facts WHERE rowid > 100',
  ]
  const check = async () => {
    assert.deepEqual(await ask(file, WHO), [{ channel: GROUP.chat, n: 30 }, { channel: 'qq:private', n: 20_500 }].sort((a, b) => (a.channel < b.channel ? -1 : 1)))
    for (const [audience, n] of [[GROUP, 30], [GUEST, 20], [{ mode: 'closed' }, 0], [null, 0]]) {
      assert.deepEqual(await ask(file, WHO, audience), n ? [{ channel: audience.chat, n }] : [])
      for (const sql of LOOK) {
        const rows = await ask(file, sql, audience)
        assert.ok(rows.every((r) => r.channel === audience?.chat), `${JSON.stringify(audience)} 翻出了别处的话：${sql}`)
      }
      // 名字对不上的错里也只有它自己写的字
      const ro = openFactStore(file, { readOnly: true })
      const bad = await queryContext(ro, { sql: 'SELECT 私聊 FROM facts', audience })
      ro.close()
      assert.equal(bad.ok, false)
      assert.doesNotMatch(bad.text, /第 \d+ 句/)
    }
  }
  await check()
  await check() // 第二遍：每一种读者都接在别人留着的快照后面
})

test('大库里撤回了的，下一句就看不见：库里标了的、只在撤回名单里的', async () => {
  const file = build('gone.db', 20_500)
  assert.equal(await body(file), '私聊第 7 句')
  assert.equal(await body(file, OWNER, { ids: ['m-o7'], markers: [] }), undefined, '名单里有，库还没标')
  assert.equal(await body(file), '私聊第 7 句')
  const db = openFactStore(file)
  markTombstoned(db, { ids: ['m-o7'] })
  db.close()
  assert.equal(await body(file), undefined)
  settle(file)
  assert.equal(await body(file), undefined)
})

test('大到要落盘的快照留着时，盘上找不到它；子进程被杀了也没留下', async () => {
  const dirs = [...new Set([tmpdir(), '/var/tmp', '/usr/tmp', '/tmp'])]
  const files = () => new Set(dirs.flatMap((d) => { try { return readdirSync(d).filter((n) => /^etilqs/.test(n)).map((n) => join(d, n)) } catch { return [] } }))
  const file = build('huge.db', 20_500, '长'.repeat(1000)) // 六十多兆，页缓存装不下
  const before = files()
  assert.equal((await ask(file, 'SELECT count(*) AS n FROM facts'))[0].n, 20_530)
  if (process.platform === 'linux') {
    const mine = readdirSync('/proc').filter((p) => { try { return / \(.*\) \S+ (\d+) /.exec(readFileSync(`/proc/${p}/stat`, 'utf8'))[1] === String(process.pid) } catch { return false } })
    const open = mine.flatMap((p) => { try { return readdirSync(`/proc/${p}/fd`).map((fd) => { try { return readlinkSync(`/proc/${p}/fd/${fd}`) } catch { return '' } }) } catch { return [] } })
    assert.ok(open.some((l) => l.endsWith(' (deleted)') && dirs.some((d) => l.startsWith(d + '/'))), '这份快照确实落了盘，盘上没有名字')
    assert.ok(!open.some((l) => l.includes('huge.db')), '跑完了，源库没有开着')
    assert.deepEqual([...files()].filter((f) => !before.has(f)), [])
  }
  closeFactSqlWorkers() // SIGKILL
  for (let i = 0; i < 40 && [...files()].some((f) => !before.has(f)); i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual([...files()].filter((f) => !before.has(f)), [])
})
