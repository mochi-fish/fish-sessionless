// 压缩代理（trillion-context，billion-context 的 fork）的目录和文件名，照代理自己挑目录的规矩算（只读，不建、不挪任何东西）：
//   - 新名字 trillion-context 的目录在 → 用它；例外：它是空目录、旧名字 billion-context 的目录里有东西 → 用旧的；
//   - 只有旧的 billion-context 是目录 → 用旧的（老装法原地接着用）；
//   - 都没有 → 新的。
// 配置文件名跟着目录走（trillion-context.json / billion-context.json），日志也是（trillion.log / bili.log）。
// 环境变量：XDG_CONFIG_HOME、XDG_STATE_HOME 换基目录；TRILLION_CONFIG_FILE（旧的 BILI_CONFIG_FILE 也认）直接指配置文件。
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

export const NEW_NAME = 'trillion-context'
export const OLD_NAME = 'billion-context'
export const LOG_NAMES = Object.freeze({ [NEW_NAME]: 'trillion.log', [OLD_NAME]: 'bili.log' })

const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
const isEmptyDir = (p) => { try { return readdirSync(p).length === 0 } catch { return false } }

/** <base>/trillion-context 或 <base>/billion-context，规矩见文件头。 */
export function chooseProxyDir (base) {
  const fresh = join(base, NEW_NAME)
  const old = join(base, OLD_NAME)
  if (existsSync(fresh)) return isDir(fresh) && isEmptyDir(fresh) && isDir(old) && !isEmptyDir(old) ? old : fresh
  return isDir(old) ? old : fresh
}

const xdgBase = (env, name, fallback, home) => (env[name] ? resolve(env[name]) : join(home, ...fallback))

/** 代理的状态目录（日志、instances/、proxy-origin、port-zone.json 在这里）。 */
export function proxyStateDir ({ env = process.env, home = homedir() } = {}) {
  return chooseProxyDir(xdgBase(env, 'XDG_STATE_HOME', ['.local', 'state'], home))
}

/** 代理的配置目录。 */
export function proxyConfigDir ({ env = process.env, home = homedir() } = {}) {
  return chooseProxyDir(xdgBase(env, 'XDG_CONFIG_HOME', ['.config'], home))
}

/** 代理的配置文件：环境变量指了就用它，不然是配置目录里跟着目录名的那个文件。 */
export function proxyConfigFile ({ env = process.env, home = homedir() } = {}) {
  const e = env.TRILLION_CONFIG_FILE || env.BILI_CONFIG_FILE
  if (e) return resolve(e)
  const dir = proxyConfigDir({ env, home })
  return join(dir, basename(dir) === OLD_NAME ? `${OLD_NAME}.json` : `${NEW_NAME}.json`)
}

/**
 * 状态目录里的日志文件名。目录叫 trillion-context / billion-context 时跟着目录名；
 * 别的名字（--state-dir 指的拷贝、测试目录）看哪份在：trillion.log 或 trillion.log.old 在就是它，不然 bili.log。
 */
export function proxyLogName (stateDir) {
  const b = basename(stateDir)
  if (LOG_NAMES[b] !== undefined) return LOG_NAMES[b]
  return existsSync(join(stateDir, 'trillion.log')) || existsSync(join(stateDir, 'trillion.log.old')) ? 'trillion.log' : 'bili.log'
}
