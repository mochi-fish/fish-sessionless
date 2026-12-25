// 一个插件的指纹：目录就把每个文件的路径和内容一起算，单个文件只算内容。
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

export async function sha256(file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** node_modules 和日志不算：前者是别的包，后者一直在变 */
export async function fingerprint(path) {
  if ((await stat(path)).isFile()) return sha256(path)
  const lines = []
  const walk = async (dir, rel) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name.endsWith('.log')) continue
      if (e.isDirectory()) await walk(join(dir, e.name), `${rel}${e.name}/`)
      else if (e.isFile()) lines.push(`${rel}${e.name} ${await sha256(join(dir, e.name))}`)
    }
  }
  await walk(path, '')
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex')
}
