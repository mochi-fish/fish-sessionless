// 比较三样东西：清单（应该跑什么）、running.json（实际跑的什么）、磁盘上现在的文件。
import { existsSync } from 'node:fs'
import { fingerprint } from './fingerprint.mjs'
import { OFFICIAL } from './recorder.mjs'

const DAY = 864e5
const label = p => `${p.package ?? p.name}${p.package && p.version ? ` ${p.version}` : ''}`
const keyOf = p => p.package ?? p.id ?? p.name
const broken = p => p.state !== 'active' && p.state !== 'disabled'

/** 同一个包可能登记了好几条，清单里只记一次；官方插件跟着 DSH 的版本走，不单独记 */
function byPackage(plugins) {
  const m = new Map()
  for (const p of plugins) if (p.state !== 'disabled' && !OFFICIAL.test(p.name) && !m.has(keyOf(p))) m.set(keyOf(p), p)
  return m
}

/** 照现在跑着的写清单；手写的 source（从哪来的）留着 */
export function makeLock(running, old) {
  const source = new Map((old?.plugins ?? []).map(p => [keyOf(p), p.source]))
  return {
    schema: 1,
    dsh: running.dsh,
    plugins: [...byPackage(running.plugins).values()].map(p => ({
      id: p.id, name: p.name, package: p.package, version: p.version, path: p.path, sha256: p.sha256, source: source.get(keyOf(p)),
    })),
    also: running.also ?? [],
    // 写清单时就没跑起来的，原因没变就只提一句
    failing: running.plugins.filter(broken).map(({ id, state, error }) => ({ id, state, error })),
  }
}

export async function compare({ running, lock, backup, now = Date.now(), alive = isAlive }) {
  const problems = []
  const notes = []
  if (!running) problems.push('还没有运行记录：版本记录插件没装上，或 DSH 装上它以后还没启动过')
  else {
    if (!alive(running.pid)) notes.push(`DSH 现在没在跑，下面说的是 ${running.recordedAt} 那次`)
    for (const name of running.skipped) problems.push(`被 DSH 跳过：${name}，多半是它声明的 DSH 版本不含 ${running.dsh ?? '现在这版'}`)
    for (const p of running.plugins) {
      if (!broken(p)) continue
      const known = lock?.failing?.some(f => f.id === p.id && f.state === p.state && f.error === p.error)
      ;(known ? notes : problems).push(`${known ? '写清单时就没跑起来' : '没跑起来'}：${label(p)}（${p.id}，${p.state === 'pending' ? '在等别的插件' : p.state}）${p.error ? ` ${p.error}` : ''}`)
    }
    const files = new Map([...running.plugins, ...(running.also ?? [])].filter(p => p.path && p.sha256).map(p => [p.path, p]))
    for (const [path, p] of files) {
      if (!existsSync(path)) problems.push(`文件不见了：${path}`)
      else if (await fingerprint(path) !== p.sha256) problems.push(`加载以后文件又被改过，重新加载才生效：${path}`)
    }
  }
  if (running && !lock) notes.push('还没有清单，确认现在没问题后用 lock 写一份')
  if (running && lock) {
    if (lock.dsh !== running.dsh) problems.push(`DSH 是 ${running.dsh}，清单里是 ${lock.dsh}`)
    const want = byPackage(lock.plugins)
    const have = byPackage(running.plugins)
    for (const [k, w] of want) {
      const h = have.get(k)
      if (!h) { if (!running.skipped.includes(k)) problems.push(`清单里有，没加载：${label(w)}`) }
      else if (h.version !== w.version) problems.push(`版本不同：${label(h)}，清单里是 ${w.version}`)
      else if (h.sha256 !== w.sha256) problems.push(`版本号一样，内容和清单不同，可能被手改过：${label(h)}`)
    }
    for (const [k, h] of have) if (!want.has(k)) problems.push(`清单里没有：${label(h)}`)
    const also = new Map((running.also ?? []).map(a => [a.path, a.sha256]))
    for (const a of lock.also ?? []) if (also.get(a.path) !== a.sha256) problems.push(`内容和清单不同：${a.path}`)
  }
  if (!backup?.lastSuccess) problems.push('还没有成功的备份')
  else if (now - Date.parse(backup.lastSuccess) > 2 * DAY) problems.push(`上次成功的备份是 ${backup.lastSuccess}，超过两天了`)
  if (backup?.lastError) problems.push(`最近一次备份失败：${backup.lastError}`)
  return { problems, notes }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
