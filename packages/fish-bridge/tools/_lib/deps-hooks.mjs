// deps.mjs 注册的钩子本体（在加载器线程里跑）：@mochi-fish/* 照常解析不到时，到 FISH_DEPS_DIR 或仓库的 packages/ 下找
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGES = resolvePath(HERE, '..', '..', '..') // tools/_lib → fish-bridge → packages/

const entryOf = (dir, sub) => {
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const key = sub === '' ? '.' : `./${sub}`
  const ex = pj.exports
  let target = null
  if (typeof ex === 'string' && key === '.') target = ex
  else if (ex !== null && typeof ex === 'object') {
    const v = ex[key]
    target = typeof v === 'string' ? v : v?.import ?? v?.default ?? null
  }
  if (target === null && key === '.') target = pj.main ?? 'index.js'
  return target === null ? null : join(dir, target)
}

export async function resolve (specifier, context, next) {
  try {
    return await next(specifier, context)
  } catch (err) {
    const m = /^@mochi-fish\/([a-z0-9-]+)(?:\/(.+))?$/.exec(specifier)
    if (m === null || err?.code !== 'ERR_MODULE_NOT_FOUND') throw err
    const roots = [process.env.FISH_DEPS_DIR, PACKAGES].filter((x) => typeof x === 'string' && x !== '')
    for (const root of roots) {
      const dir = join(root, m[1])
      if (!existsSync(join(dir, 'package.json'))) continue
      const file = entryOf(dir, m[2] ?? '')
      if (file !== null && existsSync(file)) return { url: pathToFileURL(file).href, shortCircuit: true }
    }
    throw err
  }
}
