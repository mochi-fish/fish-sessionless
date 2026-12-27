// DSH 插件：每次启动，以及之后插件有增减、重装时，把实际加载了什么写进 <DSH 目录>/keeper/running.json，给 keeper status 读。
// 只读别的插件的状态和文件，不注册工具，不影响对话。按路径加载，见 README.md。
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { fingerprint } from './fingerprint.mjs'

export const name = 'fish-keeper-recorder'

const STATES = ['pending', 'loading', 'active', 'failed', 'disposed', 'unloading']
export const OFFICIAL = /^@deepseek-ai\//
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined } }

function stateOf(entry) {
  try {
    if (entry.disabled) return 'disabled'
    return entry.fiber ? STATES[entry.fiber.state] ?? String(entry.fiber.state) : 'failed'
  } catch { return 'failed' }
}

/** 这一条装的东西在哪：按路径加载的，旁边有 package.json 就算整个目录，没有就只算那个文件 */
function locate(ctx, specifier, base) {
  if (specifier.startsWith('file:') || specifier.startsWith('.') || isAbsolute(specifier)) {
    const file = isAbsolute(specifier) ? specifier : fileURLToPath(new URL(specifier, base))
    const pkg = readJson(join(dirname(file), 'package.json'))
    return { path: pkg ? dirname(file) : file, package: pkg?.name, version: pkg?.version }
  }
  const found = ctx.get('pluginPackages')?.packageOf(specifier, base)
  return found && { path: found.dir, package: found.name, version: found.version }
}

export function snapshot(ctx) {
  const profile = ctx.get('profileContext')
  const profileURL = profile && pathToFileURL(join(profile.dir, 'package.json')).href
  const plugins = []
  for (const e of ctx.loader.entries()) {
    const specifier = e.options.name
    if (typeof specifier !== 'string' || e.options.group) continue
    const row = { id: e.id, name: specifier, state: stateOf(e) }
    // 官方插件跟着 DSH 一个版本走，只在出问题时才记
    if (OFFICIAL.test(specifier) && row.state !== 'failed') continue
    if (e.fiber?._error) row.error = String(e.fiber._error?.message ?? e.fiber._error).slice(0, 300)
    // 官方插件不记位置：桌面版把它们装在 app.asar 里，keeper 用普通 Node 跑，看不到里面
    if (!OFFICIAL.test(specifier)) try { Object.assign(row, locate(ctx, specifier, e.parent.tree.ctx.baseUrl ?? profileURL)) } catch { /* 找不到就只留名字 */ }
    plugins.push(row)
  }
  const wanted = profile ? readJson(join(profile.dir, 'package.json'))?.dsh?.profile?.bundles ?? [] : []
  const started = new Set(profile?.startedBundles ?? wanted)
  return {
    schema: 1,
    pid: process.pid,
    dsh: profile?.installAnchor ? readJson(profile.installAnchor)?.version : undefined,
    node: process.version,
    profile: profile?.name,
    // DSH 只把跳过了谁打在命令行上，桌面版看不到
    skipped: wanted.filter(b => typeof b === 'string' && !started.has(b)),
    plugins,
  }
}

export function apply(ctx, config = {}) {
  const profile = ctx.get('profileContext')
  const out = resolve(config.file ?? join(profile?.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'keeper', 'running.json'))
  const startedAt = new Date().toISOString()
  let written = ''
  let last = ''
  let busy = false
  let stopped = false

  async function tick() {
    if (busy || stopped) return
    busy = true
    try {
      const now = snapshot(ctx)
      const key = JSON.stringify(now)
      // 连着两次一样才写，不记装到一半的样子
      if (key !== written && key === last) {
        const seen = new Map()
        const mark = async path => {
          if (!seen.has(path)) seen.set(path, await fingerprint(path).catch(() => undefined))
          return seen.get(path)
        }
        for (const p of now.plugins) if (p.path && existsSync(p.path)) p.sha256 = await mark(p.path)
        // 有的插件会去读自己目录外的代码，点名一起记
        now.also = []
        for (const path of config.also ?? []) now.also.push({ path, sha256: await mark(path) })
        if (stopped) return
        await mkdir(dirname(out), { recursive: true })
        await writeFile(`${out}.tmp`, JSON.stringify({ ...now, startedAt, recordedAt: new Date().toISOString() }, null, 1))
        await rename(`${out}.tmp`, out)
        written = key
      }
      last = key
    } catch (e) {
      ctx.logger?.(name)?.warn?.(e)
    } finally { busy = false }
  }
  const timer = setInterval(tick, config.interval ?? 5000)
  timer.unref?.()
  ctx.effect(() => () => { stopped = true; clearInterval(timer) })
}
