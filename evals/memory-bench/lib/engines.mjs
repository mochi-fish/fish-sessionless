// 谁来翻。每个引擎都是：open(options) 开一次，得到 build(world)；build 把一个库装好，得到 { search(问句, 要几条), sure?(问句), close() }。search 回 doc 的 id，按名次排；sure 是它有没有说翻到了（只对上一部分的不算），
// 总是摆出几条、说不出「没有」的引擎不给。left 是有几条它收不下。
//
// 自己的 ledger-core 总在；别的要给出放在哪个目录。都是调它们自己的代码，这里只管把聊天换成它们收的样子。
// 装库时一律当作主人和她的私聊，全部看得见；谁能看见什么不在这里量。
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ingestFacts, openFactStore, searchFacts } from '../../../packages/ledger-core/fact-store.mjs'

const load = (...p) => import(pathToFileURL(join(...p)).href)
const indexOf = (docs) => new Map(docs.map((d, i) => [d.id, i]))

/** 这个仓库里的原话库 */
async function ledgerCore() {
  return async ({ docs }) => {
    const db = openFactStore(':memory:')
    ingestFacts(db, docs.map((d, i) => ({
      factId: `f${i}`, seq: i + 1, refId: `m${i}`, ts: d.ts, channel: 'bench', speaker: d.who ? `member:${d.who}` : d.role, role: d.role, kind: 'utterance', topic: '', body: d.said ?? d.text, readers: ['fish', 'owner'],
    })))
    const at = new Map(docs.map((d, i) => [`f${i}`, d.id]))
    const ask = (q, limit) => searchFacts(db, { query: q, limit, asker: 'user', audience: { mode: 'owner' } }).items
    return {
      search: (q, limit) => ask(q, limit).map((x) => at.get(x.factId)),
      sure: (q) => ask(q, 8).some((x) => !x.partial),
      close: () => db.close(),
    }
  }
}

/** dsh-fish 的 her_recall。它一次最多给 20 条 */
async function dshFish({ 'dsh-fish': dir }) {
  const { searchEvents } = await load(dir, 'lib/recall.js')
  return async ({ docs }) => {
    const events = docs.map((d, i) => ({ id: `e${i}`, v: 1, ts: new Date(d.ts).toISOString(), type: d.role === 'assistant' ? 'utterance' : 'heard', source: 'chat', text: d.text, refs: [], verdict: null, confidence: 0.5, flags: [] }))
    const at = new Map(docs.map((d, i) => [`e${i}`, d.id]))
    const now = Math.max(...docs.map((d) => d.ts)) + 3_600_000
    return { search: (q, limit) => searchEvents(events, q, { now, limit }).rows.map((r) => at.get(r.id)), close() {} }
  }
}

/** trillion-context 是 TypeScript，用它自己装着的 tsx 来读 */
async function trillion(dir) {
  const tsx = join(dir, 'node_modules/tsx/dist/esm/api/index.mjs')
  if (!existsSync(tsx)) throw new Error(`${dir} 里还没装依赖，先在那边跑 npm ci`)
  const { register } = await load(tsx)
  register()
}

/** trillion-context 的 cjk 引擎。真用的时候先把几句话并成一窗再搜，这里一条一窗，好和别家按同样的条算 */
async function trillionCjk({ 'trillion-context': dir }) {
  await trillion(dir)
  const [{ rankWindows }, { GramIndex }, { foldSameLength }, { resolveSearchV2Settings }] = await Promise.all(
    ['search-v2.ts', 'search-cjk/gram-index.ts', 'search-cjk/tokenize.ts', 'search-cjk/settings.ts'].map((f) => load(dir, 'src', f)))
  const settings = resolveSearchV2Settings(undefined, undefined)
  return async ({ docs }) => {
    const windows = docs.map((d) => ({ lower: foldSameLength(d.text), weight: 1 }))
    const index = new GramIndex()
    for (const w of windows) index.add(w.lower)
    return {
      // 和 search_context 摆给模型看的一样。1.1.13 和更早的只列够格的，没有才列差一个字的
      search(q, limit) {
        const r = rankWindows(q, settings, index, windows, true)
        return (r.listed ?? (r.passed.length > 0 ? r.passed : r.near)).slice(0, limit).map((x) => docs[x.doc].id)
      },
      sure: (q) => rankWindows(q, settings, index, windows, true).passed.length > 0,
      close() {},
    }
  }
}

/** trillion-context 内核里的检索。search_context 不改设置时用 substring（原样找这几个字）；hybrid 只有内核自己的跑分在用 */
const trillionKernel = (algorithm) => async ({ 'trillion-context': dir }) => {
  await trillion(dir)
  const { messageDocs, searchBlocks } = await load(dir, 'kernel/src/search.ts')
  return async ({ docs }) => {
    const built = messageDocs(docs.map((d) => ({ ref: d.id, role: d.role, text: d.text })))
    return { search: (q, limit) => searchBlocks(built, q, { algorithm, limit }).map((r) => r.ref), close() {} }
  }
}

/** MEMTLE：别人做的 DSH 记忆插件。它要一个小的向量模型，放在 --memtle-models 指的目录里（怎么下见它的 README） */
async function memtleEmbed({ memtle: dir, 'memtle-models': models }) {
  if (embedder) return embedder
  if (!models) throw new Error('MEMTLE 要向量模型，用 --memtle-models 说放在哪')
  const { EmbeddingService } = await load(dir, 'dsh-mempalace/src/store/embeddings.mjs')
  const service = new EmbeddingService({ modelName: 'Xenova/all-MiniLM-L6-v2', cacheDir: models, logger: quiet })
  const seen = new Map()
  embedder = async (text) => {
    if (!seen.has(text)) {
      const v = await service.embed(text)
      if (!v) throw new Error('MEMTLE 的向量模型没起来，看看 --memtle-models 里的文件全不全')
      seen.set(text, v)
    }
    return seen.get(text)
  }
  return embedder
}
/** 几个引擎用同一个模型，算过的向量一起用 */
let embedder
const quiet = { log() {}, info() {}, debug() {}, warn() {}, error: console.error }

/** MEMTLE 的检索：词和向量一起搜 */
async function memtle(options) {
  const embed = await memtleEmbed(options)
  const { MemoryStore } = await load(options.memtle, 'dsh-mempalace/src/store/memory_store.mjs')
  return async ({ docs }) => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-bench-'))
    const store = new MemoryStore({ memoryDir: dir, embed, logger: quiet })
    await store.open()
    // LongMemEval 有十来题把同一段放了两遍，它不收重号，第二份换个号存
    const real = new Map()
    for (const d of docs) {
      if (d.text.trim() === '') continue
      const id = real.has(d.id) ? `${d.id}#${real.size}` : d.id
      real.set(id, d.id)
      await store.insertArchive({ archive_id: id, subject_id: 'bench', source: 'bench', content: d.text, digest: id, meta: { timestamp: new Date(d.ts).toISOString(), session_id: d.sess } })
    }
    const at = new Map(store.db.prepare('SELECT id, archive_id FROM memories').all().map((r) => [r.id, real.get(r.archive_id)]))
    return {
      search: async (q, limit) => (await store.search(q, { n_results: limit, excludeSensitive: true, evidenceRanking: true })).results.map((r) => at.get(r.id)),
      close() { store.close(); rmSync(dir, { recursive: true, force: true }) },
    }
  }
}

/** MEMTLE 整条走完：认人、认状态变化、挑证据，给几条由它自己定 */
async function memtleRecall(options) {
  const embed = await memtleEmbed(options)
  const { openMemory } = await load(options.memtle, 'dsh-mempalace/src/standalone/index.mjs')
  return async ({ docs }) => {
    const dir = mkdtempSync(join(tmpdir(), 'memory-bench-'))
    const memory = await openMemory({ home: dir, encoder: { name: 'Xenova/all-MiniLM-L6-v2', dim: 384, encode: embed }, relations: true, evolution: true })
    const no = indexOf(docs)
    const key = (id) => `d${String(no.get(id)).padStart(6, '0')}`
    const at = new Map(docs.map((d) => [key(d.id), d.id]))
    // 它一条最多收 750 个字，长的拆开存，翻到哪一截都算翻到这条；它认为带隐私的会不收，数出来
    let left = 0
    for (const d of docs) {
      for (let i = 0; i < d.text.length; i += 700) {
        const text = d.text.slice(i, i + 700)
        if (text.trim() === '') continue
        const id = i === 0 ? key(d.id) : `${key(d.id)}-${i}`
        at.set(id, d.id)
        try { await memory.observe({ id, text, at: d.ts }) } catch (e) {
          if (e.message !== 'Unsupported source') throw e
          left++
        }
      }
    }
    const found = async (q) => [...new Set((await memory.recall({ question: q })).evidence.map((e) => at.get(e.id)).filter(Boolean))]
    return {
      left,
      search: found,
      sure: async (q) => (await found(q)).length > 0,
      close() { memory.close?.(); rmSync(dir, { recursive: true, force: true }) },
    }
  }
}

/** 只用 MEMTLE 那个小模型的向量，不看字面：看看光靠向量能到哪 */
async function minilm(options) {
  const embed = await memtleEmbed(options)
  return async ({ docs }) => {
    const kept = docs.filter((d) => d.text.trim() !== '')
    const vectors = []
    for (const d of kept) vectors.push(await embed(d.text))
    return {
      async search(q, limit) {
        const v = await embed(q)
        const score = vectors.map((w) => w.reduce((a, x, i) => a + x * v[i], 0))
        return score.map((_, i) => i).sort((a, b) => score[b] - score[a]).slice(0, limit).map((i) => kept[i].id)
      },
      close() {},
    }
  }
}

/** needs：要给哪个目录才能跑 */
export const ENGINES = {
  'ledger-core': { title: '这个仓库的原话库', open: ledgerCore },
  'dsh-fish': { title: 'dsh-fish 的 her_recall', needs: 'dsh-fish', open: dshFish },
  'trillion-cjk': { title: 'trillion-context 的 cjk 引擎', needs: 'trillion-context', open: trillionCjk },
  'trillion-substring': { title: 'trillion-context 不改设置时用的', needs: 'trillion-context', open: trillionKernel('substring') },
  'trillion-hybrid': { title: 'trillion-context 内核的 hybrid', needs: 'trillion-context', open: trillionKernel('hybrid') },
  memtle: { title: 'MEMTLE 的检索', needs: 'memtle', open: memtle },
  minilm: { title: '只用 MiniLM 向量', needs: 'memtle', open: minilm },
  'memtle-recall': { title: 'MEMTLE 整条走完', needs: 'memtle', open: memtleRecall },
}
